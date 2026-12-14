/**
 * What Claude is told. The rules here are also enforced by the guard hook
 * (guard.ts); the prompt says them so Claude does not waste turns on them.
 */
import { docToMarkdown } from "../../src/lib/claude";
import type { TicketContext } from "./db";

/** The structured report Claude ends every run with (--json-schema). */
export const REPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    brief: { type: "string", description: "What you changed and why, for the developer. Finnish, a few sentences." },
    problems: { type: "array", items: { type: "string" }, description: "Possible problems, risks, things not done." },
    how_to_test: { type: "array", items: { type: "string" }, description: "Steps for the developer to try it in the preview." },
    screenshots: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { file: { type: "string" }, caption: { type: "string" } },
        required: ["file", "caption"],
      },
      description: "Screenshots you took, as paths relative to the worktree.",
    },
    question: {
      type: ["string", "null"],
      description: "Set only when you cannot continue without the developer's answer; otherwise null.",
    },
    destructive: {
      type: "array",
      items: { type: "string" },
      description: "Anything destructive in your migrations (drop, rename, type change, new not-null on existing column).",
    },
  },
  required: ["brief", "problems", "how_to_test", "screenshots", "question", "destructive"],
} as const;

export type PromptOptions = {
  /** ticket image storage path → path inside the worktree */
  imageFiles: Record<string, string>;
  /** Command Claude runs to take a screenshot; null when the project has no preview. */
  screenshotCommand: string | null;
  checkCommands: string[];
  migrationsFolder: string;
};

function rules(opts: PromptOptions): string {
  const lines = [
    "- You are working in a git worktree on this ticket's own branch. Commit your work on this branch with clear messages; leave the tree clean when you finish.",
    "- Do not push. Do not switch, reset or touch the base branch or any other branch. The developer merges after reviewing.",
    "- Stay inside this worktree. Do not read or write files outside it.",
    "- Production secrets are not available to you; do not try to reach the production database or services.",
  ];
  if (opts.migrationsFolder) {
    lines.push(
      `- Database changes go in a new migration file under ${opts.migrationsFolder}/. Do not run any migration and do not run commands that change a database: the developer approves and the runner applies it.`,
      "- Migrations must be backward compatible with the current main branch code (additive). If anything is destructive (drop, rename, type change, not-null on an existing column), list it in `destructive`.",
    );
  } else {
    lines.push("- This project has no migration flow: do not change any database schema.");
  }
  if (opts.checkCommands.length) {
    lines.push(`- Before you finish, run every check and fix what fails:\n${opts.checkCommands.map((c) => `    ${c}`).join("\n")}`);
  }
  lines.push(
    opts.screenshotCommand
      ? `- The app is running for you. Take screenshots of what you changed with \`${opts.screenshotCommand} <path-in-app> <name>\` (e.g. \`${opts.screenshotCommand} /projects card\`); it prints the saved file path. List them in \`screenshots\`.`
      : "- This project has no preview: no screenshots; leave `screenshots` empty.",
    "- If the ticket is too unclear to build well, do not guess: ask in `question` and stop.",
    "- Write `brief`, `problems` and `how_to_test` in Finnish, for the developer.",
  );
  return lines.join("\n");
}

export function buildPrompt(ctx: TicketContext, opts: PromptOptions): string {
  const description = docToMarkdown(ctx.ticket.description, (path) => opts.imageFiles[path] ?? path);
  const parts = [
    `# Ticket ${ctx.key}: ${ctx.ticket.title}`,
    `Project: ${ctx.project.name}${ctx.project.description ? ` — ${ctx.project.description}` : ""}`,
  ];
  if (ctx.feature) {
    const featureText = docToMarkdown(ctx.feature.description);
    parts.push(`Feature: ${ctx.feature.title}${featureText ? `\n\n${featureText}` : ""}`);
  }
  parts.push(`## Description\n\n${description || "(no description)"}`);
  if (ctx.checklist.length) {
    parts.push(`## Checklist\n\n${ctx.checklist.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`).join("\n")}`);
  }
  const developerNotes = ctx.messages.filter((m) => m.author === "developer").map((m) => `> ${m.body}`);
  if (developerNotes.length) parts.push(`## Notes from the developer\n\n${developerNotes.join("\n\n")}`);
  parts.push(`## Rules\n\n${rules(opts)}`);
  parts.push("Build the ticket, then end with the structured report.");
  return parts.join("\n\n");
}

export function followUpPrompt(kind: "reply" | "after_migration" | "fix_conflict", body: string, base = "main"): string {
  switch (kind) {
    case "reply":
      return `The developer replied on the ticket:\n\n${body}\n\nContinue on the same branch under the same rules, then end with a new structured report.`;
    case "after_migration":
      return "The developer approved your migration and it has been applied to the database. The app now runs against the new schema. Check your work against it, take the screenshots, and end with the final structured report.";
    case "fix_conflict":
      return `Merging into ${base} stopped:\n\n${body}\n\nRebase this branch on the latest origin/${base} (\`git fetch origin\` then \`git rebase origin/${base}\`), resolve the conflicts keeping both intents, run the checks, commit, and end with a new structured report. Do not push.`;
  }
}
