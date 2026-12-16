create table public.alex_os_piano_scores (
  owner_id uuid not null references auth.users (id) on delete cascade,
  score_id text not null check (score_id ~ '^[0-9a-f]{64}$'),
  filename text not null check (char_length(filename) between 1 and 512),
  kind text not null check (kind in ('piano', 'chords')),
  file_base64 text not null check (
    char_length(file_base64) > 0
    and char_length(file_base64) % 4 = 0
    and char_length(file_base64) <= case kind when 'chords' then 1398104 else 27962028 end
  ),
  saved_at timestamptz not null default now(),
  primary key (owner_id, score_id)
);

create index alex_os_piano_scores_saved_at_idx
  on public.alex_os_piano_scores (owner_id, saved_at desc, score_id);

alter table public.alex_os_piano_scores enable row level security;

revoke all on table public.alex_os_piano_scores from public, anon, authenticated;
grant select, insert on table public.alex_os_piano_scores to authenticated;

create policy "Read own piano scores" on public.alex_os_piano_scores
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy "Save own piano scores" on public.alex_os_piano_scores
  for insert to authenticated with check ((select auth.uid()) = owner_id);
