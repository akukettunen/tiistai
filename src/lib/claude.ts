/**
 * Rules for handing tickets to Claude, shared by the web app, the MCP tools
 * and the runner on the Mac. Keep it pure: no Supabase, no Node APIs.
 * The same transitions are enforced in SQL by request_claude().
 * See docs/superpowers/specs/2026-12-14-claude-ticket-runner-design.md.
 */
import { z } from "zod";
import type { RichText, Ticket, TicketStatus } from "./projects";

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export type ClaudeModel = "claude-fable-5-2" | "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5";

export const CLAUDE_MODELS: { id: ClaudeModel; label: string }[] = [
  { id: "claude-fable-5-2", label: "Fable 5.2" },
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
];

const MODEL_IDS = CLAUDE_MODELS.map((m) => m.id) as [ClaudeModel, ...ClaudeModel[]];

export const DEFAULT_MODEL: ClaudeModel = "claude-sonnet-5-5";
export const DEFAULT_COST_CAP = 10;

// ---------------------------------------------------------------------------
// States and requests
// ---------------------------------------------------------------------------

export type ClaudeState =
  | "queued"
  | "running"
  | "needs_input"
  | "review"
  | "merging"
  | "merged"
  | "failed"
  | "cancelled";

export type ClaudeInputKind = "question" | "migration" | "merge_conflict" | "checks_failed";

export type ClaudeRequest = "run" | "cancel" | "apply_migration" | "merge" | "reject" | "preview";

export const CLAUDE_STATE_LABELS: Record<ClaudeState, string> = {
  queued: "Jonossa",
  running: "Työskentelee",
  needs_input: "Odottaa sinua",
  review: "Tarkistettavana",
  merging: "Yhdistetään",
  merged: "Yhdistetty",
  failed: "Epäonnistui",
  cancelled: "Peruttu",
};

/** The ticket status a Claude state puts the ticket in; null leaves the status alone. */
export function statusForClaudeState(state: ClaudeState): TicketStatus | null {
  switch (state) {
    case "queued":
    case "running":
      return "in_progress";
    case "needs_input":
    case "review":
    case "merging":
    case "failed":
      return "in_review";
    case "merged":
      return "done";
    case "cancelled":
      return null;
  }
}

/** Which requests the developer can make in this state. Mirrors request_claude() in SQL. */
export function allowedRequests(t: {
  claude_state: ClaudeState | null;
  claude_input_kind: ClaudeInputKind | null;
}): ClaudeRequest[] {
  switch (t.claude_state) {
    case null:
    case "cancelled":
      return ["run"];
    case "queued":
    case "running":
      return ["cancel"];
    case "review":
      return ["run", "merge", "preview", "reject"];
    case "needs_input":
      return t.claude_input_kind === "migration" ? ["run", "apply_migration", "reject"] : ["run", "reject"];
    case "failed":
      return ["run", "reject"];
    case "merging":
    case "merged":
      return [];
  }
}

// ---------------------------------------------------------------------------
// Runner settings (projects.runner)
// ---------------------------------------------------------------------------

export type RunnerSettings = {
  local_folder: string;
  base_branch: string;
  install_command: string;
  check_commands: string[];
  preview_command: string;
  preview_path: string;
  migrations_folder: string;
  migration_apply_command: string;
  preview_sign_in: "off" | "supabase";
  secrets_file: string;
  secret_vars: string[];
  /** The Amplify app that deploys the base branch; the runner follows the deploy after a merge. "" = not followed. */
  deploy_watch: string;
  default_model: ClaudeModel;
  default_cost_cap: number;
  /** Empty: `local_folder` is the repo. Otherwise `local_folder` holds these repos, by folder name. */
  repos: RepoSettings[];
};

/** What one repo needs: the top-level fields of a single-repo project, per repo. */
export type RepoSettings = Pick<
  RunnerSettings,
  | "base_branch"
  | "install_command"
  | "check_commands"
  | "preview_command"
  | "preview_path"
  | "migrations_folder"
  | "migration_apply_command"
  | "secrets_file"
  | "secret_vars"
  | "deploy_watch"
