-- Server-side synced co-op streak pets per conversation

create table if not exists public.conversation_streak_pets (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  pet_type text not null default 'ember_sprite',
  pet_name text not null default 'Ember Sprite',
  color_variant text not null default 'classic',
  accessory text not null default 'none',
  backdrop text not null default 'hearth',
  hunger smallint not null default 82 check (hunger between 0 and 100),
  cleanliness smallint not null default 86 check (cleanliness between 0 and 100),
  energy smallint not null default 88 check (energy between 0 and 100),
  care_xp integer not null default 0 check (care_xp >= 0),
  is_sleeping boolean not null default false,
  is_paused boolean not null default false,
  is_removed boolean not null default false,
  notify_care boolean not null default true,
  last_action text not null default 'idle',
  last_action_by uuid references public.profiles(id) on delete set null,
  last_action_by_name text not null default '',
  last_action_at timestamptz not null default now(),
  stats_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.conversation_streak_pets enable row level security;

drop policy if exists "Members can view conversation streak pets" on public.conversation_streak_pets;
create policy "Members can view conversation streak pets"
  on public.conversation_streak_pets for select to authenticated
  using (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_streak_pets.conversation_id
        and cm.user_id = auth.uid()
    )
  );

drop policy if exists "Members can insert conversation streak pets" on public.conversation_streak_pets;
create policy "Members can insert conversation streak pets"
  on public.conversation_streak_pets for insert to authenticated
  with check (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_streak_pets.conversation_id
        and cm.user_id = auth.uid()
    )
  );

drop policy if exists "Members can update conversation streak pets" on public.conversation_streak_pets;
create policy "Members can update conversation streak pets"
  on public.conversation_streak_pets for update to authenticated
  using (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_streak_pets.conversation_id
        and cm.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_streak_pets.conversation_id
        and cm.user_id = auth.uid()
    )
  );

do $$
begin
  alter publication supabase_realtime add table public.conversation_streak_pets;
exception when duplicate_object then null;
end $$;
