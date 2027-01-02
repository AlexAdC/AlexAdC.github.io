create table public.alex_os_music_albums (
  owner_id uuid not null references auth.users (id) on delete cascade,
  album_id text not null check (album_id ~ '^[0-9]{1,10}-[0-9]{1,10}$'),
  payload jsonb check (payload is null or coalesce(
    jsonb_typeof(payload) = 'object'
    and payload ->> 'id' = album_id
    and jsonb_typeof(payload -> 'title') = 'string'
    and jsonb_typeof(payload -> 'addedAt') = 'number'
    and octet_length(payload::text) <= 8192, false
  )),
  edited_at bigint not null check (edited_at between 1 and 9007199254740991),
  field_edits jsonb not null default '{}'::jsonb check (
    jsonb_typeof(field_edits) = 'object'
    and field_edits - array['listened', 'liked', 'coverId'] = '{}'::jsonb
  ),
  primary key (owner_id, album_id)
);

alter table public.alex_os_music_albums enable row level security;

revoke all on table public.alex_os_music_albums from public, anon, authenticated;
grant select, insert, update on table public.alex_os_music_albums to authenticated;

create policy "Read own albums" on public.alex_os_music_albums
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy "Create own albums" on public.alex_os_music_albums
  for insert to authenticated with check ((select auth.uid()) = owner_id);

create policy "Update own albums" on public.alex_os_music_albums
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

-- Full changes handle adds, removals and undo. A null payload keeps a removal
-- in sync. Field changes can arrive out of order without undoing other fields.
create function public.alex_os_music_merge_album()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  field_name text;
  previous_revision bigint;
  incoming_revision bigint;
  revisions jsonb := '{}'::jsonb;
  merged jsonb := old.payload;
  applied boolean := false;
begin
  if new.payload is null or new.field_edits = '{}'::jsonb then
    if new.edited_at <= old.edited_at then
      return null;
    end if;
    return new;
  end if;

  if old.payload is null then
    return null;
  end if;

  foreach field_name in array array['listened', 'liked', 'coverId'] loop
    previous_revision := coalesce((old.field_edits ->> field_name)::bigint, old.edited_at);
    incoming_revision := (new.field_edits ->> field_name)::bigint;
    if incoming_revision > previous_revision
      and incoming_revision <= new.edited_at
      and new.payload ? field_name then
      merged := jsonb_set(merged, array[field_name], new.payload -> field_name);
      previous_revision := incoming_revision;
      applied := true;
    end if;
    revisions := revisions || jsonb_build_object(field_name, previous_revision);
  end loop;

  if not applied then
    return null;
  end if;
  new.payload := merged;
  new.edited_at := greatest(old.edited_at, new.edited_at);
  new.field_edits := revisions;
  return new;
end;
$$;

revoke all on function public.alex_os_music_merge_album() from public, anon, authenticated;

create trigger alex_os_music_merge_album
  before update on public.alex_os_music_albums
  for each row execute function public.alex_os_music_merge_album();
