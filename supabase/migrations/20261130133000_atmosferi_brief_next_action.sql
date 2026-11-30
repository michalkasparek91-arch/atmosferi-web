-- Manually scheduled follow-up dates for the existing owner-only enquiry pipeline.
-- Already applied to production; this migration is idempotent.
ALTER TABLE public.project_briefs
  ADD COLUMN IF NOT EXISTS next_action_on date;
GRANT UPDATE (next_action_on) ON public.project_briefs TO authenticated;
CREATE OR REPLACE VIEW public.atmosferi_brief_pipeline WITH (security_invoker = true) AS
SELECT
  id, created_at, name, email, mode, summary, source, status,
  sales_stage, sales_notes, sales_updated_at,
  details ->> 'pricing_package' AS pricing_package,
  details ->> 'via' AS guide_origin,
  details ->> 'language' AS language,
  details ->> 'from' AS form_preset,
  next_action_on
FROM public.project_briefs;
GRANT SELECT ON public.atmosferi_brief_pipeline TO authenticated;
