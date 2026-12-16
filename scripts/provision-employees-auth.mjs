/**
 * =====================================================================================
 * XOFFICE - SECURE SERVER-SIDE SUPABASE AUTH PROVISIONING SCRIPT
 * =====================================================================================
 * This script runs in a trusted administrative environment (Node.js / CI / Admin shell).
 * It uses the official Supabase Auth Admin API (@supabase/supabase-js) with the 
 * SUPABASE_SERVICE_ROLE_KEY to safely provision employees into GoTrue Auth.
 * 
 * WHY THIS IS REQUIRED:
 * Direct manual INSERT operations into auth.users/auth.identities bypass GoTrue's internal
 * cryptographic salts, identity providers, and event handlers. Using auth.admin.createUser
 * guarantees complete forward compatibility with Supabase Auth schema.
 * 
 * USAGE:
 * node scripts/provision-employees-auth.mjs
 * 
 * ENVIRONMENT VARIABLES REQUIRED:
 * - SUPABASE_URL: e.g. https://ezemmoffwkryumflibuj.supabase.co
 * - SUPABASE_SERVICE_ROLE_KEY: The project service_role secret (NEVER exposed to frontend!)
 * =====================================================================================
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://ezemmoffwkryumflibuj.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_SERVICE_ROLE_KEY) {
  console.error('❌ ERROR: SUPABASE_SERVICE_ROLE_KEY environment variable is required.');
  console.error('Usage: SUPABASE_SERVICE_ROLE_KEY="your-service-key" node scripts/provision-employees-auth.mjs');
  process.exit(1);
}

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

function getDeterministicAuthEmail(employeeId) {
  const sanitized = String(employeeId).trim().toLowerCase()
    .replace(/@/g, '.at.')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${sanitized}@xoffice.internal`;
}

async function runProvisioning() {
  console.log('🚀 Starting secure Supabase Auth provisioning for Xoffice employees...');

  // 1. Fetch all employees who have not yet been linked to an auth_user_id
  const { data: employees, error: fetchErr } = await supabaseAdmin
    .from('employees')
    .select('id, employee_id, name, job_role, role, email, password, auth_user_id')
    .order('name');

  if (fetchErr) {
    console.error('❌ Failed to fetch employees:', fetchErr.message);
    process.exit(1);
  }

  console.log(`📋 Found ${employees.length} total employee records in public.employees.`);

  let provisionedCount = 0;
  let alreadyLinkedCount = 0;
  let skippedCount = 0;

  for (const emp of employees) {
    const authEmail = getDeterministicAuthEmail(emp.employee_id);

    // If already linked, skip
    if (emp.auth_user_id) {
      alreadyLinkedCount++;
      continue;
    }

    const tempPassword = emp.password && emp.password !== '[MANAGED_BY_SUPABASE_AUTH]' && emp.password.length > 0
      ? emp.password
      : 'Xoffice@2026';

    try {
      // 2. Check if auth user already exists in GoTrue
      let authUserId = null;

      // Attempt creation via official Admin API
      const { data: createData, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: authEmail,
        password: tempPassword,
        email_confirm: true,
        user_metadata: {
          employee_id: emp.employee_id,
          name: emp.name,
          role: emp.role,
          job_role: emp.job_role
        }
      });

      if (createError) {
        // If user already exists in auth.users, search for their ID
        if (createError.message?.toLowerCase().includes('already registered')) {
          const { data: listData } = await supabaseAdmin.auth.admin.listUsers();
          const existingUser = listData?.users?.find(u => u.email?.toLowerCase() === authEmail.toLowerCase());
          if (existingUser) {
            authUserId = existingUser.id;
            console.log(`ℹ️ Auth user already exists for ${emp.employee_id} (${authEmail}): ${authUserId}`);
          }
        } else {
          console.warn(`⚠️ Could not create auth user for ${emp.employee_id}: ${createError.message}`);
          skippedCount++;
          continue;
        }
      } else {
        authUserId = createData.user.id;
        console.log(`✅ Created GoTrue Auth user for ${emp.employee_id} (${authEmail}): ${authUserId}`);
      }

      if (authUserId) {
        // 3. Link employee record and scrub plaintext password
        const { error: updateErr } = await supabaseAdmin
          .from('employees')
          .update({
            auth_user_id: authUserId,
            auth_email: authEmail,
            password: '[MANAGED_BY_SUPABASE_AUTH]'
          })
          .eq('id', emp.id);

        if (updateErr) {
          console.error(`❌ Failed to link employee ${emp.employee_id}:`, updateErr.message);
        } else {
          provisionedCount++;
        }
      }
    } catch (err) {
      console.error(`❌ Unexpected error processing employee ${emp.employee_id}:`, err);
      skippedCount++;
    }
  }

  console.log('\n======================================================');
  console.log(`🎉 PROVISIONING SUMMARY:`);
  console.log(`   - Newly Provisioned & Linked: ${provisionedCount}`);
  console.log(`   - Already Linked:             ${alreadyLinkedCount}`);
  console.log(`   - Skipped / Failed:           ${skippedCount}`);
  console.log(`   - Total Employees:            ${employees.length}`);
  console.log('======================================================\n');
}

runProvisioning().catch(console.error);
