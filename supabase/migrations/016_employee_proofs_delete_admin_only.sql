-- =====================================================================================
-- XOFFICE MIGRATION 016: RESTRICT PROOF DOCUMENT DELETION TO ADMINS ONLY
-- =====================================================================================
-- Employees and Admins can both upload proof files to proofs/<employee_id>/...,
-- and Employees can view/download only their own proofs, while ONLY Admins can
-- delete any file under proofs/%.
-- =====================================================================================

DROP POLICY IF EXISTS "storage_objects_delete_policy" ON storage.objects;

CREATE POLICY "storage_objects_delete_policy" ON storage.objects
FOR DELETE TO authenticated
USING (
    bucket_id IN ('avatars', 'receipts', 'chat_attachments')
    AND (
        public.is_admin()
        OR (
            name NOT LIKE 'proofs/%'
            AND name LIKE public.get_current_employee_id()::text || '/%'
        )
    )
);
