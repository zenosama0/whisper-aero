-- End-to-End Encryption (E2EE) public keys and zero-knowledge encrypted private key backups.

create table if not exists public.user_e2ee_keys (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  public_jwk jsonb not null,
  key_version smallint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.user_e2ee_keys enable row level security;

drop policy if exists "Authenticated users view public E2EE keys" on public.user_e2ee_keys;
create policy "Authenticated users view public E2EE keys"
  on public.user_e2ee_keys for select
  to authenticated
  using (true);

drop policy if exists "Users insert own public E2EE key" on public.user_e2ee_keys;
create policy "Users insert own public E2EE key"
  on public.user_e2ee_keys for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users update own public E2EE key" on public.user_e2ee_keys;
create policy "Users update own public E2EE key"
  on public.user_e2ee_keys for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update on public.user_e2ee_keys to authenticated;

create table if not exists public.user_e2ee_backups (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  encrypted_private_key text not null,
  kdf_salt text not null,
  kdf_iv text not null,
  kdf_iterations integer not null default 310000,
  updated_at timestamptz not null default now()
);

alter table public.user_e2ee_backups enable row level security;

drop policy if exists "Users manage own encrypted E2EE backup" on public.user_e2ee_backups;
create policy "Users manage own encrypted E2EE backup"
  on public.user_e2ee_backups for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.user_e2ee_backups to authenticated;
