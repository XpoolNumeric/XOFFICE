import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.21.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function getDeterministicAuthEmail(employeeId: string): string {
  const sanitized = String(employeeId).trim().toLowerCase()
    .replace(/@/g, '.at.')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${sanitized}@xoffice.internal`;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    if (!supabaseUrl || !supabaseServiceKey) {
      return new Response(JSON.stringify({ error: 'Missing environment variables.' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 1. Verify caller authorization
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization header.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const token = authHeader.replace('Bearer ', '');
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: { user: callerUser }, error: callerError } = await supabaseAdmin.auth.getUser(token);
    if (callerError || !callerUser) {
      return new Response(JSON.stringify({ error: 'Invalid or expired caller token.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Check if caller has 'admin' role in public.employees (supports email/ID or Google auth UID)
    const { data: callerEmp, error: empErr } = await supabaseAdmin
      .from('employees')
      .select('role')
      .or(`auth_user_id.eq.${callerUser.id},google_auth_user_id.eq.${callerUser.id}`)
      .maybeSingle();

    if (empErr || callerEmp?.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Forbidden: Admin role required.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload = await req.json();
    const { action } = payload;

    // 2. Action: CREATE EMPLOYEE
    if (action === 'create_employee') {
      const {
        employee_id,
        name,
        job_role,
        role,
        email,
        phone,
        password,
        salary,
        office_location,
        barcode_value,
        qr_value,
        skills,
        work_history,
        education,
        dashboard_access,
        wfh_enabled
      } = payload;

      if (!employee_id || !name || !password) {
        return new Response(JSON.stringify({ error: 'employee_id, name, and password are required.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const authEmail = getDeterministicAuthEmail(employee_id);

      // Create user in GoTrue Auth
      const { data: authData, error: createAuthError } = await supabaseAdmin.auth.admin.createUser({
        email: authEmail,
        password: password,
        email_confirm: true,
        user_metadata: { employee_id, name, role: role || 'employee', job_role: job_role || 'Staff' },
      });

      if (createAuthError) {
        return new Response(JSON.stringify({ error: `Auth creation failed: ${createAuthError.message}` }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      // Insert record into public.employees with auth_user_id and masked password
      const { data: newEmp, error: insertError } = await supabaseAdmin
        .from('employees')
        .insert([{
          employee_id: String(employee_id).trim(),
          name: String(name).trim(),
          job_role: job_role || 'Staff',
          role: role || 'employee',
          email: email || authEmail,
          phone: phone || null,
          password: '[MANAGED_BY_SUPABASE_AUTH]',
          salary: salary ? Number(salary) : null,
          office_location: office_location || null,
          barcode_value: barcode_value || employee_id,
          qr_value: qr_value || employee_id,
          skills: skills || [],
          work_history: work_history || [],
          education: education || [],
          dashboard_access: dashboard_access !== false,
          wfh_enabled: wfh_enabled === true,
          auth_user_id: authData.user.id,
          auth_email: authEmail
        }])
        .select()
        .single();

      if (insertError) {
        // Rollback created auth user if employee row creation fails
        await supabaseAdmin.auth.admin.deleteUser(authData.user.id);
        return new Response(JSON.stringify({ error: `Database insert failed: ${insertError.message}` }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const sanitizedEmployee = newEmp
        ? (({ password: _pw, ...rest }) => rest)(newEmp)
        : null;

      return new Response(JSON.stringify({ success: true, employee: sanitizedEmployee }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 3. Action: RESET PASSWORD
    if (action === 'reset_password') {
      const { employee_id, new_password } = payload;
      if (!employee_id || !new_password) {
        return new Response(JSON.stringify({ error: 'employee_id and new_password are required.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: targetEmp, error: findError } = await supabaseAdmin
        .from('employees')
        .select('id, auth_user_id, employee_id')
        .eq('employee_id', employee_id)
        .single();

      if (findError || !targetEmp) {
        return new Response(JSON.stringify({ error: 'Employee not found.' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      if (!targetEmp.auth_user_id) {
        // Provision if not yet linked
        const authEmail = getDeterministicAuthEmail(employee_id);
        const { data: createdUser, error: provError } = await supabaseAdmin.auth.admin.createUser({
          email: authEmail,
          password: new_password,
          email_confirm: true,
        });

        if (provError) {
          return new Response(JSON.stringify({ error: `Provisioning failed: ${provError.message}` }), {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }

        await supabaseAdmin
          .from('employees')
          .update({
            auth_user_id: createdUser.user.id,
            auth_email: authEmail,
            password: '[MANAGED_BY_SUPABASE_AUTH]'
          })
          .eq('id', targetEmp.id);
      } else {
        // Update password via Admin API
        const { error: updateAuthError } = await supabaseAdmin.auth.admin.updateUserById(
          targetEmp.auth_user_id,
          { password: new_password }
        );

        if (updateAuthError) {
          return new Response(JSON.stringify({ error: `Auth update failed: ${updateAuthError.message}` }), {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
      }

      return new Response(JSON.stringify({ success: true, message: 'Password updated successfully.' }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: `Unknown action: ${action}` }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || 'Server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
