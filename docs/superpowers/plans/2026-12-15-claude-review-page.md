# Claude Review Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One "Claude" page listing every ticket waiting on the user (questions, reviews, failures) with context and the ticket's own controls.

**Architecture:**
- Pure grouping and sorting live in `src/lib/claude-review.ts`.
- `ClaudeSection` is split so its body (`ClaudePanel`) takes the project and `requestClaude` as props.
- The `/claude` page is a server auth gate plus a client list that polls every 5 s.
- The top bar shows a waiting count.

**Tech Stack:** Next.js 16 app router, React 19, Supabase client with RLS, Vitest (node).

**Spec:** docs/superpowers/specs/2026-12-15-claude-review-page-design.md

## Global Constraints

- Finnish copy:
  - tab "Claude"
  - sections "Kysymykset", "Tarkistettavana", "Epäonnistuneet"
  - empty state "Ei odottavia — Claude ei tarvitse sinulta mitään."
- Writes go only through the `request_claude` RPC. Nothing new is written to the database.
- The page polls every 5 s; the navigation count every 30 s.
- Waiting tickets are sorted oldest first.

## Review Focus

1. **A ticket changes state while its card is open** (for example, merged after "Valmis → main"). It must leave its section, not keep stale buttons. Task 3: refetch after each request; the 5 s poll covers changes made elsewhere.
2. **A ticket whose project has no runner settings** (folder removed). The panel must still render its report and offer reject. Covered by reusing `ClaudePanel` unchanged.
3. **Many waiting tickets.** Each panel polls its thread only while busy, as before, so the page does not multiply requests. Task 2 keeps `useClaudeThread`'s `active` rule.
4. **A ticket with no messages yet** (it failed before the first report). `waitingSince` falls back to `updated_at`. Task 1 test.
5. **The ticket page must behave exactly as before.** Task 2 keeps `ClaudeSection`'s output identical, checked in the browser in Task 4.

---

### Task 1: Grouping and sorting

**Files:** create `src/lib/claude-review.ts` and `src/lib/claude-review.test.ts`.

**Interfaces:**
- Produces:
  - `export type WaitingSection = "questions" | "review" | "failed"`
  - `export function sectionOf(state: ClaudeState | null): WaitingSection | null`
  - `export function waitingSince(t: { updated_at: string }, lastMessageAt: string | undefined): string`
  - `export function groupWaiting<T extends { claude_state: ClaudeState | null; since: string }>(items: T[]): Record<WaitingSection, T[]>`, each section sorted by `since`, oldest first.

- [ ] **Step 1: Write failing tests:**
  - `needs_input` gives questions, `review` gives review, `failed` gives failed, and `running`, `merged` and null give null.
  - `waitingSince` uses the message time when given, and `updated_at` otherwise.
  - `groupWaiting` sorts oldest first and drops tickets that are not waiting.
- [ ] **Step 2:** Run `npx vitest run src/lib/claude-review.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 2: `ClaudePanel` split

**Files:** modify `src/components/projects/claude-section.tsx`.

**Interfaces:**
- Produces:
  - `export function ClaudePanel({ ticket, project, requestClaude }: { ticket: Ticket; project: Pick<Project, "runner">; requestClaude: (id: string, kind: ClaudeRequest, opts?: {...}) => Promise<boolean> })`
  - `ClaudeSection({ ticket })` becomes `<ClaudePanel ticket={ticket} project={project} requestClaude={requestClaude} />`, with both from `useProject()`.

- [ ] **Step 1:** Move the body unchanged. Run `npx tsc --noEmit` (with typegen) and `npx eslint`. Expected: clean.
- [ ] **Step 2:** Commit.

### Task 3: `/claude` page and its list

**Files:**
- Create `src/app/claude/page.tsx`, which redirects to `/auth` when signed out and renders `<ClaudeReview />`.
- Create `src/components/claude-review.tsx`.

- [ ] **Step 1: The list:**
  - Load `tickets` with `select("*, project:projects(id, key, name, color, logo, runner)")` where `claude_state` is in `(needs_input, review, failed)`.
  - Load the latest `ticket_messages.created_at` per ticket (one query on those ticket ids, reduced client side).
  - Group the tickets with Task 1 and poll every 5 s.
  - Give `requestClaude` the RPC as in project-workspace, then reload, with errors shown inline.
- [ ] **Step 2: The card:**
  - a project chip and `KEY-n` with the title, linking to `/projects/KEY?tab=tickets&ticket=KEY-n`;
  - the time waiting;
  - the description via `docToMarkdown` (images dropped) in a collapsible block;
  - then `<ClaudePanel>`.
- [ ] **Step 3:** Run typecheck and lint. Expected: clean.
- [ ] **Step 4:** Commit.

### Task 4: Nav count and browser check

**Files:** modify `src/components/app-top-bar.tsx`.

- [ ] Add the "Claude" tab with the count of tickets in `needs_input` or `review` (`head: true, count: "exact"`), read every 30 s and shown only when greater than 0.
- [ ] Browser check:
  - `/claude` shows TII-1 under Tarkistettavana, with its report, the original description and the project.
  - The ticket page's Claude section looks the same as before.
- [ ] Full suite, final review, commit.
