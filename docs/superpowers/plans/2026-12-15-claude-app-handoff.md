# Claude app handoff Implementation Plan

**Goal:** "Siirrä Claudelle" opens a Claude Code conversation via `claude://code/new`; the runner is removed.
**Spec:** docs/superpowers/specs/2026-12-15-claude-app-handoff-design.md
**Tech:** Next.js 16, Supabase, vitest.

## Global Constraints
- Prompt ≤ 14 336 chars (the app's cap); description cut first, with a get_ticket note.
- No database migration. `projects.runner` keys other than `local_folder` are preserved on save.

### Task 1: `src/lib/claude-link.ts` (test-first, `src/lib/claude-link.test.ts`)
- `docToMarkdown(doc, image?)` moved from claude.ts with its test.
- `projectFolder(runner: unknown): string` — trimmed `local_folder` string or "".
- `folderForSave(saved: unknown, folder: string): Record<string, unknown>` — keeps other keys.
- `folderProblem(folder: string): string | null` — non-empty and not absolute → message.
- `ticketPrompt({ key, title, projectName, description, dependsOn: {key,title,status}[] }): string`
  — ends with the "ask whether to move <KEY> to done … update_ticket" instruction; capped at 14 336.
- `claudeCodeLink(folder, prompt): string` — `claude://code/new?folder=…&q=…`.
- `statusOnHandoff(status): TicketStatus | null` — in_progress unless already in_progress/in_review/done.
- Tests: link round-trips through `URL`; long description is cut and the closing instruction survives;
  dependencies listed; status rules; folder save keeps other keys; relative folder refused.

### Task 2: UI rewire
- `ticket-panel.tsx`: replace `ClaudeSection` with `ClaudeHandoff` (new `claude-handoff.tsx`):
  reads deps from `ticket_dependencies`, builds the prompt, sets status, opens the link.
- `project-settings.tsx`: "Kansio Macilla" text field via claude-link helpers.

### Task 3: Removal
- Delete scripts/claude-runner/, `runner` npm script, claude.ts + test, claude-section, claude-thread,
  use-claude-thread, claude-review (component + lib + test), deploy-failures, runner-settings,
  folder-picker, lib/folders(+test), app/claude, app/dev/preview-login; top-bar tab and count;
  ClaudeBadge on cards; workspace syncClaude/requestClaude; Ticket `claude_*` fields;
  MCP `hand_to_claude`, `describeClaude`, run/message reads.
- Verify: `npx vitest run`, `npx tsc --noEmit`, `npx next build` all pass; grep finds no `@/lib/claude"`.

### Task 4: Mac
- `launchctl bootout gui/$UID ~/Library/LaunchAgents/com.tiistai.claude-runner.plist`, remove the plist.
