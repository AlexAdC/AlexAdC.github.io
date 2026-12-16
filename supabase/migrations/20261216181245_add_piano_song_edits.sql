create table public.alex_os_song_file_edits (
  owner_id uuid not null,
  song_id text not null,
  kind text not null,
  score_id text not null check (score_id ~ '^[0-9a-f]{64}$'),
  field text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, song_id, kind, score_id, field),
  foreign key (owner_id, song_id, kind)
    references public.alex_os_song_files (owner_id, song_id, kind) on delete cascade,
  check (
    (kind = 'chords' and field ~ '^line:[1-9][0-9]{0,4}$' and char_length(value) <= 4096)
    or (kind = 'piano' and field ~ '^(bar:[1-9][0-9]{0,6}|(rh|lh|beat|chord):[1-9][0-9]{0,6}:[0-9]{1,6})$'
      and char_length(value) <= 128)
  )
);

alter table public.alex_os_song_file_edits enable row level security;

revoke all on table public.alex_os_song_file_edits from public, anon, authenticated;
grant select, insert, update on table public.alex_os_song_file_edits to authenticated;

create policy "Manage edits to own song files" on public.alex_os_song_file_edits
  for all to authenticated
  using (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.alex_os_song_files as score
      where score.owner_id = alex_os_song_file_edits.owner_id
        and score.song_id = alex_os_song_file_edits.song_id
        and score.kind = alex_os_song_file_edits.kind
        and score.score_id = alex_os_song_file_edits.score_id
    )
  );