> & {
  /** The repo's folder name inside the project folder; "" for a single-repo project. */
  name: string;
  /** Whether Claude may change it (and the runner push it). */
  enabled: boolean;
};

/** A repo the runner works with, and where it lives on the Mac. */
export type RepoUnit = RepoSettings & { dir: string };

export const REPO_DEFAULTS: RepoSettings = {
  name: "",
  enabled: true,
  base_branch: "main",
  install_command: "",
  check_commands: [],
  preview_command: "",
  preview_path: "/",
  migrations_folder: "",
  migration_apply_command: "",
  secrets_file: "",
  secret_vars: [],
  deploy_watch: "",
};

export const RUNNER_DEFAULTS: RunnerSettings = {
  local_folder: "",
  base_branch: "main",
  install_command: "",
  check_commands: [],
  preview_command: "",
  preview_path: "/",
  migrations_folder: "",
  migration_apply_command: "",
  preview_sign_in: "off",
  secrets_file: "",
  secret_vars: [],
  deploy_watch: "",
  default_model: DEFAULT_MODEL,
  default_cost_cap: DEFAULT_COST_CAP,
  repos: [],
};

const str = (fallback: string) => z.string().catch(fallback);
const strings = z.array(z.string()).catch([]);

const repoSchema = z.object({
  name: z.string().min(1),
  enabled: z.boolean().catch(REPO_DEFAULTS.enabled),
  base_branch: z.string().min(1).catch(REPO_DEFAULTS.base_branch),
  install_command: str(REPO_DEFAULTS.install_command),
  check_commands: strings,
  preview_command: str(REPO_DEFAULTS.preview_command),
  preview_path: z.string().min(1).catch(REPO_DEFAULTS.preview_path),
  migrations_folder: str(REPO_DEFAULTS.migrations_folder),
  migration_apply_command: str(REPO_DEFAULTS.migration_apply_command),
  secrets_file: str(REPO_DEFAULTS.secrets_file),
  secret_vars: strings,
  deploy_watch: str(REPO_DEFAULTS.deploy_watch),
});

/** A repo's folder name: one visible path segment. */
export const REPO_NAME = /^[^/.][^/]*$/;

/** Repos with a plain folder name, each with defaults for anything missing; the rest and duplicates dropped. */
const reposSchema = z
  .array(z.unknown())
  .catch([])
  .transform((items) => {
    const seen = new Set<string>();
    return items.flatMap((item) => {
      const input = item && typeof item === "object" && !Array.isArray(item) ? item : {};
      const parsed = repoSchema.safeParse({ ...REPO_DEFAULTS, ...input });
      if (!parsed.success || !REPO_NAME.test(parsed.data.name) || seen.has(parsed.data.name)) return [];
      seen.add(parsed.data.name);
      return [parsed.data];
    });
  });

const settingsSchema = z.object({
  local_folder: str(RUNNER_DEFAULTS.local_folder),
  base_branch: z.string().min(1).catch(RUNNER_DEFAULTS.base_branch),
  install_command: str(RUNNER_DEFAULTS.install_command),
  check_commands: strings,
  preview_command: str(RUNNER_DEFAULTS.preview_command),
  preview_path: z.string().min(1).catch(RUNNER_DEFAULTS.preview_path),
  migrations_folder: str(RUNNER_DEFAULTS.migrations_folder),
  migration_apply_command: str(RUNNER_DEFAULTS.migration_apply_command),
  preview_sign_in: z.enum(["off", "supabase"]).catch(RUNNER_DEFAULTS.preview_sign_in),
  secrets_file: str(RUNNER_DEFAULTS.secrets_file),
  secret_vars: strings,
  deploy_watch: str(RUNNER_DEFAULTS.deploy_watch),
  default_model: z.enum(MODEL_IDS).catch(RUNNER_DEFAULTS.default_model),
  default_cost_cap: z.number().positive().catch(RUNNER_DEFAULTS.default_cost_cap),
  repos: reposSchema,
});

