-- A free-form planning page per project (the Muistio tab).
alter table public.projects
  add column notes jsonb not null default '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb;
