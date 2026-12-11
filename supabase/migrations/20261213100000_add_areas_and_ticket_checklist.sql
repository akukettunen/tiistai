-- An area is a tag that says which part of the product a ticket touches
-- (Frontend, MCP, Docs). Everything else about tags is unchanged, so a ticket
-- can carry several and names stay unique per project across both kinds.
alter table public.project_tags
  add column kind text not null default 'label' check (kind in ('label', 'area'));

-- Optional todos under a ticket, shaped like milestones.checklist:
-- [{ "text": "...", "done": false }]. They do not affect status or progress.
alter table public.tickets
  add column checklist jsonb not null default '[]'::jsonb
    check (jsonb_typeof(checklist) = 'array');
