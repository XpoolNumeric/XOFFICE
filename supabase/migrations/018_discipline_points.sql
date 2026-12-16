-- =====================================================================================
-- XOFFICE MIGRATION 018: MONTHLY 100-POINT DISCIPLINE & COMPLIANCE SYSTEM
-- =====================================================================================
-- Features:
-- 1. Every Employee and Admin starts each calendar month (YYYY-MM, IST) with 100 points.
-- 2. Monthly automatic allotment audit row ('MONTHLY_ALLOTMENT') guarantees one
--    monthly 100-point reset notification per person across all devices.
-- 3. Server-enforced deduction rules:
--      - ID_CARD               : -2 points (No ID Card)
--      - LACK_OF_WORK          : -3 points (Lack of Everyday Work)
--      - UNINFORMED_LEAVE      : -5 points (Uninformed Leave)
--      - INFORMED_LEAVE_EXCESS : -1 point  (3rd+ informed leave day/month; 2 days/month FREE)
--      - UNOBEY_ORDER          : -1 point  (Unobey the Order)
-- 4. Strict role hierarchy:
--      - Regular Admins can deduct/revert points ONLY for non-admin Employees.
--      - ONLY the CEO can deduct/revert points for Admins (as well as Employees).
--      - Employees can read ONLY their own monthly points & history.
-- =====================================================================================

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS google_auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

-- 1. CEO identification helper (matches Xoffice Executive/CEO identity)
CREATE OR REPLACE FUNCTION public.is_ceo()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees
        WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
          AND lower(COALESCE(role, '')) = 'admin'
          AND (
              lower(COALESCE(job_role, '')) LIKE '%ceo%'
              OR lower(COALESCE(job_role, '')) LIKE '%founder%'
              OR lower(COALESCE(employee_id, '')) LIKE '%ceo%'
              OR lower(COALESCE(name, '')) LIKE '%jagan%'
          )
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.is_ceo() TO authenticated;

-- 2. Points ledger table (append-only audit trail with soft revert support)
CREATE TABLE IF NOT EXISTS public.point_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    month_key VARCHAR(7) NOT NULL CHECK (month_key ~ '^\d{4}-\d{2}$'),
    rule_code VARCHAR(50) NOT NULL CHECK (
        rule_code IN (
            'MONTHLY_ALLOTMENT',
            'ID_CARD',
            'LACK_OF_WORK',
            'UNINFORMED_LEAVE',
            'INFORMED_LEAVE_EXCESS',
            'UNOBEY_ORDER'
        )
    ),
    points_delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    violation_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
    reference_id UUID,
    leave_day_number INTEGER,
    awarded_by UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    is_reverted BOOLEAN NOT NULL DEFAULT false,
    reverted_by UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    reverted_at TIMESTAMPTZ,
    revert_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast monthly wallet lookup, audit history, and duplicate guard
