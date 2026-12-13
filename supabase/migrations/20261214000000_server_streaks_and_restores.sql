-- Server-side shared streak restores (3/month per conversation) & streak metadata RPCs

create table if not exists public.conversation_streak_restores (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  restored_by uuid not null references public.profiles(id) on delete cascade,
  month_key text not null check (month_key ~ '^\d{4}-\d{2}$'),
  gap_days text[] not null check (cardinality(gap_days) between 1 and 3),
  created_at timestamptz not null default now()
);

create index if not exists idx_conv_streak_restores_conv_month
  on public.conversation_streak_restores(conversation_id, month_key);

alter table public.conversation_streak_restores enable row level security;

drop policy if exists "Members can view conversation streak restores" on public.conversation_streak_restores;
create policy "Members can view conversation streak restores"
  on public.conversation_streak_restores for select to authenticated
  using (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_streak_restores.conversation_id
        and cm.user_id = auth.uid()
    )
  );

do $$
begin
  alter publication supabase_realtime add table public.conversation_streak_restores;
exception when duplicate_object then null;
end $$;

create or replace function public.get_conversation_streak_days(
  conv_ids uuid[],
  tz_offset_minutes integer default 0
)
returns table(conversation_id uuid, day_key text, mask smallint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with allowed as (
    select cm.conversation_id
    from public.conversation_members cm
    where cm.user_id = auth.uid()
      and cm.conversation_id = any(coalesce(conv_ids, '{}'))
  ),
  clamped as (
    select greatest(-840, least(840, coalesce(tz_offset_minutes, 0))) as mins
  ),
  msg_days as (
    select
      m.conversation_id,
      to_char((m.created_at + make_interval(mins => c.mins))::date, 'YYYY-MM-DD') as day_key,
      bit_or(case when m.sender_id = auth.uid() then 1 else 2 end)::smallint as mask
    from public.messages m
    join allowed a on a.conversation_id = m.conversation_id
    cross join clamped c
    where m.deleted_at is null
      and m.created_at >= now() - interval '366 days'
    group by m.conversation_id, (m.created_at + make_interval(mins => c.mins))::date
  ),
  restore_days as (
    select
      csr.conversation_id,
      gd as day_key,
      4::smallint as mask
    from public.conversation_streak_restores csr
    join allowed a on a.conversation_id = csr.conversation_id
    cross join lateral unnest(csr.gap_days) as gd
    where csr.created_at >= now() - interval '366 days'
  ),
  combined as (
    select conversation_id, day_key, mask from msg_days
    union all
    select conversation_id, day_key, mask from restore_days
  )
  select
    conversation_id,
    day_key,
    bit_or(mask)::smallint as mask
  from combined
  group by conversation_id, day_key;
$$;

grant execute on function public.get_conversation_streak_days(uuid[], integer) to authenticated;

create or replace function public.get_conversation_streak_meta(
  conv_ids uuid[],
  month_key_in text
)
returns table(conversation_id uuid, restores_used integer, total_messages bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with allowed as (
    select cm.conversation_id
    from public.conversation_members cm
    where cm.user_id = auth.uid()
      and cm.conversation_id = any(coalesce(conv_ids, '{}'))
  )
  select
    a.conversation_id,
    coalesce((
      select count(*)::integer
      from public.conversation_streak_restores csr
      where csr.conversation_id = a.conversation_id
        and csr.month_key = month_key_in
    ), 0) as restores_used,
    coalesce((
      select count(*)::bigint
      from public.messages m
      where m.conversation_id = a.conversation_id
        and m.deleted_at is null
    ), 0) as total_messages
  from allowed a;
$$;

grant execute on function public.get_conversation_streak_meta(uuid[], text) to authenticated;

create or replace function public.restore_conversation_streak(
  conv_id uuid,
  gap_days_in text[],
  month_key_in text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_used integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = conv_id
      and cm.user_id = auth.uid()
  ) then
    raise exception 'Not a member of this conversation';
  end if;

  if month_key_in is null or month_key_in !~ '^\d{4}-\d{2}$' then
    raise exception 'Invalid month key';
  end if;

  if coalesce(array_length(gap_days_in, 1), 0) not between 1 and 3 then
    raise exception 'Gap days must contain 1 to 3 days';
  end if;

  perform 1 from public.conversations where id = conv_id for update;

  select count(*)::integer into v_used
  from public.conversation_streak_restores
  where conversation_id = conv_id
    and month_key = month_key_in;

  if v_used >= 3 then
    raise exception 'All 3 monthly streak restores have been used for this chat.';
  end if;

  insert into public.conversation_streak_restores (conversation_id, restored_by, month_key, gap_days)
  values (conv_id, auth.uid(), month_key_in, gap_days_in);

  return jsonb_build_object(
    'ok', true,
    'restores_used', v_used + 1,
    'restores_left', greatest(0, 3 - (v_used + 1))
  );
end;
$$;

grant execute on function public.restore_conversation_streak(uuid, text[], text) to authenticated;
