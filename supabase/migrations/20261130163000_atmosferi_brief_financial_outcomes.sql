-- CRM-only quoted and won values, kept private by owner-specific RLS.
-- Applied to production via managed Supabase migration tool; safe to replay.
ALTER TABLE public.project_briefs
  ADD COLUMN IF NOT EXISTS quoted_amount_eur numeric(12,2),
  ADD COLUMN IF NOT EXISTS won_amount_eur numeric(12,2);
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.project_briefs'::regclass
   AND conname='project_briefs_quoted_amount_eur_valid') THEN
   ALTER TABLE public.project_briefs ADD CONSTRAINT project_briefs_quoted_amount_eur_valid
     CHECK (quoted_amount_eur IS NULL OR quoted_amount_eur BETWEEN 0 AND 1000000000);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.project_briefs'::regclass
   AND conname='project_briefs_won_amount_eur_valid') THEN
   ALTER TABLE public.project_briefs ADD CONSTRAINT project_briefs_won_amount_eur_valid
     CHECK (won_amount_eur IS NULL OR won_amount_eur BETWEEN 0 AND 1000000000);
 END IF;
END $$;
GRANT UPDATE (quoted_amount_eur, won_amount_eur) ON public.project_briefs TO authenticated;
CREATE OR REPLACE VIEW public.atmosferi_brief_pipeline WITH (security_invoker = true) AS
SELECT id, created_at, name, email, mode, summary, source, status,
       sales_stage, sales_notes, sales_updated_at,
       details ->> 'pricing_package' AS pricing_package,
       details ->> 'via' AS guide_origin,
       details ->> 'language' AS language,
       details ->> 'from' AS form_preset,
       next_action_on, quoted_amount_eur, won_amount_eur
FROM public.project_briefs;
GRANT SELECT ON public.atmosferi_brief_pipeline TO authenticated;
