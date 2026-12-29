create table public.alex_os_practice_songs (
  owner_id uuid not null references auth.users (id) on delete cascade,
  song_id text not null check (song_id ~ '^[0-9a-f]{32}([0-9a-f]{32})?$'),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  doc jsonb not null,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (owner_id, song_id),
  check (octet_length(doc::text) <= 2097152),
  check (
    (deleted and doc = '{}'::jsonb)
    or (
      not deleted and jsonb_typeof(doc) = 'object'
      and doc ? 'id' and doc->>'id' is not null and doc->>'id' = song_id
    )
  )
);

create table public.alex_os_practice_files (
  owner_id uuid not null references auth.users (id) on delete cascade,
  file_id text not null check (file_id ~ '^[0-9a-f]{64}$'),
  file_base64 text not null check (
    char_length(file_base64) between 4 and 27962028
    and char_length(file_base64) % 4 = 0
  ),
  primary key (owner_id, file_id)
);

alter table public.alex_os_practice_songs enable row level security;
alter table public.alex_os_practice_files enable row level security;

revoke all on table public.alex_os_practice_songs, public.alex_os_practice_files
  from public, anon, authenticated;
grant select, insert, update on table public.alex_os_practice_songs to authenticated;
grant select, insert on table public.alex_os_practice_files to authenticated;

create policy "Read own practice songs" on public.alex_os_practice_songs
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy "Create own practice songs" on public.alex_os_practice_songs
  for insert to authenticated with check ((select auth.uid()) = owner_id);

create policy "Update own practice songs" on public.alex_os_practice_songs
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "Read own practice files" on public.alex_os_practice_files
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy "Create own practice files" on public.alex_os_practice_files
  for insert to authenticated with check ((select auth.uid()) = owner_id);

-- Keep a stale browser from overwriting a newer edit or restoring a deleted song.
create function public.alex_os_practice_latest_song()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.updated_at <= old.updated_at or (old.deleted and not new.deleted) then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function public.alex_os_practice_latest_song() from public, anon, authenticated;

create trigger alex_os_practice_latest_song
  before update on public.alex_os_practice_songs
  for each row execute function public.alex_os_practice_latest_song();
