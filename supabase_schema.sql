-- ==============================================================================
-- UNI Controls — Supabase Database Schema & Row-Level Security (RLS) Policies
-- Passwordless Email Authentication, User Profiles & HUD Cloud Backup
-- ==============================================================================

-- 1. Create profiles table linked directly to auth.users (Supabase managed)
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    last_login TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    preferences JSONB DEFAULT '{}'::jsonb NOT NULL,
    sync_status TEXT DEFAULT 'synced' NOT NULL
);

-- Enable RLS for profiles
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

-- Profiles Security Policies:
-- Users can only read their own profile
CREATE POLICY "Users can view own profile"
    ON public.user_profiles
    FOR SELECT
    USING (auth.uid() = id);

-- Users can only insert/update their own profile
CREATE POLICY "Users can upsert own profile"
    ON public.user_profiles
    FOR ALL
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- 2. Create user HUD backups table
CREATE TABLE IF NOT EXISTS public.user_hud_backups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    profiles JSONB NOT NULL,
    global_settings JSONB NOT NULL,
    version INT DEFAULT 2 NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    CONSTRAINT unique_user_hud_backup UNIQUE (user_id)
);

-- Enable RLS for HUD backups
ALTER TABLE public.user_hud_backups ENABLE ROW LEVEL SECURITY;

-- HUD Backups Security Policies:
-- Users can only view their own HUD backups
CREATE POLICY "Users can view own HUD backup"
    ON public.user_hud_backups
    FOR SELECT
    USING (auth.uid() = user_id);

-- Users can insert their own HUD backup
CREATE POLICY "Users can insert own HUD backup"
    ON public.user_hud_backups
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

-- Users can update only their own HUD backup
CREATE POLICY "Users can update own HUD backup"
    ON public.user_hud_backups
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- 3. Automatic Trigger to create user_profile upon Supabase Auth signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.user_profiles (id, email, created_at, last_login)
    VALUES (new.id, new.email, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE
    SET last_login = NOW();
    RETURN new;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger firing on auth.users insert
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();
