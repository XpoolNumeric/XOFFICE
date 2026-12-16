-- =====================================================================================
-- XOFFICE - AUTOMATIC CHAT NOTIFICATIONS DATABASE TRIGGER
-- =====================================================================================
-- This trigger automatically generates notification records in the 'notifications'
-- table whenever any message is sent in Common Room, Admin Room, Custom Groups, or DMs.
-- 
-- Why this is critical:
-- Even if an employee sends a message from an older APK or browser version,
-- Supabase database itself immediately creates the notifications for all recipients!
-- =====================================================================================

CREATE OR REPLACE FUNCTION notify_chat_message()
RETURNS TRIGGER AS $$
DECLARE
    sender_emp_name TEXT;
    msg_preview TEXT;
    content_json JSONB;
    grp_record RECORD;
    member_id TEXT;
    emp_uuid UUID;
BEGIN
    -- Ignore system group metadata messages
    IF NEW.channel_type = 'team' AND NEW.team_name = 'system_groups' THEN
        RETURN NEW;
    END IF;

    -- Try to parse content JSON
    BEGIN
        content_json := NEW.content::jsonb;
        -- If it is group meta, ignore
        IF content_json->>'is_group_meta' = 'true' THEN
            RETURN NEW;
        END IF;
        msg_preview := COALESCE(content_json->>'text', '');
        IF msg_preview = '' THEN
            IF content_json->>'type' = 'image' THEN
                msg_preview := '📷 Photo';
            ELSIF content_json->>'type' = 'document' THEN
                msg_preview := '📄 Document';
            ELSIF content_json->>'type' = 'voice' THEN
                msg_preview := '🎙️ Voice note';
            ELSE
                msg_preview := 'New message';
            END IF;
        END IF;
    EXCEPTION WHEN OTHERS THEN
        msg_preview := SUBSTRING(NEW.content FROM 1 FOR 100);
    END;

    sender_emp_name := COALESCE(NEW.sender_name, 'Colleague');

    -- 1. COMMON ROOM
    IF NEW.channel_type = 'common' THEN
        INSERT INTO notifications (recipient_user_id, sender_user_id, type, title, message, data)
        SELECT 
            e.id, 
            NEW.sender_id, 
            'CHAT', 
            'Common Room • ' || sender_emp_name, 
            msg_preview, 
            jsonb_build_object('screen', '/chat', 'channelId', 'common')
        FROM employees e
        WHERE e.id != NEW.sender_id;

    -- 2. ADMIN ROOM
    ELSIF NEW.channel_type = 'admin' THEN
        INSERT INTO notifications (recipient_user_id, sender_user_id, type, title, message, data)
        SELECT 
            e.id, 
            NEW.sender_id, 
            'CHAT', 
            'Admin Room • ' || sender_emp_name, 
            msg_preview, 
            jsonb_build_object('screen', '/chat', 'channelId', 'admin')
        FROM employees e
        WHERE e.role = 'admin' AND e.id != NEW.sender_id;

    -- 3. DIRECT MESSAGE (dm_uuid1_uuid2)
    ELSIF NEW.channel_type = 'team' AND NEW.team_name LIKE 'dm_%' THEN
        FOR member_id IN 
            SELECT regexp_split_to_table(REPLACE(NEW.team_name, 'dm_', ''), '_')
        LOOP
            BEGIN
                emp_uuid := member_id::uuid;
                IF emp_uuid != NEW.sender_id THEN
                    INSERT INTO notifications (recipient_user_id, sender_user_id, type, title, message, data)
                    VALUES (
                        emp_uuid,
                        NEW.sender_id,
                        'CHAT',
                        sender_emp_name,
                        msg_preview,
                        jsonb_build_object('screen', '/chat', 'channelId', NEW.team_name)
                    );
                END IF;
            EXCEPTION WHEN OTHERS THEN
                -- not a valid uuid, ignore
            END;
        END LOOP;

    -- 4. CUSTOM GROUPS (grp_...)
    ELSIF NEW.channel_type = 'team' AND NEW.team_name LIKE 'grp_%' THEN
        -- Find the latest group meta for this group in system_groups
        FOR grp_record IN 
            SELECT content::jsonb->'group' AS grp
            FROM messages
            WHERE channel_type = 'team' AND team_name = 'system_groups'
            ORDER BY created_at DESC
        LOOP
            IF grp_record.grp->>'id' = NEW.team_name THEN
                -- Found group! Extract member IDs
                FOR member_id IN 
                    SELECT jsonb_array_elements_text(grp_record.grp->'members')
                LOOP
                    BEGIN
                        -- Resolve to employee UUID
                        SELECT e.id INTO emp_uuid
                        FROM employees e
                        WHERE e.id::text = member_id OR e.employee_id = member_id
                        LIMIT 1;

                        IF emp_uuid IS NOT NULL AND emp_uuid != NEW.sender_id THEN
                            -- Don't insert duplicate notification if already inserted within last 2 seconds
                            IF NOT EXISTS (
                                SELECT 1 FROM notifications 
                                WHERE recipient_user_id = emp_uuid 
                                  AND data->>'channelId' = NEW.team_name 
                                  AND created_at > (NOW() - INTERVAL '2 seconds')
                            ) THEN
                                INSERT INTO notifications (recipient_user_id, sender_user_id, type, title, message, data)
                                VALUES (
                                    emp_uuid,
                                    NEW.sender_id,
                                    'CHAT',
                                    COALESCE(grp_record.grp->>'name', 'Group') || ' • ' || sender_emp_name,
                                    msg_preview,
                                    jsonb_build_object('screen', '/chat', 'channelId', NEW.team_name)
                                );
                            END IF;
                        END IF;
                    EXCEPTION WHEN OTHERS THEN
                        -- ignore error for individual member
                    END;
                END LOOP;
                EXIT; -- only process the latest definition of this group
            END IF;
        END LOOP;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Attach trigger to messages table
DROP TRIGGER IF EXISTS trg_notify_chat_message ON messages;
CREATE TRIGGER trg_notify_chat_message
AFTER INSERT ON messages
FOR EACH ROW
EXECUTE FUNCTION notify_chat_message();

SELECT 'SUCCESS: Chat notifications trigger installed!' AS result;
