-- Turn every acquisition campaign on, make the bounce brake less jumpy, and let the admin
-- pause/resume sending without SQL.

-- 1) All acquisition templates run automatically (follow-ups stay manual: they must not be
--    sent as a first e-mail). One company is never contacted twice: the sender now excludes
--    every lead that already has any e-mail in the outbox (_shared/outreach-leads.ts).
update public.email_templates
   set trigger_type = 'cron', is_enabled = true, updated_at = now()
 where category in ('architekt','architekti','developeri','interiery','urbanismus','reality','stavebnictvi','agentury')
   and coalesce(language, '') <> ''
   and slug not ilike '%followup%';

-- 2) Bounce brake: a single run with 2 bad addresses out of 23 stopped everything.
--    Now: spam complaint or provider block stops at once; bounces stop sending only at
--    8 or more in 24 h, or at 5 % once there are at least 50 attempts (Amazon SES reviews
--    accounts from 5 %, so the brake still fires before that becomes a problem).
create or replace function public.suppress_failed_email_recipient() returns trigger
language plpgsql security invoker set search_path='' as $$
declare recipient text; settings public.email_dispatch_state%rowtype; total integer; failures integer;
begin
 if TG_OP='UPDATE' and OLD.delivery_status is not distinct from NEW.delivery_status then return NEW; end if;
 if NEW.delivery_status not in ('bounced','spam','unsubscribed','blocked') then return NEW; end if;
 if NEW.delivery_status in ('bounced','spam','unsubscribed') then
  select lower(trim(email)) into recipient from public.marketing_leads where id=NEW.lead_id;
  if recipient is not null then
   insert into public.email_recipient_suppression(email,reason) values(recipient,'delivery_'||NEW.delivery_status) on conflict(email) do nothing;
   update public.marketing_leads set outreach_import_review=true,outreach_email_ready=false,
    tags=array(select distinct x from unnest(coalesce(tags,'{}')||array['email:suppressed']) x)
   where lower(trim(email))=recipient;
  end if;
 end if;
 if NEW.delivery_status='unsubscribed' then return NEW; end if;
 select * into settings from public.email_dispatch_state where id=1 for update;
 if settings.safety_started_at is null or coalesce(NEW.sent_at,NEW.dispatch_attempted_at)<settings.safety_started_at then return NEW; end if;
 if NEW.delivery_status='spam' then
  update public.email_dispatch_state set enabled=false,safety_paused=true,last_error='Pozastaveno: příjemce označil zprávu jako spam. Zkontrolujte doručitelnost.' where id=1;
 elsif NEW.provider=settings.provider and NEW.delivery_status='blocked' then
  update public.email_dispatch_state set enabled=false,safety_paused=true,last_error='Pozastaveno: server příjemce blokuje poskytovatele. '||left(coalesce(NEW.error_message,''),300) where id=1;
 elsif NEW.provider=settings.provider and NEW.delivery_status='bounced' then
  select count(*),count(*) filter(where delivery_status='bounced') into total,failures
  from public.email_outbox where provider=settings.provider
   and coalesce(sent_at,dispatch_attempted_at)>=greatest(settings.safety_started_at,now()-interval '24 hours')
   and status in ('sent','failed');
  if failures>=8 or (total>=50 and failures::numeric/total>=0.05) then
   update public.email_dispatch_state set enabled=false,safety_paused=true,
    last_error=format('Pozastaveno: %s nedoručitelných zpráv z %s pokusů za posledních 24 h. Chybné adresy byly vyřazeny.',failures,total) where id=1;
  end if;
 end if;
 return NEW;
end;
$$;

-- 3) Admin switch for acquisition sending (the table itself is read-only for the admin).
create or replace function public.admin_set_email_dispatch(p_enabled boolean, p_daily_limit integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.email_dispatch_state%rowtype;
begin
  if not public.is_admin((select auth.uid())) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.email_dispatch_state set
    enabled = p_enabled,
    daily_limit = coalesce(least(greatest(p_daily_limit, 1), 300), daily_limit),
    safety_paused = case when p_enabled then false else safety_paused end,
    last_error = case when p_enabled then null else last_error end,
    safety_started_at = case when p_enabled then now() else safety_started_at end
  where id = 1
  returning * into r;
  return jsonb_build_object('enabled', r.enabled, 'daily_limit', r.daily_limit, 'safety_paused', r.safety_paused);
end $$;
revoke all on function public.admin_set_email_dispatch(boolean, integer) from public, anon;
grant execute on function public.admin_set_email_dispatch(boolean, integer) to authenticated;

-- 4) Resume now (the brake starts counting again from this moment).
update public.email_dispatch_state
   set enabled = true, safety_paused = false, last_error = null, safety_started_at = now()
 where id = 1;
