-- The areas a feature is meant to touch, set on the feature itself so it can
-- say "Frontend + MCP" before it has any tickets. Ids of project_tags rows of
-- kind 'area'. There is no foreign key on array elements: readers ignore ids
-- that no longer name an area (deleted, or switched to a label).
alter table public.project_features
  add column area_ids uuid[] not null default '{}';
