-- Preserve selected enquiry services for owner-only analytics.
-- Already applied through Supabase managed migrations; CREATE OR REPLACE keeps the
-- existing view, its security_invoker behavior and its existing column order.
CREATE OR REPLACE VIEW public.atmosferi_brief_pipeline WITH (security_invoker = true) AS
SELECT
  id, created_at, name, email, mode, summary, source, status,
  sales_stage, sales_notes, sales_updated_at,
  details ->> 'pricing_package' AS pricing_package,
  details ->> 'via' AS guide_origin,
  details ->> 'language' AS language,
  details ->> 'from' AS form_preset,
  next_action_on, quoted_amount_eur, won_amount_eur,
  CASE WHEN jsonb_typeof(details->'needs') = 'array'
    THEN details->'needs' ELSE NULL END AS selected_needs
FROM public.project_briefs;
GRANT SELECT ON public.atmosferi_brief_pipeline TO authenticated;
