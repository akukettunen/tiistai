/**
 * Supabase access for the runner, with the secret key (bypasses RLS): every
 * query filters by the configured owner. Jobs depend on the Db type, so tests
 * use an in-memory fake.
 */
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  budgetSpent,
  parentBlock,
  parseRunnerSettings,
  type ClaudeReport,
  type ClaudeRequest,
  type ClaudeState,
  type RunnerSettings,
  type RunUsage,
  type TicketMessage,
} from "../../src/lib/claude";
import type { ChecklistItem, RichText, Ticket } from "../../src/lib/projects";
import type { FolderListing } from "../../src/lib/folders";
import { TICKET_IMAGE_BUCKET } from "../../src/lib/ticket-images";
import type { RunnerConfig } from "./config";

export type TicketRow = Omit<Ticket, "tag_ids"> & {
  claude_session_id: string | null;
  claude_requested_at: string | null;
  claude_heartbeat_at: string | null;
};

/** A ticket with a pending request, as the loop sees it. */
export type TicketJob = Pick<
  TicketRow,
  "id" | "project_id" | "claude_state" | "claude_request" | "claude_requested_at" | "claude_paused_until" | "claude_error"
>;

/** A ticket this one depends on, as Claude's prompt shows it. */
export type ParentTicket = { key: string; title: string; summary: string };

export type TicketContext = {
  ticket: TicketRow;
  /** EPE-12 */
  key: string;
  project: { id: string; key: string; name: string; description: string };
  settings: RunnerSettings;
  feature: { title: string; description: RichText } | null;
  checklist: ChecklistItem[];
  messages: TicketMessage[];
  /** Estimated USD over all runs so far. */
  spent: number;
  /** Per-run usage and session, to turn a resumed session's cumulative usage into this run's share. */
  runCosts: (RunUsage & { session_id: string | null })[];
  /** The tickets this one depends on, with the summary of each one's last report. */
  parents: ParentTicket[];
};

export type TicketPatch = Partial<
  Pick<
    TicketRow,
    | "claude_state"
    | "claude_input_kind"
    | "claude_request"
    | "claude_requested_at"
    | "claude_session_id"
    | "claude_paused_until"
    | "claude_error"
    | "claude_heartbeat_at"
    | "preview_port"
    | "preview_ports"
    | "branch"
  >
>;

export type RunKind = "build" | "followup" | "merge";
export type RunPatch = Partial<RunUsage> & {
  state?: "running" | "succeeded" | "failed" | "cancelled";
  ended_at?: string;
  session_id?: string | null;
  error?: string;
};

export type Db = {
  pendingRequests(): Promise<TicketJob[]>;
  /** Why the tickets this one depends on are not ready ("SUP-2", "SUP-5 (julkaisu kesken)"); [] when they all are. */
  blockingParents(ticketId: string): Promise<string[]>;
  /** Takes a request: succeeds only if the ticket still has exactly this request. */
  claim(ticketId: string, request: ClaudeRequest, nextState: ClaudeState | null): Promise<boolean>;
  setTicket(ticketId: string, patch: TicketPatch): Promise<void>;
  loadTicketContext(ticketId: string): Promise<TicketContext>;
  startRun(ticketId: string, kind: RunKind, model: string): Promise<string>;
  finishRun(runId: string, patch: RunPatch): Promise<void>;
  heartbeat(ticketIds: string[]): Promise<void>;
  addMessage(ticketId: string, author: "claude" | "runner", body: string, report?: ClaudeReport): Promise<void>;
  uploadImage(localPath: string): Promise<string>;
  downloadImage(path: string, dest: string): Promise<void>;
  /** running/merging tickets whose heartbeat is older than `before` (or missing). */
  staleTickets(before: Date): Promise<TicketJob[]>;
  /** Marks this ticket's open runs as failed. */
  failOpenRuns(ticketId: string, error: string): Promise<void>;
  ownerEmail(): Promise<string>;
  /** No preview survives a runner restart: forget every stored port. */
  clearPreviewPorts(): Promise<void>;
  /** The owner's unanswered folder-picker queries asked since `since`. */
  pendingQueries(since: Date): Promise<{ id: string; path: string }[]>;
  answerQuery(id: string, answer: { result: FolderListing } | { error: string }): Promise<void>;
  deleteOldQueries(before: Date): Promise<void>;
};

