# Claude review page — design

## Intent

Claude's questions and finished work are visible only inside each ticket, marked by a small badge on the project board. The user wants one page that collects everything waiting on them across projects, with enough context to answer without digging: the project, the original ticket and Claude's report.

## Goals

- **A "Claude" tab** in the top navigation, with a count of tickets waiting.
- **Sections, oldest waiting first:**
  - **Kysymykset:** `needs_input` of any kind: a question, a migration to approve, a merge conflict or failed checks.
  - **Tarkistettavana:** `review`.
  - **Epäonnistuneet:** `failed`, as a smaller section.
- **Each card shows:**
  - the project: color, logo or key, and name;
  - the ticket: key, title and a link to open it;
  - the time spent waiting;
  - the original description, collapsed to a few lines;
  - Claude's latest report, its controls and its cost pill.
- **The user acts on the page itself** (the user's choice): reply, approve a migration, preview, merge, reject. The controls are the same as in the ticket, not new ones.
- **Updates:** the page refreshes itself every 5 s while open. A ticket leaves its section as its state changes.

## Non-goals

- New actions or new runner behaviour.
- Notifications outside the app.

## Approaches

- **A. Act on the page (chosen):** reuses the ticket's Claude controls, unchanged.
- **B. Show only, then jump to the ticket:** simpler, but every answer costs a page change.

## Design

- **Split the controls:** the ticket's `ClaudeSection` is split into a `ClaudePanel({ ticket, project, requestClaude, onChanged })` and a thin wrapper that keeps reading the project page's context. The review page renders the same panel.
- **Waiting since:** the time of the ticket's latest message, which the runner posts whenever the state changes. Without a message, the ticket's `updated_at` is used.
- **Count in the navigation:** tickets in `needs_input` or `review`, read every 30 s.
- **Data:** read through RLS as the signed-in user:
  - tickets with `claude_state in (needs_input, review, failed)` and their project, and the latest message time for each;
  - the panel loads its own thread, as it does in the ticket.

## Left to the builder

The layout details, and the copy for the empty state ("Ei odottavia — Claude ei tarvitse sinulta mitään.").
