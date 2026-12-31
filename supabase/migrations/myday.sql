create table public.myday_todos (
  id text primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 300),
  done boolean not null default false,
  made bigint not null
);
create index myday_todos_owner_idx on public.myday_todos (owner_id);
alter table public.myday_todos enable row level security;
revoke all on public.myday_todos from anon;
grant select, insert, update, delete on public.myday_todos to authenticated;
create policy myday_todos_own on public.myday_todos for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- Google permission: no policies, so only the server function can reach it.
create table public.myday_google_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token text not null
);
alter table public.myday_google_tokens enable row level security;
revoke all on public.myday_google_tokens from anon, authenticated;

-- Files attached to calendar events: a private bucket only the owner can reach.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('myday-files', 'myday-files', false, 10485760, array['application/pdf','image/jpeg','image/png','image/heic','image/heif','image/webp','image/gif','text/plain']);
create policy "myday files owner" on storage.objects for all to authenticated
  using (bucket_id = 'myday-files' and (select auth.uid()) = 'b0198155-5a73-4c49-9d24-f977c062a3bd'::uuid and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'myday-files' and (select auth.uid()) = 'b0198155-5a73-4c49-9d24-f977c062a3bd'::uuid and (storage.foldername(name))[1] = (select auth.uid())::text);
