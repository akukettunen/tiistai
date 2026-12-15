# "Siirrä Claudelle" opens a Claude Code conversation (short design)

**Intent.** The developer works on a ticket with Claude in the Claude desktop app, steering it,
instead of the hands-off runner on the Mac. Approved 2026-12-15; the runner goes away.

**What the developer sees.**
- Ticket panel: "Siirrä Claudelle" opens `claude://code/new?folder=<project folder>&q=<prompt>`.
  The Claude app opens a new Code conversation in that folder with the prompt typed in; the
  developer presses Enter. The ticket moves to "Työn alla" (in_progress) unless it is already
  in_progress, in_review or done.
- No folder set: the button is disabled with a hint to set the folder in project settings.
- The prompt: ticket key and title, project name, the description as Markdown, the tickets it
  depends on (key, title, status), and: "When we're done, ask me whether to move <KEY> to done;
  if I say yes, set its status to done with the Tiistai tools (update_ticket)."
- Project settings: one text field, "Kansio Macilla" (absolute path). Multi-repo projects use
  the folder that holds the repos. Saved into `projects.runner.local_folder`, other keys kept.

**Removed.** `scripts/claude-runner/` and the `runner` npm script; the launchd job on the Mac
(unloaded); the ticket Claude section, badge, thread, review; the folder picker and runner
settings; the /claude page and its top-bar tab; the preview sign-in route; the MCP tool
`hand_to_claude` and the `claude` block in ticket descriptions; `src/lib/claude.ts` (only
`docToMarkdown` survives, moved). Ticket `claude_*` fields leave the `Ticket` type.

**Kept.** All database tables and columns (dropping them is a later, separate change). The work
copies under `~/.tiistai-runner/`. Ticket dependencies (still edited in the ticket panel).

**Constraints.** The app caps the prompt at 14 336 characters: the description is cut to fit,
with a note that the full ticket is available through get_ticket. Only works on a machine with
the Claude app installed.

**Approaches.** (1) Deep link from the browser — chosen: no runner, works from the hosted app.
(2) The runner opens the session — rejected: the user wants the runner gone. (3) Copy prompt to
clipboard — rejected: the app link does the folder and prompt in one click.
