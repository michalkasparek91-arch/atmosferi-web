-- Older forms submit no UUID; all existing rows remain unaffected.
ALTER TABLE public.project_briefs ADD COLUMN IF NOT EXISTS submission_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS project_briefs_submission_id_unique
  ON public.project_briefs (submission_id)
  WHERE submission_id IS NOT NULL;