export function isMultiRepo(s: Pick<RunnerSettings, "repos">): boolean {
  return s.repos.length > 0;
}

/** The repos the runner works with: the folder itself, or the project's enabled repos inside it. */
export function repoUnits(s: RunnerSettings): RepoUnit[] {
  if (!isMultiRepo(s)) return [{ ...singleRepo(s), dir: s.local_folder }];
  return allRepoUnits(s).filter((r) => r.enabled);
}

/** Every repo of a multi-repo project, switched on or not (for cleanup and secrets); [] without a folder. */
export function allRepoUnits(s: RunnerSettings): RepoUnit[] {
  const folder = s.local_folder.replace(/\/+$/, "");
  if (!folder) return [];
  if (!isMultiRepo(s)) return [{ ...singleRepo(s), dir: folder }];
  return s.repos.filter((r) => REPO_NAME.test(r.name)).map((r) => ({ ...r, dir: `${folder}/${r.name}` }));
}

/** A single-repo project's top-level settings as its one repo. */
function singleRepo(s: RunnerSettings): RepoSettings {
  return {
    name: "",
    enabled: true,
    base_branch: s.base_branch,
    install_command: s.install_command,
    check_commands: s.check_commands,
    preview_command: s.preview_command,
    preview_path: s.preview_path,
    migrations_folder: s.migrations_folder,
    migration_apply_command: s.migration_apply_command,
    secrets_file: s.secrets_file,
    secret_vars: s.secret_vars,
    deploy_watch: s.deploy_watch,
  };
}

/** What is wrong with one repo's commands, or null. */
/** An Amplify app id: letters and digits (it goes to the aws command as an argument). */
const AMPLIFY_APP_ID = /^[a-z0-9]+$/i;

function repoProblem(s: RepoSettings): string | null {
  if (s.deploy_watch && !AMPLIFY_APP_ID.test(s.deploy_watch)) {
    return "Julkaisun seurantaan anna Amplify-sovelluksen tunnus, esim. d2z1tjxxgrp5h.";
  }
  if (s.preview_command && !s.preview_command.includes("{port}")) {
    return "Esikatselukomennossa pitää olla {port}, esim. npm run dev -- -H 127.0.0.1 -p {port}.";
  }
  if (s.migration_apply_command && !s.migration_apply_command.includes("{file}")) {
    return "Migraation ajokomennossa pitää olla {file}, jotta vain tiketin oma tiedosto ajetaan.";
  }
  if (/\bpsql\b/.test(s.migration_apply_command) && !/ON_ERROR_STOP=(1|on)/i.test(s.migration_apply_command)) {
    return 'Lisää psql-komentoon -v ON_ERROR_STOP=1 --single-transaction, muuten epäonnistunut migraatio näyttää onnistuneelta.';
  }
  if (s.migrations_folder && !s.migration_apply_command) {
    return "Anna migraatiokansiolle myös ajokomento, muuten hyväksyttyä migraatiota ei voi ajaa.";
  }
  return null;
}

/** Project runner settings with defaults for anything missing or malformed. Never throws. */
export function parseRunnerSettings(value: unknown): RunnerSettings {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return settingsSchema.parse(input);
}

/** The settings to store: these, plus any keys already stored that this build does not know (a newer build's). */
export function runnerForSave(saved: unknown, next: RunnerSettings): Record<string, unknown> {
  const stored = saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  return { ...stored, ...next };
}

