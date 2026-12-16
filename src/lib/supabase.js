import { createClient } from '@supabase/supabase-js';
import {
    bindRealtimeClientGuard,
    getRealtimeReconnectDelay,
    guardedSupabaseFetch,
} from '../utils/networkGuard';

const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL || 'https://ezemmoffwkryumflibuj.supabase.co';
const supabaseKey = import.meta.env?.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6ZW1tb2Zmd2tyeXVtZmxpYnVqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM0NzQ5NTgsImV4cCI6MjA5OTA1MDk1OH0.uVc-7UKTOIWHEQq2Vk8e43Qwxjq6GJTlkRPif4xCTjE';

// Support persistent sessions, PKCE Google OAuth redirects, offline fetch guard & bounded Realtime backoff
export const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce'
    },
    global: {
        fetch: guardedSupabaseFetch,
    },
    realtime: {
        reconnectAfterMs: getRealtimeReconnectDelay,
    },
});

bindRealtimeClientGuard(supabase.realtime);
