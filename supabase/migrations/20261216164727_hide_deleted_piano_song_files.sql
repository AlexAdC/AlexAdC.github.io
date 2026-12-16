alter policy "Read own song files" on public.alex_os_song_files using (
  (select auth.uid()) = owner_id
  and not exists (
    select 1 from public.alex_os_deleted_songs as deleted
    where deleted.owner_id = alex_os_song_files.owner_id
      and deleted.song_id = alex_os_song_files.song_id
  )
);
