create table public.alex_os_deleted_songs (
  owner_id uuid not null references auth.users (id) on delete cascade,
  song_id text not null check (song_id ~ '^[0-9a-f]{32}([0-9a-f]{32})?$'),
  deleted_at timestamptz not null default now(),
  primary key (owner_id, song_id)
);

alter table public.alex_os_deleted_songs enable row level security;

revoke all on table public.alex_os_deleted_songs from public, anon, authenticated;
grant select, insert on table public.alex_os_deleted_songs to authenticated;

create policy "Read own deleted songs" on public.alex_os_deleted_songs
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy "Delete own songs from the library" on public.alex_os_deleted_songs
  for insert to authenticated with check ((select auth.uid()) = owner_id);
