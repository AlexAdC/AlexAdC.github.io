create table public.alex_os_gym_documents (
  owner_id uuid not null references auth.users (id) on delete cascade,
  document_id text not null check (document_id ~ '^(program|active|s-[0-9]{1,16})$'),
  payload jsonb check (payload is null or jsonb_typeof(payload) = 'object'),
  edited_at bigint not null check (edited_at between 1 and 9007199254740991),
  primary key (owner_id, document_id)
);

alter table public.alex_os_gym_documents enable row level security;

revoke all on table public.alex_os_gym_documents from public, anon, authenticated;
grant select, insert, update on table public.alex_os_gym_documents to authenticated;

create policy "Read own gym documents" on public.alex_os_gym_documents
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy "Create own gym documents" on public.alex_os_gym_documents
  for insert to authenticated with check ((select auth.uid()) = owner_id);

create policy "Update own gym documents" on public.alex_os_gym_documents
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

-- Null payloads preserve the timestamp of a deletion across offline retries.
create function public.alex_os_gym_latest_edit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.edited_at <= old.edited_at then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function public.alex_os_gym_latest_edit() from public, anon, authenticated;

create trigger alex_os_gym_latest_edit
  before update on public.alex_os_gym_documents
  for each row execute function public.alex_os_gym_latest_edit();
