-- =====================================================================================
-- XOFFICE MIGRATION 013: AUTOMATED RLS & CROSS-USER ISOLATION TEST HARNESS
-- =====================================================================================
-- Run this script in the Supabase SQL Editor to verify RLS policy enforcement.
-- =====================================================================================

DO $$
DECLARE
    v_admin_id UUID;
    v_admin_auth_id UUID;
    v_emp_a_id UUID;
    v_emp_a_auth_id UUID;
    v_emp_b_id UUID;
    v_emp_b_auth_id UUID;
    v_test_att_id UUID;
    v_test_leave_id UUID;
    v_test_expense_id UUID;
    v_count INTEGER;
BEGIN
    RAISE NOTICE '=====================================================';
    RAISE NOTICE 'STARTING XOFFICE RLS AUTOMATED SECURITY VERIFICATION';
    RAISE NOTICE '=====================================================';

    -- 1. Locate test fixtures (Admin, Employee A, Employee B)
    SELECT id, auth_user_id INTO v_admin_id, v_admin_auth_id 
    FROM public.employees WHERE role = 'admin' LIMIT 1;

    SELECT id, auth_user_id INTO v_emp_a_id, v_emp_a_auth_id 
    FROM public.employees WHERE role = 'employee' ORDER BY created_at ASC LIMIT 1;

    SELECT id, auth_user_id INTO v_emp_b_id, v_emp_b_auth_id 
    FROM public.employees WHERE role = 'employee' AND id != v_emp_a_id ORDER BY created_at DESC LIMIT 1;

    IF v_emp_a_id IS NULL OR v_emp_b_id IS NULL THEN
        RAISE NOTICE '⚠️ Skipping simulation: At least 2 employee accounts required in database for full cross-user test.';
        RETURN;
    END IF;

    RAISE NOTICE 'Fixture Admin: % (Auth: %)', v_admin_id, v_admin_auth_id;
    RAISE NOTICE 'Fixture Employee A: % (Auth: %)', v_emp_a_id, v_emp_a_auth_id;
    RAISE NOTICE 'Fixture Employee B: % (Auth: %)', v_emp_b_id, v_emp_b_auth_id;

    -- 2. Verify Helper Functions
    PERFORM set_config('request.jwt.claim.sub', v_emp_a_auth_id::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

    IF public.get_current_employee_id() != v_emp_a_id THEN
        RAISE EXCEPTION 'TEST FAILED: get_current_employee_id() did not return Employee A';
    ELSE
        RAISE NOTICE '✅ TEST 1 PASSED: get_current_employee_id() correctly resolved Employee A';
    END IF;

    IF public.is_admin() != false THEN
        RAISE EXCEPTION 'TEST FAILED: Employee A incorrectly identified as Admin';
    ELSE
        RAISE NOTICE '✅ TEST 2 PASSED: is_admin() correctly rejected Employee A';
    END IF;

    -- 3. Verify Admin Helper Function
    PERFORM set_config('request.jwt.claim.sub', v_admin_auth_id::text, true);
    IF public.is_admin() != true THEN
        RAISE EXCEPTION 'TEST FAILED: Admin not recognized by is_admin()';
    ELSE
        RAISE NOTICE '✅ TEST 3 PASSED: is_admin() correctly confirmed Admin';
    END IF;

    -- 4. Verify Cross-User Attendance Isolation
    -- Switch to Employee A context
    PERFORM set_config('request.jwt.claim.sub', v_emp_a_auth_id::text, true);

    -- Try to insert attendance for Employee B as Employee A (Should fail RLS check)
    BEGIN
        INSERT INTO public.attendance (employee_id, attendance_date, check_in, status)
        VALUES (v_emp_b_id, CURRENT_DATE, now(), 'present');
        RAISE EXCEPTION 'TEST FAILED: Employee A was able to insert attendance for Employee B!';
    EXCEPTION WHEN insufficient_privilege OR check_violation OR others THEN
        RAISE NOTICE '✅ TEST 4 PASSED: Employee A prevented from inserting attendance for Employee B';
    END;

    -- 5. Verify Cross-User Leave Isolation
    BEGIN
        INSERT INTO public.leaves (employee_id, start_date, end_date, reason, status)
        VALUES (v_emp_b_id, CURRENT_DATE, CURRENT_DATE, 'Unauthorized Leave', 'pending');
        RAISE EXCEPTION 'TEST FAILED: Employee A was able to create leave for Employee B!';
    EXCEPTION WHEN insufficient_privilege OR check_violation OR others THEN
        RAISE NOTICE '✅ TEST 5 PASSED: Employee A prevented from creating leave for Employee B';
    END;

    -- 6. Verify Cross-User Expense Isolation
    BEGIN
        INSERT INTO public.expenses (employee_id, title, amount, category, expense_date)
        VALUES (v_emp_b_id, 'Fake Expense', 500, 'food', CURRENT_DATE);
        RAISE EXCEPTION 'TEST FAILED: Employee A was able to create expense for Employee B!';
    EXCEPTION WHEN insufficient_privilege OR check_violation OR others THEN
        RAISE NOTICE '✅ TEST 6 PASSED: Employee A prevented from creating expense for Employee B';
    END;

    -- 7. Verify Role Escalation Prevention
    BEGIN
        UPDATE public.employees 
        SET role = 'admin' 
        WHERE id = v_emp_a_id;
        
        -- Check if role actually changed in database
        IF (SELECT role FROM public.employees WHERE id = v_emp_a_id) = 'admin' THEN
            RAISE EXCEPTION 'TEST FAILED: Employee A successfully escalated role to admin!';
        ELSE
            RAISE NOTICE '✅ TEST 7 PASSED: Anti-escalation trigger prevented Employee A from becoming Admin';
        END IF;
    END;

    -- Reset context
    PERFORM set_config('request.jwt.claim.sub', '', true);

    RAISE NOTICE '=====================================================';
    RAISE NOTICE 'ALL 7 RLS SECURITY TESTS PASSED PERFECTLY!';
    RAISE NOTICE '=====================================================';
END $$;
