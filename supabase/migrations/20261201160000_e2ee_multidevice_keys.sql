alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check check (char_length(body) <= 24000);

alter table public.user_e2ee_keys
  add column if not exists public_jwks jsonb not null default '[]'::jsonb;

update public.user_e2ee_keys
set public_jwks = jsonb_build_array(public_jwk)
where (public_jwks is null or jsonb_typeof(public_jwks) <> 'array' or jsonb_array_length(public_jwks) = 0)
  and public_jwk is not null;

create or replace function public.register_e2ee_public_keys(
  p_active_jwk jsonb,
  p_extra_jwks jsonb default '[]'::jsonb,
  p_key_version smallint default 2
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_existing_jwk jsonb;
  v_existing_jwks jsonb;
  v_existing_ver smallint;
  v_candidates jsonb;
  v_merged jsonb := '[]'::jsonb;
  v_seen text[] := array[]::text[];
  v_item jsonb;
  v_x text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  if p_active_jwk is null or coalesce(p_active_jwk->>'x', '') = '' then
    raise exception 'Invalid public JWK';
  end if;

  select public_jwk, public_jwks, key_version
    into v_existing_jwk, v_existing_jwks, v_existing_ver
    from public.user_e2ee_keys
   where user_id = v_uid;

  v_candidates := jsonb_build_array(p_active_jwk)
    || coalesce(case when jsonb_typeof(v_existing_jwks) = 'array' then v_existing_jwks else '[]'::jsonb end, '[]'::jsonb)
    || coalesce(case when v_existing_jwk is not null then jsonb_build_array(v_existing_jwk) else '[]'::jsonb end, '[]'::jsonb)
    || coalesce(case when jsonb_typeof(p_extra_jwks) = 'array' then p_extra_jwks else '[]'::jsonb end, '[]'::jsonb);

  for v_item in select value from jsonb_array_elements(v_candidates)
  loop
    v_x := coalesce(v_item->>'x', '');
    if v_x <> '' and coalesce(v_item->>'y', '') <> '' and not (v_x = any(v_seen)) then
      v_seen := array_append(v_seen, v_x);
      v_merged := v_merged || jsonb_build_array(v_item);
      exit when jsonb_array_length(v_merged) >= 12;
    end if;
  end loop;

  insert into public.user_e2ee_keys (user_id, public_jwk, public_jwks, key_version, updated_at)
  values (
    v_uid,
    p_active_jwk,
    v_merged,
    greatest(coalesce(v_existing_ver, 1), coalesce(p_key_version, 2)),
    now()
  )
  on conflict (user_id) do update
    set public_jwk = excluded.public_jwk,
        public_jwks = excluded.public_jwks,
        key_version = greatest(public.user_e2ee_keys.key_version, excluded.key_version),
        updated_at = now();
end;
$$;

revoke all on function public.register_e2ee_public_keys(jsonb, jsonb, smallint) from public, anon;
grant execute on function public.register_e2ee_public_keys(jsonb, jsonb, smallint) to authenticated;

alter table public.user_e2ee_keys replica identity full;
do $$ begin
  begin alter publication supabase_realtime add table public.user_e2ee_keys;
  exception when duplicate_object then null; when undefined_object then null; end;
end $$;
