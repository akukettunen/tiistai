# Claude ticket runner: hand a ticket to Claude, review a working branch

Date: 2026-12-14. Status: awaiting approval.

## Intent

Tickets in Projektit are written for one developer. Most of them could be
built by Claude without the developer sitting in a terminal. The goal is to
hand off whole tickets from inside Tiistai and only come back to review a
feature that already works: a brief, problems, screenshots, test results and
a one-click link to the running branch. Feedback goes in the ticket. "Done"
merges into main and deploys.

Everything Claude can prepare, it prepares. When the developer approves a
ticket (and its migration, if it has one), there is nothing left to do but
press Done.

## Decided by the user

- The runner runs on the developer's Mac. When the Mac sleeps, tickets wait.
- Each project gets a local folder on the Mac; the runner works there.
- The developer picks a model in the ticket, then marks it ready.
- Every ticket is built on its own new branch.
- The preview is one click and needs no login.
- Done = merge into main and deploy (deploy is Amplify building from main,
  see `amplify.yml`).
- Database changes: Claude writes the migration but never applies it. The
  ticket stops and asks. When the developer approves, the migration is
  applied and the ticket finishes. Approving the migration should leave the
  ticket all but done.
- A cost cap per ticket.
- The ticket shows token usage and cost after it is built.
- More than 2 tickets may run at once.
- Claude runs on the developer's own Claude subscription, never an API key.
  Most tickets are expected to be cheap.
- Projects are a mixed stack, not all Next.js and Supabase.
- One-click sign-in on the preview is nice to have, not a must: build it
  where the project's stack allows it safely, otherwise the preview opens
  and the developer signs in as usual.

## Goals

- Mark a ticket "Valmis Claudelle" with a model; it starts on its own within
  seconds while the runner is up.
- Live state on the ticket while it runs; a cancel button.
- A report on the ticket when it stops: brief, possible problems, screenshots,
  check results (tests, lint, typecheck, build), how to test it, and an
  "Avaa esikatselu" link.
- A conversation on the ticket: the developer replies, the same Claude
  session resumes with full context.
- Claude can stop and ask a question instead of guessing.
- Migration approval in the ticket with one button.
- Done: merge into main, push (deploys), clean up.
- Token and cost pills on the ticket, summed over all runs.

## Non-goals

- Running in the cloud, previews reachable from the phone.
- Tracking Amplify deploy status after the push.
- Pull requests or code review on GitHub. Merging is local.
- Picking tickets automatically. Only tickets the developer marks are run.
- Multi-user anything.

## Anti-goals (fails even if it technically works)

- Claude touching main, pushing, or applying a migration by itself.
- Anything that can change production data without the developer's click.
- The developer having to open a terminal or log in to review a ticket.
- The runner disturbing the developer's own checkout of a project
  (uncommitted work, current branch).
- A run that dies leaving the ticket stuck as "running" forever.

## Constraints

- Local dev and every preview use the production Supabase project
  (`.env.local`). This is why migrations are gated, and why previews are
  not a sandbox: a preview that writes data writes real data.
- A migration is applied to production before its code is merged and
  deployed, so main's current code runs against the new schema for a while.
  Migrations must be backward compatible with main (additive). Claude must
  flag anything destructive (drop, rename, type change, not-null on an
  existing column) as a problem in the report, and the approve step must
  show that warning.
- Projects are not all Tiistai. Commands, migrations and dev servers differ
  per project, so they live in project settings, not in code.
- Next.js 16.3 with breaking changes (`AGENTS.md`). Existing DB conventions
  (owner_id, composite FKs, owner-only RLS, revoke from anon, FK indexes,
  timestamps) apply to new tables. UI in Finnish.
- `ticket-panel.tsx` already shows status and branch; build onto it rather
  than adding a second ticket view.

## Approaches

Considered, for where the work runs:

1. **On the Mac (picked by the user).** Runner process, git worktrees,
   the `claude` CLI headless, previews on localhost ports. Ready in days,
   login is free (cookies ignore the port), uses the existing `.env.local`.
   Stops when the laptop sleeps; previews only reachable from the Mac.
2. **In the cloud.** Always on and reachable from the phone, but needs a VM,
   secrets, Vercel or similar previews, and a fix for logging in on every
   preview domain. Rejected for now. The runner keeps "claim a ticket" and
   "give me a preview URL" each behind one function so this stays a
   redeploy, not a rewrite.

Considered, for database changes:

- **A. Stop and ask (picked by the user).** Described above.
- **B. Local Supabase per preview.** Isolated, but previews show seed data
  and a seeded user, not the developer's own. Rejected.

## The design

### What the developer sees on a ticket

A "Claude" section in `ticket-panel.tsx`:

