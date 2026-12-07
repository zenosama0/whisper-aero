-- Exact per-conversation, per-local-day streak aggregation (avoids 1,000-row PostgREST truncation)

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
  )
  select
    m.conversation_id,
    to_char((m.created_at + make_interval(mins => c.mins))::date, 'YYYY-MM-DD') as day_key,
    bit_or(case when m.sender_id = auth.uid() then 1 else 2 end)::smallint as mask
  from public.messages m
  join allowed a on a.conversation_id = m.conversation_id
  cross join clamped c
  where m.deleted_at is null
    and m.created_at >= now() - interval '366 days'
  group by m.conversation_id, (m.created_at + make_interval(mins => c.mins))::date;
$$;

grant execute on function public.get_conversation_streak_days(uuid[], integer) to authenticated;