function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

const JOB_FIELDS = "id, project_id, claude_state, claude_request, claude_requested_at, claude_paused_until, claude_error";

export function createDb(cfg: RunnerConfig): Db {
  const sb: SupabaseClient = createClient(cfg.supabaseUrl, cfg.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const owner = cfg.ownerId;

  /** The tickets this one depends on, each with its key, status and thread. */
  async function loadParents(ticketId: string) {
    const deps = check(
      await sb.from("ticket_dependencies").select("depends_on").eq("owner_id", owner).eq("ticket_id", ticketId),
    ) as { depends_on: string }[];
    if (!deps.length) return [];
    const ids = deps.map((d) => d.depends_on);
    const [tickets, messages] = await Promise.all([
      sb.from("tickets").select("id, number, title, status, project:projects(key)").in("id", ids),
      sb.from("ticket_messages").select("ticket_id, author, body, report, created_at").in("ticket_id", ids).order("created_at"),
    ]);
    const thread = (check(messages) ?? []) as (Pick<TicketMessage, "author" | "body" | "report" | "created_at"> & { ticket_id: string })[];
    const rows = (check(tickets) ?? []) as unknown as { id: string; number: number; title: string; status: string; project: { key: string } }[];
    return rows
      .map((t) => ({
        key: `${t.project.key}-${t.number}`,
        title: t.title,
        status: t.status,
        messages: thread.filter((m) => m.ticket_id === t.id),
      }))
      .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  }

  return {
    async pendingRequests() {
      return check(
        await sb
          .from("tickets")
          .select(JOB_FIELDS)
          .eq("owner_id", owner)
          .not("claude_request", "is", null)
          .order("claude_requested_at"),
      ) as TicketJob[];
    },

    async blockingParents(ticketId) {
      const parents = await loadParents(ticketId);
      return parents.map((p) => parentBlock(p, p.messages)).filter((b): b is string => b !== null);
    },

    async claim(ticketId, request, nextState) {
      const patch: Record<string, unknown> = { claude_request: null, claude_heartbeat_at: new Date().toISOString() };
      if (nextState) patch.claude_state = nextState;
      const rows = check(
        await sb
          .from("tickets")
          .update(patch)
          .eq("owner_id", owner)
          .eq("id", ticketId)
          .eq("claude_request", request)
          .select("id"),
      );
      return (rows ?? []).length === 1;
    },

    async setTicket(ticketId, patch) {
      check(await sb.from("tickets").update(patch).eq("owner_id", owner).eq("id", ticketId));
    },

    async loadTicketContext(ticketId) {
      const ticket = check(
        await sb.from("tickets").select("*").eq("owner_id", owner).eq("id", ticketId).single(),
      ) as TicketRow;
      const [project, feature, messages, runs] = await Promise.all([
        sb.from("projects").select("id, key, name, description, runner").eq("id", ticket.project_id).single(),
        ticket.feature_id
          ? sb.from("project_features").select("title, description").eq("id", ticket.feature_id).single()
          : Promise.resolve({ data: null, error: null }),
        sb.from("ticket_messages").select("*").eq("ticket_id", ticketId).order("created_at"),
        sb.from("ticket_runs")
          .select("cost_usd, started_at, session_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens")
          .eq("ticket_id", ticketId),
      ]);
      const runRows = (check(runs) ?? []) as (RunUsage & { session_id: string | null; started_at: string })[];
      const threadMessages = (check(messages) ?? []) as TicketMessage[];
      const runCosts = runRows.map((r) => ({
        session_id: r.session_id,
        cost_usd: Number(r.cost_usd),
        input_tokens: Number(r.input_tokens),
        output_tokens: Number(r.output_tokens),
        cache_read_tokens: Number(r.cache_read_tokens),
        cache_write_tokens: Number(r.cache_write_tokens),
      }));
      const p = check(project) as { id: string; key: string; name: string; description: string; runner: unknown };
      return {
        ticket,
        key: `${p.key}-${ticket.number}`,
        project: { id: p.id, key: p.key, name: p.name, description: p.description },
        settings: parseRunnerSettings(p.runner),
        feature: check(feature) as TicketContext["feature"],
        checklist: ticket.checklist ?? [],
        messages: threadMessages,
        spent: budgetSpent(runRows, threadMessages),
        runCosts,
        parents: (await loadParents(ticketId)).map((p) => ({
          key: p.key,
          title: p.title,
          summary: p.messages.findLast((m) => m.author === "claude" && m.report)?.body ?? "",
        })),
      };
    },

    async startRun(ticketId, kind, model) {
      const row = check(
        await sb
          .from("ticket_runs")
          .insert({ owner_id: owner, ticket_id: ticketId, kind, model })
          .select("id")
          .single(),
      ) as { id: string };
      return row.id;
    },

    async finishRun(runId, patch) {
      check(await sb.from("ticket_runs").update(patch).eq("owner_id", owner).eq("id", runId));
    },

    async heartbeat(ticketIds) {
      if (!ticketIds.length) return;
      check(
        await sb
          .from("tickets")
          .update({ claude_heartbeat_at: new Date().toISOString() })
          .eq("owner_id", owner)
          .in("id", ticketIds),
      );
    },

    async addMessage(ticketId, author, body, report) {
      check(
        await sb.from("ticket_messages").insert({ owner_id: owner, ticket_id: ticketId, author, body, report: report ?? null }),
      );
    },

    async uploadImage(localPath) {
      const path = `${owner}/claude/${randomUUID()}.png`;
      const body = await readFile(localPath);
      check(await sb.storage.from(TICKET_IMAGE_BUCKET).upload(path, body, { contentType: "image/png" }));
      return path;
    },

    async downloadImage(path, dest) {
      const blob = check(await sb.storage.from(TICKET_IMAGE_BUCKET).download(path)) as Blob;
      await writeFile(dest, Buffer.from(await blob.arrayBuffer()));
    },

    async staleTickets(before) {
      return check(
        await sb
          .from("tickets")
          .select(JOB_FIELDS)
          .eq("owner_id", owner)
          .in("claude_state", ["running", "merging"])
          .or(`claude_heartbeat_at.is.null,claude_heartbeat_at.lt.${before.toISOString()}`),
      ) as TicketJob[];
    },

    async failOpenRuns(ticketId, error) {
      check(
        await sb
          .from("ticket_runs")
          .update({ state: "failed", ended_at: new Date().toISOString(), error })
          .eq("owner_id", owner)
          .eq("ticket_id", ticketId)
          .eq("state", "running"),
      );
    },

    async clearPreviewPorts() {
      check(
        await sb
          .from("tickets")
          .update({ preview_port: null, preview_ports: {} })
          .eq("owner_id", owner)
          .not("preview_port", "is", null),
      );
    },

    async ownerEmail() {
      const { data, error } = await sb.auth.admin.getUserById(owner);
      if (error || !data.user?.email) throw new Error("Omistajan sähköpostia ei löydy");
      return data.user.email;
    },

    async pendingQueries(since) {
      const rows = check(
        await sb
          .from("runner_queries")
          .select("id, path")
          .eq("owner_id", owner)
          .eq("kind", "list_dir")
          .is("answered_at", null)
          .gte("created_at", since.toISOString())
          .order("created_at"),
      );
      return (rows ?? []) as { id: string; path: string }[];
    },

    async answerQuery(id, answer) {
      const patch = "result" in answer ? { result: answer.result, error: null } : { result: null, error: answer.error };
      check(
        await sb
          .from("runner_queries")
          .update({ ...patch, answered_at: new Date().toISOString() })
          .eq("id", id)
          .eq("owner_id", owner),
      );
    },

    async deleteOldQueries(before) {
      check(await sb.from("runner_queries").delete().eq("owner_id", owner).lt("created_at", before.toISOString()));
    },
  };
}