```
Claude ─────────────────────────────────────────────
Malli: [Opus 5.5 ▾]   Kattoraja: [$10]   [Valmis Claudelle]

(running)   ● Työskentelee… 6 min        [Peru]
            128k tokenia · $1.84

(review)    Yhteenveto … | Mahdolliset ongelmat … | Testattavaksi …
            [kuvakaappaus] [kuvakaappaus]
            ✓ testit  ✓ lint  ✓ tyypit  ✓ build
            [Avaa esikatselu ↗]  localhost:3104
            412k tokenia · $4.20 · 2 ajoa
            ┌ Vastaa Claudelle…                      ┐ [Lähetä]
            [Valmis → main]   [Hylkää]

(needs migration)
            Claude kirjoitti migraation: add_ticket_runs.sql [näytä SQL]
            ⚠ (only if destructive) Pudottaa sarakkeen tickets.foo
            [Hyväksy ja aja migraatio]   or reply with changes
```

Below the section, the thread: each report and each developer reply, in
order, so the whole history of the ticket with Claude is readable.

### Claude state on a ticket

A separate `claude_state` next to the existing `status`, mapped onto
`status` so boards, plans and Etusivu keep working:

| claude_state | Meaning | ticket status |
|---|---|---|
| `queued` | Marked ready, waiting for a slot | `in_progress` |
| `running` | Claude is working | `in_progress` |
| `needs_input` | A question, migration approval, or a failed merge | `in_review` |
| `review` | Report ready, preview available | `in_review` |
| `merging` | Done pressed: rebasing, checking, pushing | `in_review` |
| `merged` | On main and pushed | `done` |
| `failed` | Crashed, hit the cost cap, or timed out | `in_review` |
| `cancelled` | Developer cancelled or rejected | unchanged |

`needs_input` carries a kind: `question`, `migration`, `merge_conflict`,
`checks_failed`.

Transitions:

- Ready pressed → `queued`. Runner claims atomically (one update that only
  succeeds from `queued`) → `running`.
- Claude finishes → `review`, or `needs_input` if it asked, or if the branch
  has a migration that is not applied yet.
- Developer replies (from `review`, `needs_input` or `failed`) → `queued`,
  resumes the same Claude session.
- Migration approved → runner applies it → `queued` with a short follow-up
  run: start the preview, take screenshots, finish the report → `review`.
- Done pressed (from `review`) → `merging` → `merged`, or back to
  `needs_input` (`merge_conflict` / `checks_failed`) with what went wrong.
  On a conflict, the developer's reply ("fix it") resumes Claude to rebase.
- Cancel → the runner stops the session → `cancelled`. Reject → `cancelled`,
  and the worktree, branch and preview are removed.
- Heartbeat: a `running` or `merging` ticket whose heartbeat is older than
  a few minutes is marked `failed` with "runner stopped" when the runner
  starts or sweeps.

### Project settings

Every project that Claude can work on has these settings. Only the local
folder is required; every other capability switches off when its setting is
empty, so a project on any stack works with at least: branch, build, checks,
report, merge.

- local folder (absolute path to the repo on the Mac)
- base branch (default `main`)
- install command (e.g. `npm ci`)
- check commands, in order (e.g. `npm test`, `npm run lint`,
  `npx tsc --noEmit`, `npm run build`)
- preview command with a `{port}` placeholder, and the path to open
  (empty = no preview and no screenshots)
- migrations folder (empty = no migration gate)
- how to apply one migration file: a command with a `{file}` placeholder
  (e.g. `psql "$DATABASE_URL" -f {file}`), so approval applies only that
  ticket's file
- preview sign-in: off, or "Supabase" (below)
- secrets file to give the preview (e.g. `.env.local`), and which variables
  in it Claude's own environment must not get
- default model, default cost cap

Tiistai's own settings are filled in as part of this work. A project without
a local folder cannot be marked ready.

### The runner

A Node process started at login by a launchd agent, logging to a file. Its
code lives in this repo (`scripts/claude-runner/`) but it runs from its own
worktree of main (`~/.tiistai-runner/self`), updated after each merge into
Tiistai, so the developer's edits in their checkout never change the runner
while it works. It reads Tiistai's `.env.local` for the Supabase secret key
and talks to the database directly.

- **Picking up work:** watches for `queued` tickets and claims up to the run
  limit.
- **Claude runs on the subscription:** the runner drives the `claude` CLI in
  headless mode (`claude -p` with streamed JSON output, `--model`,
  `--resume <session id>`), which uses the developer's Claude login. No API
  key is configured anywhere.
- **Run limit:** 6 at once by default, a setting. On a subscription the
  real limit is the usage allowance.
- **Usage limit reached:** when the CLI reports the subscription limit, the
  runner pauses the queue until the reset time instead of failing tickets.
  Running tickets go back to `queued` and resume; the tickets show
  "Odottaa käyttörajaa, jatkuu klo HH:MM".
- **Worktree:** `~/.tiistai-runner/worktrees/<project key>/<ticket key>`
  on branch `claude/<TICKET-KEY>-<slug>` cut from the latest
  `origin/<base>`. The branch name goes to the ticket's `branch` field. The
  runner never checks out anything in the developer's folder; it only adds
  worktrees from it.
