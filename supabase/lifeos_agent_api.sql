-- Life OS 只读导出接口
-- 在 Supabase SQL Editor 里整份执行。不会改现有 app_data 的读写策略，站点可以继续用。
--
-- 执行后还要单独设置令牌（不要把令牌写进这个仓库）：
--   select lifeos_private.set_agent_token('这里换成你自己生成的长令牌', 'weekly-summary');
--
-- 代理调用：
--   POST /rest/v1/rpc/lifeos_export_records
--   Header: apikey + Authorization 仍用公开的 publishable/anon key（Supabase 网关要求）
--   Body: {"p_token":"<专用令牌>","p_from":"2026-12-01","p_to":"2026-12-31"}
--
-- 这个函数只返回去掉密钥后的记录。在表权限收紧之前，公开 key 仍能直接读写 app_data。

create extension if not exists pgcrypto;

create schema if not exists lifeos_private;
revoke all on schema lifeos_private from public, anon, authenticated;

create table if not exists lifeos_private.agent_tokens (
  id bigserial primary key,
  token_hash text not null unique,
  label text not null default 'agent',
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

revoke all on table lifeos_private.agent_tokens from public, anon, authenticated;

create or replace function lifeos_private.parse_value(v jsonb)
returns jsonb
language plpgsql
immutable
as $$
begin
  if v is null then
    return null;
  end if;
  if jsonb_typeof(v) = 'string' then
    begin
      return (v #>> '{}')::jsonb;
    exception when others then
      return v;
    end;
  end if;
  return v;
end;
$$;

create or replace function lifeos_private.is_secret_key(p_key text)
returns boolean
language sql
immutable
as $$
  select
    p_key is null
    or p_key like '\_\_%' escape '\'
    or p_key in ('__auth_password__', 'life-os-gemini-key')
    or p_key ilike '%password%'
    or p_key ilike '%secret%'
    or p_key ilike '%token%'
    or p_key ilike '%api-key%'
    or p_key ilike '%apikey%'
    or p_key ilike '%gemini%';
$$;

create or replace function lifeos_private.key_date(p_key text)
returns date
language plpgsql
immutable
as $$
declare
  stamp text;
begin
  stamp := substring(p_key from '(\d{4}-\d{2}-\d{2})$');
  if stamp is not null then
    return stamp::date;
  end if;
  return null;
end;
$$;

create or replace function lifeos_private.week_overlaps(p_key text, p_from date, p_to date)
returns boolean
language plpgsql
immutable
as $$
declare
  stamp text;
  week_start date;
  week_end date;
  iso_year int;
  iso_week int;
begin
  stamp := substring(p_key from '(\d{4}-\d{2}-\d{2})$');
  if stamp is not null then
    week_start := stamp::date;
    week_end := week_start + 6;
    return week_start <= p_to and week_end >= p_from;
  end if;

  stamp := substring(p_key from '(\d{4}-W\d{2})$');
  if stamp is not null then
    iso_year := substring(stamp from 1 for 4)::int;
    iso_week := substring(stamp from 7 for 2)::int;
    week_start := to_date(iso_year::text || '-01-04', 'YYYY-MM-DD');
    week_start := week_start - ((extract(isodow from week_start)::int) - 1);
    week_start := week_start + ((iso_week - 1) * 7);
    week_end := week_start + 6;
    return week_start <= p_to and week_end >= p_from;
  end if;

  return true;
end;
$$;

create or replace function lifeos_private.set_agent_token(p_token text, p_label text default 'agent')
returns void
language plpgsql
security definer
set search_path = lifeos_private, public
as $$
begin
  if p_token is null or length(p_token) < 24 then
    raise exception 'token must be at least 24 characters';
  end if;
  insert into lifeos_private.agent_tokens (token_hash, label)
  values (encode(digest(p_token, 'sha256'), 'hex'), coalesce(p_label, 'agent'))
  on conflict (token_hash) do update
    set label = excluded.label,
        revoked_at = null;
end;
$$;

revoke all on function lifeos_private.set_agent_token(text, text) from public, anon, authenticated;

create or replace function public.lifeos_export_records(p_token text, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = public, lifeos_private
as $$
declare
  token_ok boolean;
  payload jsonb;
begin
  if p_token is null or p_from is null or p_to is null then
    raise exception 'unauthorized' using errcode = '28000';
  end if;
  if p_to < p_from then
    raise exception 'invalid date range';
  end if;
  if p_to - p_from > 400 then
    raise exception 'date range too large';
  end if;

  select exists (
    select 1
    from lifeos_private.agent_tokens
    where token_hash = encode(digest(p_token, 'sha256'), 'hex')
      and revoked_at is null
  ) into token_ok;

  if not token_ok then
    raise exception 'unauthorized' using errcode = '28000';
  end if;

  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'generatedAt', now(),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'key', src.key,
      'value', lifeos_private.parse_value(to_jsonb(src.value)),
      'updatedAt', src.updated_at
    ) order by src.key), '[]'::jsonb)
  )
  into payload
  from public.app_data src
  where not lifeos_private.is_secret_key(src.key)
    and src.key not like 'life-os-week-review-dismiss-%'
    and (
      lifeos_private.key_date(src.key) is null
      or lifeos_private.key_date(src.key) between p_from and p_to
      or (
        (src.key like 'life-os-week-review-%' or src.key like 'life-os-reflect-weekly-%')
        and lifeos_private.week_overlaps(src.key, p_from, p_to)
      )
    );

  return payload;
end;
$$;

revoke all on function public.lifeos_export_records(text, date, date) from public;
grant execute on function public.lifeos_export_records(text, date, date) to anon, authenticated;

comment on function public.lifeos_export_records(text, date, date) is
  'Read-only Life OS export for a date range. Requires the dedicated agent token. Never returns password or API keys.';
