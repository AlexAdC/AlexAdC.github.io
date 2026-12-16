create table public.alex_os_song_files (
  owner_id uuid not null references auth.users (id) on delete cascade,
  song_id text not null check (song_id ~ '^[0-9a-f]{32}([0-9a-f]{32})?$'),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  kind text not null check (kind in ('piano', 'chords')),
  score_id text not null check (score_id ~ '^[0-9a-f]{64}$'),
  filename text not null check (char_length(filename) between 1 and 512),
  file_base64 text not null check (
    char_length(file_base64) > 0
    and char_length(file_base64) % 4 = 0
    and char_length(file_base64) <= case kind when 'chords' then 1398104 else 27962028 end
  ),
  saved_at timestamptz not null default now(),
  primary key (owner_id, song_id, kind)
);

create index alex_os_song_files_saved_idx
  on public.alex_os_song_files (owner_id, saved_at desc, song_id, kind);

alter table public.alex_os_song_files enable row level security;

revoke all on table public.alex_os_song_files from public, anon, authenticated;
grant select, insert, update on table public.alex_os_song_files to authenticated;

create policy "Read own song files" on public.alex_os_song_files
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy "Save own song files" on public.alex_os_song_files
  for insert to authenticated with check ((select auth.uid()) = owner_id);

create policy "Replace own song files" on public.alex_os_song_files
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

insert into public.alex_os_song_files (owner_id, song_id, title, kind, score_id, filename, file_base64, saved_at)
select owner_id, score_id,
  coalesce(nullif(left(btrim(replace(regexp_replace(filename, '[.](mid|midi|txt|tab)$', '', 'i'), '_', ' ')), 160), ''), 'Untitled song'),
  kind, score_id, filename, file_base64, saved_at
from public.alex_os_piano_scores
on conflict do nothing;