/** What is wrong with these settings, in words for the settings dialog; null when they can be saved. */
export function runnerSettingsProblem(s: RunnerSettings): string | null {
  if (s.local_folder && !s.local_folder.startsWith("/")) {
    return "Kansion pitää olla koko polku, esim. /Users/sinä/koodi/sovellus.";
  }
  if (!isMultiRepo(s)) return repoProblem(singleRepo(s));
  for (const repo of s.repos) {
    if (!REPO_NAME.test(repo.name)) return `"${repo.name}" ei kelpaa repon kansioksi: anna kansion nimi.`;
    const problem = repoProblem(repo);
    if (problem) return `${repo.name}: ${problem}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

export type RunUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
};

export function usageTotals(runs: RunUsage[]): RunUsage & { runs: number; tokens: number } {
  const total = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0 };
  for (const run of runs) {
    total.input_tokens += Number(run.input_tokens) || 0;
    total.output_tokens += Number(run.output_tokens) || 0;
    total.cache_read_tokens += Number(run.cache_read_tokens) || 0;
    total.cache_write_tokens += Number(run.cache_write_tokens) || 0;
    total.cost_usd += Number(run.cost_usd) || 0;
  }
  const tokens = total.input_tokens + total.output_tokens + total.cache_read_tokens + total.cache_write_tokens;
  return { ...total, runs: runs.length, tokens };
}

/** "412k tokenia · ≈ $4.20". On a subscription the dollars are an estimate, hence the ≈. */
export function usagePill(t: { tokens: number; cost_usd: number }): string {
  const tokens = t.tokens >= 1000 ? `${Math.round(t.tokens / 1000)}k` : String(t.tokens);
  return `${tokens} tokenia · ≈ $${t.cost_usd.toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Rows the runner writes
// ---------------------------------------------------------------------------

/** `repo` names the repo in a multi-repo project. */
export type ClaudeCheck = { command: string; ok: boolean; output_tail: string; repo?: string };

/** What a Claude message carries besides its body (ticket_messages.report). */
export type ClaudeReport = {
  brief: string;
  problems: string[];
  how_to_test: string[];
  screenshots: { path: string; caption: string }[];
  checks: ClaudeCheck[];
  migration_sql: string | null;
  destructive: string[];
  question: string | null;
  preview_path: string;
  /** Multi-repo projects: the repos this branch changes, and where each merges. */
  changed_repos?: { name: string; base_branch: string }[];
};

export type TicketRun = RunUsage & {
  id: string;
  ticket_id: string;
  kind: "build" | "followup" | "merge";
  model: string;
  state: "running" | "succeeded" | "failed" | "cancelled";
  started_at: string;
  ended_at: string | null;
  error: string;
};

export type TicketMessage = {
  id: string;
  ticket_id: string;
  author: "developer" | "claude" | "runner";
  body: string;
  report: ClaudeReport | null;
  created_at: string;
};

/** Runner messages about following a deploy after a merge (the Claude page reads the last two). */
export const DEPLOY_WATCHING = "Seurataan julkaisua: ";
export const DEPLOYED = "Julkaistu: ";
export const DEPLOY_FAILED = "Julkaisu epäonnistui: ";

/** Which deploy a runner message is about ("web → main" or "main"); null for other messages. */
export function deployTarget(body: string): string | null {
  const rest = body.startsWith(DEPLOY_FAILED)
    ? body.slice(DEPLOY_FAILED.length)
    : body.startsWith(DEPLOYED)
      ? body.slice(DEPLOYED.length)
      : null;
  if (rest === null) return null;
  return rest.split(/: | \(/)[0];
}

/** The runner's note on a queued ticket whose parent tickets are not ready: this prefix, then the keys. */
export const WAITING_FOR = "Odottaa: ";

/**
 * Why a ticket this one depends on is not ready yet, or null when it is: it must
 * be done, and every deploy the runner followed after its merge must have succeeded.
 */
export function parentBlock(
  parent: { key: string; status: string },
  messages: { body: string; created_at: string }[],
): string | null {
  if (parent.status !== "done") return parent.key;
  const sorted = [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const watching = sorted.findLast((m) => m.body.startsWith(DEPLOY_WATCHING));
  if (!watching) return null;
  const targets = watching.body
    .slice(DEPLOY_WATCHING.length)
    .replace(/ \(Amplify\)$/, "")
    .split(", ");
  const after = sorted.filter((m) => m.created_at >= watching.created_at && m !== watching);
  let pending = false;
  for (const target of targets) {
    const last = after.findLast((m) => deployTarget(m.body) === target);
    if (!last) pending = true;
    else if (last.body.startsWith(DEPLOY_FAILED)) return `${parent.key} (julkaisu epäonnistui)`;
  }
  return pending ? `${parent.key} (julkaisu kesken)` : null;
}

/** The runner's message after a rejection starts with this; a new run's budget counts from there. */
export const REJECTED = "Hylätty: ";

/** What counts against the cost cap: runs since the latest rejection (a rejection starts over). */
export function budgetSpent(runs: { cost_usd: number; started_at: string }[], messages: TicketMessage[]): number {
  const rejected = messages.findLast((m) => m.author === "runner" && m.body.startsWith(REJECTED));
  const since = rejected ? new Date(rejected.created_at).getTime() : -Infinity;
  return runs.filter((r) => new Date(r.started_at).getTime() > since).reduce((sum, r) => sum + Number(r.cost_usd), 0);
}

/** The runner's message after applying a migration file: this prefix, then the file name. */
export const MIGRATION_APPLIED = "Migraatio ajettu: ";

/** The newest Claude report in a thread, or null. */
export function latestReport(messages: TicketMessage[]): ClaudeReport | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].author === "claude" && messages[i].report) return messages[i].report;
  }
  return null;
}

/** Migration files of this ticket already applied to the database, oldest first. */
export function appliedMigrations(messages: Pick<TicketMessage, "author" | "body">[]): string[] {
  return messages
    .filter((m) => m.author === "runner" && m.body.startsWith(MIGRATION_APPLIED))
    .map((m) => m.body.slice(MIGRATION_APPLIED.length).trim());
}

export function previewUrl(port: number, path: string): string {
  return `http://localhost:${port}${path.startsWith("/") ? path : `/${path}`}`;
}

/** A redirect target that stays on this site: a path, never `//host` or a URL. */
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  return next;
}