CREATE INDEX IF NOT EXISTS idx_point_tx_emp_month
    ON public.point_transactions(employee_id, month_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_point_tx_month_active
    ON public.point_transactions(month_key, is_reverted);

CREATE UNIQUE INDEX IF NOT EXISTS uq_point_monthly_allotment
    ON public.point_transactions(employee_id, month_key)
    WHERE rule_code = 'MONTHLY_ALLOTMENT' AND is_reverted = false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_point_daily_single_rule
    ON public.point_transactions(employee_id, rule_code, violation_date)
    WHERE is_reverted = false
      AND rule_code IN ('ID_CARD', 'LACK_OF_WORK', 'UNINFORMED_LEAVE', 'INFORMED_LEAVE_EXCESS');

-- 3. Row-Level Security policies
ALTER TABLE public.point_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "point_tx_select_policy" ON public.point_transactions;
DROP POLICY IF EXISTS "point_tx_insert_policy" ON public.point_transactions;
DROP POLICY IF EXISTS "point_tx_update_policy" ON public.point_transactions;
DROP POLICY IF EXISTS "point_tx_delete_policy" ON public.point_transactions;

CREATE POLICY "point_tx_select_policy" ON public.point_transactions
FOR SELECT TO authenticated
USING (
    employee_id = public.get_current_employee_id()
    OR public.is_admin()
);

CREATE POLICY "point_tx_insert_policy" ON public.point_transactions
FOR INSERT TO authenticated
WITH CHECK (
    (
        rule_code = 'MONTHLY_ALLOTMENT'
        AND employee_id = public.get_current_employee_id()
        AND points_delta = 0
    )
    OR (
        rule_code <> 'MONTHLY_ALLOTMENT'
        AND public.is_admin()
        AND (
            public.is_ceo()
            OR NOT EXISTS (
                SELECT 1 FROM public.employees target_emp
                WHERE target_emp.id = employee_id
                  AND lower(COALESCE(target_emp.role, '')) = 'admin'
            )
        )
    )
);

CREATE POLICY "point_tx_update_policy" ON public.point_transactions
FOR UPDATE TO authenticated
USING (
    public.is_admin()
    AND (
        public.is_ceo()
        OR NOT EXISTS (
            SELECT 1 FROM public.employees target_emp
            WHERE target_emp.id = employee_id
              AND lower(COALESCE(target_emp.role, '')) = 'admin'
        )
    )
)
WITH CHECK (
    public.is_admin()
    AND (
        public.is_ceo()
        OR NOT EXISTS (
            SELECT 1 FROM public.employees target_emp
            WHERE target_emp.id = employee_id
              AND lower(COALESCE(target_emp.role, '')) = 'admin'
        )
    )
);

CREATE POLICY "point_tx_delete_policy" ON public.point_transactions
FOR DELETE TO authenticated
USING (public.is_ceo());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.point_transactions TO authenticated;
REVOKE ALL ON public.point_transactions FROM anon;

-- 4. Count approved leave days overlapping a given calendar month (YYYY-MM)
CREATE OR REPLACE FUNCTION public.get_approved_leave_days_in_month(
    p_employee_id UUID,
    p_month_key TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_month_start DATE;
    v_month_end DATE;
    v_days INTEGER := 0;
BEGIN
    v_month_start := to_date(p_month_key || '-01', 'YYYY-MM-DD');
    v_month_end := (v_month_start + INTERVAL '1 month' - INTERVAL '1 day')::DATE;

    SELECT COALESCE(
        SUM(
            GREATEST(
                0,
                (LEAST(COALESCE(l.end_date::DATE, l.start_date::DATE), v_month_end)
                 - GREATEST(l.start_date::DATE, v_month_start)) + 1
            )
        )::INTEGER,
        0
    )
    INTO v_days
    FROM public.leaves l
    WHERE l.employee_id = p_employee_id
      AND lower(COALESCE(l.status, '')) = 'approved'
      AND l.start_date::DATE <= v_month_end
      AND COALESCE(l.end_date::DATE, l.start_date::DATE) >= v_month_start;

    RETURN v_days;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_approved_leave_days_in_month(UUID, TEXT) TO authenticated;

-- 5. Idempotent monthly 100-point baseline allotment (returns newly_allotted boolean)
CREATE OR REPLACE FUNCTION public.rpc_ensure_monthly_points(
    p_employee_id UUID DEFAULT NULL,
    p_month_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_target_id UUID;
    v_actor_id UUID := public.get_current_employee_id();
    v_month_key TEXT;
    v_today_ist DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_inserted_id UUID;
    v_score INTEGER := 100;
BEGIN
    v_target_id := COALESCE(p_employee_id, v_actor_id);
    v_month_key := COALESCE(NULLIF(trim(p_month_key), ''), to_char(v_today_ist, 'YYYY-MM'));

    IF v_target_id IS NULL THEN
        RAISE EXCEPTION 'Target employee ID is required';
    END IF;

    IF v_target_id <> v_actor_id AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Unauthorized to initialize points for another user';
    END IF;

    INSERT INTO public.point_transactions (
        employee_id,
        month_key,
        rule_code,
        points_delta,
        reason,
        violation_date,
        awarded_by
    )
    VALUES (
        v_target_id,
        v_month_key,
        'MONTHLY_ALLOTMENT',
        0,
        'Monthly 100-point discipline credit allotted for ' || v_month_key,
        to_date(v_month_key || '-01', 'YYYY-MM-DD'),
        v_actor_id
    )
    ON CONFLICT (employee_id, month_key)
    WHERE rule_code = 'MONTHLY_ALLOTMENT' AND is_reverted = false
    DO NOTHING
    RETURNING id INTO v_inserted_id;

    SELECT GREATEST(0, 100 + COALESCE(SUM(points_delta), 0))::INTEGER
    INTO v_score
    FROM public.point_transactions
    WHERE employee_id = v_target_id
      AND month_key = v_month_key
      AND is_reverted = false;

    RETURN jsonb_build_object(
        'employee_id', v_target_id,
        'month_key', v_month_key,
        'newly_allotted', (v_inserted_id IS NOT NULL),
        'current_points', v_score
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_ensure_monthly_points(UUID, TEXT) TO authenticated;

-- 6. Server-authoritative manual deduction RPC (strictly enforces rule weights + CEO-only Admin rule)
CREATE OR REPLACE FUNCTION public.rpc_deduct_employee_points(
    p_employee_id UUID,
    p_rule_code TEXT,
    p_violation_date DATE DEFAULT NULL,
    p_reason TEXT DEFAULT NULL,
    p_reference_id UUID DEFAULT NULL,
    p_allow_manual_excess_leave BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor_id UUID := public.get_current_employee_id();
    v_actor_is_admin BOOLEAN := public.is_admin();
    v_actor_is_ceo BOOLEAN := public.is_ceo();
    v_target RECORD;
    v_rule TEXT := upper(trim(COALESCE(p_rule_code, '')));
    v_date DATE := COALESCE(p_violation_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE);
    v_month_key TEXT;
    v_delta INTEGER;
    v_default_reason TEXT;
    v_final_reason TEXT;
    v_approved_leave_days INTEGER := 0;
    v_existing_excess_count INTEGER := 0;
    v_leave_day_num INTEGER := NULL;
    v_row public.point_transactions%ROWTYPE;
    v_new_balance INTEGER := 100;
BEGIN
    IF v_actor_id IS NULL OR NOT v_actor_is_admin THEN
        RAISE EXCEPTION 'Only Administrators or CEO can decrease points';
    END IF;

    SELECT id, name, role, employee_id
    INTO v_target
    FROM public.employees
    WHERE id = p_employee_id;

    IF v_target.id IS NULL THEN
        RAISE EXCEPTION 'Target employee record not found';
    END IF;

    -- Requirement: Admins can decrease Employee points; ONLY CEO can decrease Admin points
    IF lower(COALESCE(v_target.role, '')) = 'admin' AND NOT v_actor_is_ceo THEN
        RAISE EXCEPTION 'Only the CEO can decrease points for an Administrator (%)', v_target.name;
    END IF;

    v_month_key := to_char(v_date, 'YYYY-MM');

    IF v_rule = 'ID_CARD' THEN
        v_delta := -2;
        v_default_reason := 'ID Card not worn / missing on ' || to_char(v_date, 'DD Mon YYYY');
    ELSIF v_rule = 'LACK_OF_WORK' THEN
        v_delta := -3;
        v_default_reason := 'Lack of everyday work logged on ' || to_char(v_date, 'DD Mon YYYY');
    ELSIF v_rule = 'UNINFORMED_LEAVE' THEN
        v_delta := -5;
        v_default_reason := 'Uninformed leave taken on ' || to_char(v_date, 'DD Mon YYYY');
    ELSIF v_rule = 'INFORMED_LEAVE_EXCESS' THEN
        v_delta := -1;
        v_approved_leave_days := public.get_approved_leave_days_in_month(p_employee_id, v_month_key);

        SELECT COUNT(*)
        INTO v_existing_excess_count
        FROM public.point_transactions
        WHERE employee_id = p_employee_id
          AND month_key = v_month_key
          AND rule_code = 'INFORMED_LEAVE_EXCESS'
          AND is_reverted = false;

        IF NOT COALESCE(p_allow_manual_excess_leave, false) THEN
            IF v_approved_leave_days <= 2 THEN
                RAISE EXCEPTION 'First 2 informed leave days per month are FREE (currently %/2 approved days used in %)', v_approved_leave_days, v_month_key;
            END IF;
            IF v_existing_excess_count >= (v_approved_leave_days - 2) THEN
                RAISE EXCEPTION 'All extra informed leave days beyond the 2 free days (% total in %) have already been deducted', v_approved_leave_days, v_month_key;
            END IF;
        END IF;

        v_leave_day_num := GREATEST(3, 3 + v_existing_excess_count);
        v_default_reason := 'Informed leave Day #' || v_leave_day_num || ' in ' || v_month_key || ' (exceeds 2 free days/month quota)';
    ELSIF v_rule = 'UNOBEY_ORDER' THEN
        v_delta := -1;
        v_default_reason := 'Unobey the order / instruction on ' || to_char(v_date, 'DD Mon YYYY');
    ELSE
        RAISE EXCEPTION 'Invalid deduction rule code: %', v_rule;
    END IF;

    v_final_reason := COALESCE(NULLIF(trim(p_reason), ''), v_default_reason);

    -- Ensure monthly 100-point baseline row exists cleanly
    PERFORM public.rpc_ensure_monthly_points(p_employee_id, v_month_key);

    INSERT INTO public.point_transactions (
        employee_id,
        month_key,
        rule_code,
        points_delta,
        reason,
        violation_date,
        reference_id,
        leave_day_number,
        awarded_by
    )
    VALUES (
        p_employee_id,
        v_month_key,
        v_rule,
        v_delta,
        v_final_reason,
        v_date,
        p_reference_id,
        v_leave_day_num,
        v_actor_id
    )
    RETURNING * INTO v_row;

    SELECT GREATEST(0, 100 + COALESCE(SUM(points_delta), 0))::INTEGER
    INTO v_new_balance
    FROM public.point_transactions
    WHERE employee_id = p_employee_id
      AND month_key = v_month_key
      AND is_reverted = false;

    RETURN jsonb_build_object(
        'transaction', to_jsonb(v_row),
        'remaining_points', v_new_balance,
        'month_key', v_month_key
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_deduct_employee_points(UUID, TEXT, DATE, TEXT, UUID, BOOLEAN) TO authenticated;

-- 7. Revert an accidental deduction (CEO for any user, Regular Admin for Staff only)
CREATE OR REPLACE FUNCTION public.rpc_revert_point_transaction(
    p_transaction_id UUID,
    p_revert_reason TEXT DEFAULT 'Reverted by administrator'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor_id UUID := public.get_current_employee_id();
    v_actor_is_admin BOOLEAN := public.is_admin();
    v_actor_is_ceo BOOLEAN := public.is_ceo();
    v_tx public.point_transactions%ROWTYPE;
    v_target_role TEXT;
    v_new_balance INTEGER := 100;
BEGIN
    IF v_actor_id IS NULL OR NOT v_actor_is_admin THEN
        RAISE EXCEPTION 'Unauthorized to revert points';
    END IF;

    SELECT * INTO v_tx FROM public.point_transactions WHERE id = p_transaction_id;
    IF v_tx.id IS NULL THEN
        RAISE EXCEPTION 'Point transaction not found';
    END IF;
    IF v_tx.rule_code = 'MONTHLY_ALLOTMENT' THEN
        RAISE EXCEPTION 'Monthly baseline allotment cannot be reverted';
    END IF;
    IF v_tx.is_reverted THEN
        RAISE EXCEPTION 'This deduction has already been reverted';
    END IF;

    SELECT role INTO v_target_role FROM public.employees WHERE id = v_tx.employee_id;
    IF lower(COALESCE(v_target_role, '')) = 'admin' AND NOT v_actor_is_ceo THEN
        RAISE EXCEPTION 'Only the CEO can revert points for an Administrator';
    END IF;

    UPDATE public.point_transactions
    SET is_reverted = true,
        reverted_by = v_actor_id,
        reverted_at = NOW(),
        revert_reason = COALESCE(NULLIF(trim(p_revert_reason), ''), 'Reverted by administrator')
    WHERE id = p_transaction_id
    RETURNING * INTO v_tx;

    SELECT GREATEST(0, 100 + COALESCE(SUM(points_delta), 0))::INTEGER
    INTO v_new_balance
    FROM public.point_transactions
    WHERE employee_id = v_tx.employee_id
      AND month_key = v_tx.month_key
      AND is_reverted = false;

    RETURN jsonb_build_object(
        'transaction', to_jsonb(v_tx),
        'remaining_points', v_new_balance,
        'month_key', v_tx.month_key
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_revert_point_transaction(UUID, TEXT) TO authenticated;

-- Optional realtime subscription enablement
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.point_transactions;
EXCEPTION
    WHEN OTHERS THEN NULL;
END $$;
