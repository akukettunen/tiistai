/**
 * Rules for handing tickets to Claude, shared by the web app, the MCP tools
 * and the runner on the Mac. Keep it pure: no Supabase, no Node APIs.
 * The same transitions are enforced in SQL by request_claude().
 * See docs/superpowers/specs/2026-12-14-claude-ticket-runner-design.md.
 */
import { z } from "zod";
import type { RichText, TicketStatus } from "./projects";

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
  default_model: ClaudeModel;
  default_cost_cap: number;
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
  default_model: DEFAULT_MODEL,
  default_cost_cap: DEFAULT_COST_CAP,
};

const str = (fallback: string) => z.string().catch(fallback);
const strings = z.array(z.string()).catch([]);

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
  default_model: z.enum(MODEL_IDS).catch(RUNNER_DEFAULTS.default_model),
  default_cost_cap: z.number().positive().catch(RUNNER_DEFAULTS.default_cost_cap),
});

/** Project runner settings with defaults for anything missing or malformed. Never throws. */
export function parseRunnerSettings(value: unknown): RunnerSettings {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return settingsSchema.parse(input);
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