/** Where "Avaa esikatselu" goes: straight to the page, or through the dev-only sign-in route. */
export function previewOpenUrl(port: number, path: string, signIn: RunnerSettings["preview_sign_in"]): string {
  const page = path.startsWith("/") ? path : `/${path}`;
  return signIn === "supabase"
    ? previewUrl(port, `/dev/preview-login?next=${encodeURIComponent(page)}`)
    : previewUrl(port, page);
}

/** Ticket fields the runner (or its triggers) change; re-read while Claude works. */
export const CLAUDE_TICKET_FIELDS = [
  "claude_state",
  "claude_input_kind",
  "claude_request",
  "claude_model",
  "claude_cost_cap",
  "claude_paused_until",
  "claude_error",
  "preview_port",
  "preview_ports",
  "preview_requested_at",
  "status",
  "completed_at",
  "branch",
] as const satisfies readonly (keyof Ticket)[];

type ClaudeFields = Pick<Ticket, "id" | (typeof CLAUDE_TICKET_FIELDS)[number]>;

/** The Claude columns of a ticket Claude has never touched (the database defaults). */
export const NO_CLAUDE = {
  claude_state: null,
  claude_input_kind: null,
  claude_request: null,
  claude_model: null,
  claude_cost_cap: null,
  claude_paused_until: null,
  claude_error: "",
  preview_port: null,
  preview_ports: {},
  preview_requested_at: null,
} as const satisfies Partial<Ticket>;

/** Equal values; objects (the preview ports) compared by content. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** No previews running: what the runner writes when it stops a ticket's previews. */
export const NO_PREVIEWS = { preview_port: null, preview_ports: {} } as const;

/** A preview start gives up after 5 minutes (previews.ts): past that, a request with nothing up is not "starting". */
const PREVIEW_START_MS = 6 * 60_000;

/** Whether the ticket's previews are on their way: asked, or picked up with none up yet (a build takes minutes). */
export function previewStarting(
  ticket: Pick<Ticket, "claude_request" | "preview_requested_at" | "preview_ports">,
  now = new Date(),
): boolean {
  if (ticket.claude_request === "preview") return true;
  if (Object.keys(ticket.preview_ports ?? {}).length || !ticket.preview_requested_at) return false;
  return now.getTime() - new Date(ticket.preview_requested_at).getTime() < PREVIEW_START_MS;
}

