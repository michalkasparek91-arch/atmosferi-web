-- Owner-only sales pipeline. Applied to production via managed Supabase migrations.
ALTER TABLE public.project_briefs
  ADD COLUMN IF NOT EXISTS sales_stage text NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS sales_notes text,
  ADD COLUMN IF NOT EXISTS sales_updated_at timestamptz;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='project_briefs_sales_stage_allowed' AND conrelid='public.project_briefs'::regclass) THEN
  ALTER TABLE public.project_briefs ADD CONSTRAINT project_briefs_sales_stage_allowed CHECK (sales_stage IN ('new','contacted','proposal','won','lost','test'));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='project_briefs' AND policyname='Atmosferi owner can read project briefs') THEN
  CREATE POLICY "Atmosferi owner can read project briefs" ON public.project_briefs FOR SELECT TO authenticated
    USING ((auth.jwt()->>'email')='michal.kasparek91@gmail.com' AND (SELECT public.is_admin(auth.uid())));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='project_briefs' AND policyname='Atmosferi owner can update project briefs') THEN
  CREATE POLICY "Atmosferi owner can update project briefs" ON public.project_briefs FOR UPDATE TO authenticated
    USING ((auth.jwt()->>'email')='michal.kasparek91@gmail.com' AND (SELECT public.is_admin(auth.uid())))
    WITH CHECK ((auth.jwt()->>'email')='michal.kasparek91@gmail.com' AND (SELECT public.is_admin(auth.uid())));
 END IF;
END $$;
GRANT SELECT ON public.project_briefs TO authenticated;
GRANT UPDATE (sales_stage,sales_notes,sales_updated_at) ON public.project_briefs TO authenticated;
CREATE OR REPLACE VIEW public.atmosferi_brief_pipeline WITH (security_invoker = true) AS
 SELECT id,created_at,name,email,mode,summary,source,status,sales_stage,sales_notes,sales_updated_at,
        details->>'pricing_package' AS pricing_package,details->>'via' AS guide_origin,
        details->>'language' AS language,details->>'from' AS form_preset
 FROM public.project_briefs;
GRANT SELECT ON public.atmosferi_brief_pipeline TO authenticated;
