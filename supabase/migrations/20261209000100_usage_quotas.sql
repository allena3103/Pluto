-- Daily quotas for model calls (web chat, SMS, /api/agent/reply). Counters live in Postgres so
-- every serverless instance shares them. Days are UTC dates.
--
-- Posture: both tables have RLS on, no policies, and no grants for anon or authenticated, so a
-- student can neither read nor change them. Students reach them only through
-- consume_llm_quota(), which always charges the caller's own auth.uid() and reads the limits from
-- usage_limits (never from arguments). Only the service role may name another student.

create table public.usage_limits (
  name text primary key,
  daily_limit integer not null check (daily_limit >= 0)
);

insert into public.usage_limits (name, daily_limit) values
  ('llm_user', 30),       -- a signed-in student, per day
  ('llm_new_user', 10),   -- an account less than 24 hours old, per day
  ('llm_judge', 300),     -- the shared "Try the demo" account, per day
  ('llm_ip', 20),         -- per client IP, for the judge account and new accounts, per day
  ('llm_global', 1000)    -- every model call together, per day
on conflict (name) do nothing;

create table public.usage_counters (
  bucket text not null,
  scope_key text not null,
  day date not null,
  count integer not null default 0 check (count >= 0),
  primary key (bucket, scope_key, day)
);

create index usage_counters_day_idx on public.usage_counters (day);

alter table public.usage_limits enable row level security;
alter table public.usage_counters enable row level security;

revoke all on table public.usage_limits from public, anon, authenticated;
revoke all on table public.usage_counters from public, anon, authenticated;
grant all on table public.usage_limits to service_role;
grant all on table public.usage_counters to service_role;

-- Adds one to a counter unless it already reached p_limit. Atomic under concurrency: the upsert
-- locks the row and re-checks the WHERE clause on the latest version. Service role only.
create or replace function public.consume_daily_quota(p_bucket text, p_key text, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_count integer;
begin
  if p_limit is null or p_limit <= 0 then
    return false;
  end if;
  insert into public.usage_counters as c (bucket, scope_key, day, count)
  values (p_bucket, p_key, v_today, 1)
  on conflict (bucket, scope_key, day)
  do update set count = c.count + 1
  where c.count < p_limit
  returning c.count into v_count;
  return v_count is not null;
end;
$$;

revoke all on function public.consume_daily_quota(text, text, integer) from public, anon, authenticated;
grant execute on function public.consume_daily_quota(text, text, integer) to service_role;

-- Charges one model call. Returns { allowed, reason, tier, first_refusal }:
--   reason: null when allowed, else 'user' | 'ip' | 'global' (which limit was reached)
--   tier: which per-student limit applied ('llm_user' | 'llm_new_user' | 'llm_judge')
--   first_refusal: true for the student's first refused call today (SMS sends one notice)
-- Either every counter moves or none does. A signed-in caller is always charged as itself;
-- p_student_id is honoured only for the service role (SMS webhook, /api/agent/reply).
create or replace function public.consume_llm_quota(p_student_id uuid default null, p_ip_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := auth.uid();
  v_student uuid;
  v_created timestamptz;
  v_judge boolean;
  v_tier text;
  v_reason text;
  v_first boolean := false;
begin
  if v_caller is not null then
    if p_student_id is not null and p_student_id <> v_caller then
      raise exception 'consume_llm_quota: a student may only charge their own quota' using errcode = '42501';
    end if;
    v_student := v_caller;
  -- Not current_user: inside SECURITY DEFINER that is always the owner.
  elsif coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    v_student := p_student_id;
  else
    raise exception 'consume_llm_quota: not allowed' using errcode = '42501';
  end if;

  if v_student is null then
    raise exception 'consume_llm_quota: student id is required' using errcode = '22004';
  end if;

  select u.created_at, coalesce(u.raw_app_meta_data ->> 'judge', '') = 'true'
    into v_created, v_judge
    from auth.users u
   where u.id = v_student;
  if not found then
    raise exception 'consume_llm_quota: unknown student' using errcode = '22023';
  end if;

  v_tier := case
    when v_judge then 'llm_judge'
    when v_created > now() - interval '24 hours' then 'llm_new_user'
    else 'llm_user'
  end;

  if p_ip_hash is not null and p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'consume_llm_quota: ip hash must be 64 hex characters' using errcode = '22023';
  end if;

  begin
    if not public.consume_daily_quota('llm:student', v_student::text,
        (select l.daily_limit from public.usage_limits l where l.name = v_tier)) then
      raise exception using errcode = 'PQ001', message = 'user';
    end if;
    -- The judge account is shared by every demo visitor, and new accounts are cheap to make,
    -- so those two also count per client IP when the caller knows it.
    if p_ip_hash is not null and v_tier in ('llm_judge', 'llm_new_user') then
      if not public.consume_daily_quota('llm:ip', p_ip_hash,
          (select l.daily_limit from public.usage_limits l where l.name = 'llm_ip')) then
        raise exception using errcode = 'PQ001', message = 'ip';
      end if;
    end if;
    if not public.consume_daily_quota('llm:global', 'all',
        (select l.daily_limit from public.usage_limits l where l.name = 'llm_global')) then
      raise exception using errcode = 'PQ001', message = 'global';
    end if;
  exception when sqlstate 'PQ001' then
    -- Leaving this block undoes every counter it moved.
    v_reason := sqlerrm;
  end;

  if v_reason is null then
    return jsonb_build_object('allowed', true, 'reason', null, 'tier', v_tier, 'first_refusal', false);
  end if;

  v_first := public.consume_daily_quota('llm:refusal_notice', v_student::text, 1);
  return jsonb_build_object('allowed', false, 'reason', v_reason, 'tier', v_tier, 'first_refusal', v_first);
end;
$$;

revoke all on function public.consume_llm_quota(uuid, text) from public, anon;
grant execute on function public.consume_llm_quota(uuid, text) to authenticated, service_role;

notify pgrst, 'reload schema';
