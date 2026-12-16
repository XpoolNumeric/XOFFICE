-- =========================================================================
-- OPTIONAL CHAT ENHANCEMENT SCRIPT FOR SUPABASE
-- Note: The application is built to work immediately without running this,
-- but running this provides native indexing and optimal real-time performance.
-- =========================================================================

-- 1. Ensure realtime publication is listening to all changes on messages
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE messages;
    END IF;
END $$;

-- 2. Indexes for message search and ordering
CREATE INDEX IF NOT EXISTS idx_messages_created_at_desc ON messages (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_channel_team ON messages (channel_type, team_name);

-- 3. Ensure avatars bucket exists and is public for attachments
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

-- Grant public read and write access on storage objects
DROP POLICY IF EXISTS "Public Read Access" ON storage.objects;
CREATE POLICY "Public Read Access" ON storage.objects
    FOR SELECT TO public USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Public Insert Access" ON storage.objects;
CREATE POLICY "Public Insert Access" ON storage.objects
    FOR INSERT TO public WITH CHECK (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Public Update Access" ON storage.objects;
CREATE POLICY "Public Update Access" ON storage.objects
    FOR UPDATE TO public USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Public Delete Access" ON storage.objects;
CREATE POLICY "Public Delete Access" ON storage.objects
    FOR DELETE TO public USING (bucket_id = 'avatars');

