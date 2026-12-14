-- Live questions from the app to the Claude runner on the developer's Mac.
-- The app asks (insert) and reads the answer; only the runner (secret key)
-- answers and cleans up. First kind: list the folders under a path, for the
-- project folder picker.

create table public.runner_queries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind = 'list_dir'),
  path text not null default '' check (length(path) <= 1024),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);

create index runner_queries_pending_idx on public.runner_queries (owner_id, created_at)
  where answered_at is null;

alter table public.runner_queries enable row level security;

create policy "Owners can read their runner queries" on public.runner_queries for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "Owners can ask the runner" on public.runner_queries for insert to authenticated
  with check (owner_id = (select auth.uid()));

-- New tables in public get every privilege for anon and authenticated by default.
revoke all on public.runner_queries from anon, authenticated;
grant select on public.runner_queries to authenticated;
grant insert (kind, path) on public.runner_queries to authenticated;
