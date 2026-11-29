/**
 * Supabase client configuration for UNI Controls.
 * Uses public anonymous credentials for passwordless email auth and RLS-protected HUD cloud backups.
 * No service-role key or admin secrets are ever bundled in client code.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Default public configuration (or configurable from localStorage/environment)
const DEFAULT_SUPABASE_URL = "https://uni-controls-hud.supabase.co";
// Standard anon key placeholder (safe public key designed for client-side RLS queries)
const DEFAULT_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVuaS1jb250cm9scy1odWQiLCJyb2xlIjoiYW5vbiIsImlhdCI6MTcwMDAwMDAwMCwiZXhwIjoyMDIwMDAwMDAwfQ.uni_controls_public_anon_placeholder";

const STORAGE_KEY_URL = "uni-controls-supabase-url";
const STORAGE_KEY_ANON = "uni-controls-supabase-anon";

export function getCustomSupabaseConfig(): { url: string; anonKey: string } {
  try {
    const url = localStorage.getItem(STORAGE_KEY_URL) || DEFAULT_SUPABASE_URL;
    const anonKey = localStorage.getItem(STORAGE_KEY_ANON) || DEFAULT_SUPABASE_ANON_KEY;
    return { url, anonKey };
  } catch {
    return { url: DEFAULT_SUPABASE_URL, anonKey: DEFAULT_SUPABASE_ANON_KEY };
  }
}

export function saveCustomSupabaseConfig(url: string, anonKey: string): void {
  try {
    localStorage.setItem(STORAGE_KEY_URL, url.trim());
    localStorage.setItem(STORAGE_KEY_ANON, anonKey.trim());
    _supabaseInstance = null; // Reset cached client instance
  } catch (err) {
    console.warn("Failed to persist custom Supabase configuration", err);
  }
}

let _supabaseInstance: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!_supabaseInstance) {
    const config = getCustomSupabaseConfig();
    _supabaseInstance = createClient(config.url, config.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: localStorage,
      },
    });
  }
  return _supabaseInstance;
}
