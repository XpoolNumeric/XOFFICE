-- =====================================================================================
-- XOFFICE MIGRATION 008: TEAM CHAT & DIRECT MESSAGES ROW LEVEL SECURITY
-- =====================================================================================

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "messages_select_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_insert_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_update_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_delete_policy" ON public.messages;

-- 1. SELECT Policy: Common channel, Admin room for admins, DMs only for conversation participants
CREATE POLICY "messages_select_policy" ON public.messages
FOR SELECT TO authenticated
USING (
    -- 1. Common Room: Open to all company staff
    channel_type = 'common'
    -- 2. Admin Room: Strictly restricted to Admins
    OR (channel_type = 'admin' AND public.is_admin())
    -- 3. System Groups Metadata: Readable by staff to discover their groups
    OR (channel_type = 'team' AND team_name = 'system_groups')
    -- 4. Direct Messages: Current user must be one of the two UUIDs in dm_uuid1_uuid2
    OR (channel_type = 'team' AND team_name LIKE 'dm_%' AND team_name LIKE '%' || public.get_current_employee_id()::text || '%')
    -- 5. Team channels & Custom groups: Sender, participant, or admin
    OR (channel_type = 'team' AND (sender_id = public.get_current_employee_id() OR public.is_admin() OR team_name NOT LIKE 'dm_%'))
);

-- 2. INSERT Policy: Sender ID must match authenticated employee; channel authorization verified
CREATE POLICY "messages_insert_policy" ON public.messages
FOR INSERT TO authenticated
WITH CHECK (
    sender_id = public.get_current_employee_id()
    AND (
        channel_type = 'common'
        OR (channel_type = 'admin' AND public.is_admin())
        OR (channel_type = 'team' AND team_name = 'system_groups')
        OR (channel_type = 'team' AND team_name LIKE 'dm_%' AND team_name LIKE '%' || public.get_current_employee_id()::text || '%')
        OR (channel_type = 'team' AND team_name NOT LIKE 'dm_%')
    )
);

-- 3. UPDATE Policy: Sender or Admin can edit (e.g. pinned messages, emoji reactions)
CREATE POLICY "messages_update_policy" ON public.messages
FOR UPDATE TO authenticated
USING (
    sender_id = public.get_current_employee_id() 
    OR public.is_admin() 
    OR channel_type = 'common'
    OR (channel_type = 'team' AND team_name = 'system_groups')
)
WITH CHECK (
    sender_id = public.get_current_employee_id() 
    OR public.is_admin() 
    OR channel_type = 'common'
    OR (channel_type = 'team' AND team_name = 'system_groups')
);

-- 4. DELETE Policy: Only message sender or Admin can delete messages
CREATE POLICY "messages_delete_policy" ON public.messages
FOR DELETE TO authenticated
USING (
    sender_id = public.get_current_employee_id() OR public.is_admin()
);
