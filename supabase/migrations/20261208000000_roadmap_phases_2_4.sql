-- Roadmap Phases 2-4: Group conversations, pinned messages, disappearing timers

alter table public.conversations
  add column if not exists is_group boolean not null default false,
  add column if not exists title text,
  add column if not exists created_by uuid references public.profiles(id) on delete set null,
  add column if not exists pinned_message_id uuid references public.messages(id) on delete set null,
  add column if not exists disappear_seconds integer not null default 0;

drop policy if exists "conversations_update_member" on public.conversations;
create policy "conversations_update_member" on public.conversations
for update using (
  exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = id and cm.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = id and cm.user_id = auth.uid()
  )
);

create or replace function public.create_group_conversation(group_title text, member_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_id uuid := auth.uid();
  clean_title text;
  clean_members uuid[];
  v_conv_id uuid;
  m_id uuid;
begin
  if actor_id is null then
    raise exception 'Sign in required';
  end if;

  clean_title := trim(coalesce(group_title, ''));
  if char_length(clean_title) < 1 or char_length(clean_title) > 48 then
    raise exception 'Group name must be 1 to 48 characters';
  end if;

  select array_agg(distinct p.id)
  into clean_members
  from public.profiles p
  where p.id = any(coalesce(member_ids, '{}'))
    and p.id <> actor_id
    and not exists (
      select 1 from public.blocked_users b
      where (b.blocker_id = actor_id and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = actor_id)
    );

  if clean_members is null or array_length(clean_members, 1) < 1 then
    raise exception 'Select at least one person for the group';
  end if;

  if array_length(clean_members, 1) > 30 then
    raise exception 'Group size limit is 30 members';
  end if;

  insert into public.conversations (is_group, title, created_by)
  values (true, clean_title, actor_id)
  returning id into v_conv_id;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_conv_id, actor_id)
  on conflict do nothing;

  foreach m_id in array clean_members loop
    insert into public.conversation_members (conversation_id, user_id)
    values (v_conv_id, m_id)
    on conflict do nothing;
  end loop;

  return v_conv_id;
end;
$$;

grant execute on function public.create_group_conversation(text, uuid[]) to authenticated;
