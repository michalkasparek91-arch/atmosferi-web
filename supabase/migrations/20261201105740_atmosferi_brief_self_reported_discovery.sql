-- Applied through the Atmosferi Supabase migration API. Preserve owner-only RLS.
CREATE OR REPLACE VIEW public.atmosferi_brief_pipeline WITH (security_invoker = true) AS
SELECT id, created_at, name, email, mode, summary, source, status,
 sales_stage, sales_notes, sales_updated_at,
 details->>'pricing_package' AS pricing_package,
 details->>'via' AS guide_origin,
 details->>'language' AS language,
 details->>'from' AS form_preset,
 next_action_on, quoted_amount_eur, won_amount_eur,
 CASE WHEN jsonb_typeof(details->'needs')='array' THEN details->'needs' ELSE NULL END AS selected_needs,
 CASE WHEN details->>'discovery_source' IN ('chatgpt','gemini','perplexity','claude','copilot','other_ai','search','recommendation','social','other')
 THEN details->>'discovery_source' ELSE NULL END AS discovery_source
FROM public.project_briefs;
GRANT SELECT ON public.atmosferi_brief_pipeline TO authenticated;
