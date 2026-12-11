-- The ticket counter is owned by the numbering trigger (tickets_before_insert,
-- security definer). The app may not set it: resetting it would make every
-- later ticket insert in the project fail on unique (project_id, number), and
-- would reuse numbers. Replace the table-level insert/update grants on
-- projects with column-level ones that leave next_ticket_number out.

revoke insert, update on public.projects from authenticated;

grant insert (
  id, owner_id, name, key, color, description, repo_url, phase,
  release_checklist, position, archived_at
) on public.projects to authenticated;

grant update (
  name, color, description, repo_url, phase, release_checklist, position, archived_at
) on public.projects to authenticated;