/** The ticket's preview columns for these running previews (repo → port); the first port is `preview_port`. */
export function previewFields(ports: Record<string, number>): { preview_port: number | null; preview_ports: Record<string, number> } {
  return { preview_port: Object.values(ports)[0] ?? null, preview_ports: ports };
}

/** The tickets with fresh Claude fields; the same array when nothing changed, so React skips a render. */
export function mergeClaudeFields(tickets: Ticket[], fresh: ClaudeFields[]): Ticket[] {
  const byId = new Map(fresh.map((row) => [row.id, row]));
  let changed = false;
  const next = tickets.map((ticket) => {
    const row = byId.get(ticket.id);
    if (!row || CLAUDE_TICKET_FIELDS.every((field) => sameValue(ticket[field], row[field]))) return ticket;
    changed = true;
    const patch: Partial<Ticket> = {};
    for (const field of CLAUDE_TICKET_FIELDS) (patch as Record<string, unknown>)[field] = row[field];
    return { ...ticket, ...patch };
  });
  return changed ? next : tickets;
}

/** Claude is busy with this ticket, so its state should be re-read often. */
export function isClaudeBusy(t: Pick<Ticket, "claude_state" | "claude_request">): boolean {
  return t.claude_request !== null || t.claude_state === "queued" || t.claude_state === "running" || t.claude_state === "merging";
}

// ---------------------------------------------------------------------------
// Branches and prompts
// ---------------------------------------------------------------------------

const MAX_BRANCH = 60;

export function branchName(ticketKey: string, title: string): string {
  const prefix = `claude/${ticketKey}-`;
  const slug = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_BRANCH - prefix.length)
    .replace(/-+$/g, "");
  return slug ? prefix + slug : `claude/${ticketKey}`;
}

type DocNode = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string }[]; content?: DocNode[] };

/** A Tiptap document as Markdown. `image` maps a ticket image's storage path to what the link should point at. */
export function docToMarkdown(doc: RichText, image: (path: string) => string = (p) => p): string {
  function inline(nodes: DocNode[] = []): string {
    return nodes
      .map((n) => {
        if (n.type === "hardBreak") return "\n";
        if (n.type !== "text") return "";
        let text = n.text ?? "";
        for (const mark of n.marks ?? []) {
          if (mark.type === "bold") text = `**${text}**`;
          else if (mark.type === "italic") text = `*${text}*`;
          else if (mark.type === "code") text = `\`${text}\``;
        }
        return text;
      })
      .join("");
  }

  function block(node: DocNode, indent = ""): string {
    switch (node.type) {
      case "paragraph":
        return indent + inline(node.content);
      case "heading":
        return `${"#".repeat(Number(node.attrs?.level) || 1)} ${inline(node.content)}`;
      case "bulletList":
      case "orderedList":
        return (node.content ?? [])
          .map((item, i) => {
            const marker = node.type === "orderedList" ? `${i + 1}. ` : "- ";
            const [first, ...rest] = (item.content ?? []).map((child) => block(child, indent + "  ").trimStart());
            return [indent + marker + (first ?? ""), ...rest.map((r) => indent + "  " + r)].join("\n");
          })
          .join("\n");
      case "codeBlock":
        return "```\n" + (node.content ?? []).map((c) => c.text ?? "").join("") + "\n```";
      case "blockquote":
        return (node.content ?? []).map((c) => "> " + block(c)).join("\n");
      case "ticketImage":
        return typeof node.attrs?.path === "string" ? `![](${image(node.attrs.path)})` : "";
      default:
        return node.content ? (node.content as DocNode[]).map((c) => block(c, indent)).join("\n\n") : "";
    }
  }

  return ((doc.content ?? []) as DocNode[])
    .map((n) => block(n))
    .filter((s) => s.trim() !== "")
    .join("\n\n");
}
