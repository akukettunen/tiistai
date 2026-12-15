# Per-app previews and ticket dependencies

Approved in conversation 2026-12-15 ("Yes, push and build").

## 1. A preview per app

- A ticket in a multi-repo project can have several previews: one per changed
  repo that has a preview command. If no changed repo has one, the first repo
  with a preview command is started (as today).
- New column `tickets.preview_ports jsonb` (repo name → port), written only by
  the runner (guarded like `preview_port`). `preview_port` stays: the first
  port, so a single-repo project works as before. Clearing `preview_port`
  clears the map too (one place: the runner's db layer).
- The runner keys previews by `ticket/repo`; stopping a ticket stops all of its
  previews. The preview limit counts servers.
- The ticket shows one button per running preview ("Avaa web-app", "Avaa
  admin"), each opening that repo's preview path (the report's path for the
  repo Claude named, else the repo's own setting). With none running, one
  button "Avaa esikatselu" asks the runner to start them.

## 2. Ticket dependencies

- New table `ticket_dependencies (ticket_id, depends_on)`: the ticket waits for
  `depends_on`. Same owner only, no self-dependency, no cycles (checked by a
  trigger). The app writes it directly (owner RLS).
- A ticket picker in the ticket: "Riippuu tiketeistä" with chips and an add
  field (search by key or title, any project).
- A parent is ready when its status is Valmis and, if the runner followed its
  deploy, every followed deploy succeeded.
- The runner does not start a run while a parent is not ready. The ticket stays
  queued, and the runner writes why to `claude_error` ("Odottaa: SUP-2
  (julkaisu kesken)"), which the ticket shows while queued. It starts on its
  own once the parents are ready.
- Claude's prompt gets a "Builds on" section: each parent's key, title, and the
  summary of its last report.

Calls made: a parent done by hand (status Valmis without Claude) counts as
ready; replies on an already-built ticket are gated the same way (parents
are already done then, so no effect).
