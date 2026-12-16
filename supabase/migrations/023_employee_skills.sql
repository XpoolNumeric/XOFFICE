-- Migration 023: Add skills column on public.employees so employee skills sync cleanly across devices and are visible to Admins
ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS skills JSONB DEFAULT '[]'::jsonb;

UPDATE public.employees
SET skills = '[]'::jsonb
WHERE skills IS NULL;

NOTIFY pgrst, 'reload schema';