- **Secrets:** Claude's own process and worktree do not get the production
  secrets listed in project settings (for Tiistai: `SUPABASE_SECRET_KEY`,
  `MCP_TOKEN`, `MAIL_ENCRYPTION_KEY`), so nothing Claude runs can write
  production data. Public variables (e.g. `NEXT_PUBLIC_*`) are fine. Only
  the runner's own preview and screenshot processes get the full secrets
  file. Claude sees the running app through the screenshot tool.
- **Prompt:** ticket title, description (converted to Markdown), checklist,
  feature and project context, ticket images (downloaded into the
  worktree), the project's check commands, and the rules below. Claude ends
  with a structured report: brief, problems, how to test, screenshots
  taken, whether it has a question.
- **Rules for Claude,** enforced by the CLI's permission settings and a
  hook, not just the prompt: no `git push`, no touching the base branch, no
  running the migration apply command, no reads or writes outside the
  worktree. Commit work on the ticket branch. Run all checks before
  reporting. Write migrations as new files in the migrations folder,
  backward compatible with main.
- **Screenshots** (when the project has a preview): the runner starts the
  preview and gives Claude a screenshot command that drives a headless
  browser. With preview sign-in on, the browser is signed in as the
  developer; otherwise it sees what a signed-out visitor sees. Images go to
  the `ticket-images` bucket and onto the report.
- **Checks:** the runner runs the check commands itself after Claude
  finishes and shows pass/fail per command on the report, so the result
  does not depend on Claude's word.
- **Migration gate:** if the branch adds files under the migrations folder
  that are not on the base branch, the ticket goes to `needs_input`
  (`migration`) with the SQL. Approve → the runner applies that file only →
  follow-up run (preview, screenshots, final report) → `review`. Only one
  migration approval runs at a time per project.
- **Previews:** one per ticket in `review`, on a free port from a fixed
  range; the link is `http://localhost:<port><path>`. At most 4 running; the
  oldest stops first. "Avaa esikatselu" on a stopped preview asks the runner
  to start it again and opens the link when it is up.
- **Preview sign-in ("Supabase" mode, Next.js + Supabase projects like
  Tiistai):** the link goes to a route in the project that exists only in
  development builds and only on localhost. It takes a one-time token the
  runner made with the project's Supabase secret key, sets the developer's
  session and redirects to the page. The token is short-lived and single
  use. The route must refuse to run in a production build. For any other
  stack the setting stays off and the developer signs in as usual.
- **Done:** fetch, rebase the ticket branch on `origin/<base>`, rerun the
  checks, push it as a fast-forward to `origin/<base>` (this is what
  deploys), stop the preview, remove the worktree and the local branch, set
  `merged` and `completed_at`. Any failure stops before the push.
- **Reject after a migration was applied:** "Hylkää" warns that the schema
  change stays in the database and offers to ask Claude for a revert
  migration instead.
- **Usage:** after each run, input, output and cached tokens and the
  CLI's estimated cost go onto the run record. The ticket shows totals over
  all runs as pills ("412k tokenia · ≈ $4.20"). On a subscription the dollar
  figure is an estimate of what the usage would cost on the API, not money
  spent.
- **Cost cap:** the runner watches the estimated cost while a run streams
  and stops the run when the ticket's total passes the cap. On a
  subscription the cap protects the usage allowance, not money.

### Data

New:

- `ticket_runs`: one row per Claude run (ticket, model, session id, state,
  started/ended, heartbeat, tokens in/out/cached, estimated cost, error).
- `ticket_messages`: the thread (author `developer` or `claude`, body,
  report as structured fields: brief, problems, how to test, screenshots,
  check results, migration SQL, question).
- On `tickets`: `claude_state`, `claude_input_kind`, `claude_model`,
  `claude_cost_cap`, `preview_port`, `preview_requested_at`.
- On `projects`: the settings above.

### MCP

Expose the state and the thread through the existing MCP tools
(`get_ticket`, `search_tickets`), and add a way to mark a ticket ready, so
a Claude chat can hand off tickets too.

## Calls I made (the developer can overrule)

- Claude runs through the `claude` CLI in headless mode rather than the
  Agent SDK, because the CLI is certain to use the subscription login.
- Claude's environment gets no production secrets; only the runner's
  preview and screenshot processes do.
- Approving a migration applies only that ticket's file, one approval at a
  time per project.
- The runner runs from its own worktree of main, not the developer's
  checkout.
- Run limit 6 by default, preview limit 4. Both are settings.
- Default cost cap $10 (estimated) per ticket, counted over all its runs.
  Hitting it marks the ticket `failed` with the partial work kept on the
  branch. Raising the cap and replying continues it.
- Usage limit reached = pause and resume, not failure.
- Branch names `claude/<TICKET-KEY>-<slug>`.
- The runner runs checks itself; the report shows its results, not
  Claude's.
- "Hylkää" deletes the branch and worktree.
- A run that hasn't heartbeat for 5 minutes is failed.

## Left to the builder

- Polling vs realtime for picking up tickets.
- How the headless browser is driven and signed in.
- Port range, log location, launchd setup.
- Whether installs reuse a shared cache or hard-link `node_modules`.
- Exact prompt wording.
