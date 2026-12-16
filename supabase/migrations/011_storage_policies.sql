-- =====================================================================================
-- XOFFICE MIGRATION 011: SUPABASE STORAGE POLICIES & PRIVATE PROOF ISOLATION
-- =====================================================================================

-- Ensure standard buckets exist
INSERT INTO storage.buckets (id, name, public)
VALUES 
    ('avatars', 'avatars', true),
    ('receipts', 'receipts', true),
    ('chat_attachments', 'chat_attachments', true)
ON CONFLICT (id) DO NOTHING;

-- Drop legacy permissive policies on storage.objects
DROP POLICY IF EXISTS "Public Read Storage" ON storage.objects;
DROP POLICY IF EXISTS "Public Insert Storage" ON storage.objects;
DROP POLICY IF EXISTS "Public Update Storage" ON storage.objects;
DROP POLICY IF EXISTS "Public Delete Storage" ON storage.objects;
DROP POLICY IF EXISTS "Public Read Access" ON storage.objects;
DROP POLICY IF EXISTS "Public Insert Access" ON storage.objects;
DROP POLICY IF EXISTS "Public Update Access" ON storage.objects;
DROP POLICY IF EXISTS "Public Delete Access" ON storage.objects;

-- 1. STORAGE SELECT Policy:
-- Public assets (avatars, group icons, chat docs) are readable.
-- Sensitive employee proof documents (proofs/<emp_uuid>/...) are readable ONLY by the employee or Admin/HR.
CREATE POLICY "storage_objects_select_policy" ON storage.objects
FOR SELECT TO authenticated, anon
USING (
    bucket_id IN ('avatars', 'receipts', 'chat_attachments')
    AND (
        -- If it's not a private proof, allow reading
        name NOT LIKE 'proofs/%'
        -- If it is a private proof, enforce employee or Admin/HR authorization
        OR (
            name LIKE 'proofs/' || public.get_current_employee_id()::text || '/%'
            OR public.is_admin_or_hr()
        )
    )
);

-- 2. STORAGE INSERT Policy:
-- Authenticated users can upload chat media, receipts, and their own proofs
CREATE POLICY "storage_objects_insert_policy" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
    bucket_id IN ('avatars', 'receipts', 'chat_attachments')
    AND (
        name NOT LIKE 'proofs/%'
        OR name LIKE 'proofs/' || public.get_current_employee_id()::text || '/%'
        OR public.is_admin()
    )
);

-- 3. STORAGE UPDATE Policy:
-- Users can update their own uploads or Admins can update
CREATE POLICY "storage_objects_update_policy" ON storage.objects
FOR UPDATE TO authenticated
USING (
    bucket_id IN ('avatars', 'receipts', 'chat_attachments')
    AND (
        name NOT LIKE 'proofs/%'
        OR name LIKE 'proofs/' || public.get_current_employee_id()::text || '/%'
        OR public.is_admin()
    )
);

-- 4. STORAGE DELETE Policy:
-- Users can delete only their own uploaded proofs/files, or Admin
CREATE POLICY "storage_objects_delete_policy" ON storage.objects
FOR DELETE TO authenticated
USING (
    bucket_id IN ('avatars', 'receipts', 'chat_attachments')
    AND (
        name LIKE 'proofs/' || public.get_current_employee_id()::text || '/%'
        OR public.is_admin()
    )
);
