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
  /** A multi-repo project: the repos side by side in the working folder. */
  repos?: { name: string; base_branch: string; check_commands: string[]; migrations_folder: string }[];
};

function multiRepoRules(repos: NonNullable<PromptOptions["repos"]>): string[] {
  const list = repos.map((r) => `    ${r.name}/ (${r.base_branch})`).join("\n");
  const lines = [
    `- This product is several git repositories side by side in your working folder, each a worktree on this ticket's own branch:\n${list}\n  Change only the repos the ticket needs. In each repo you change, commit your work on its branch with clear messages (cd into it; do not use git -C); leave every tree clean when you finish.`,
    "- Do not push. Do not switch, reset or touch the base branches or any other branch. The developer merges after reviewing; changed repos are merged together.",
    "- Stay inside this working folder. Do not read or write files outside it.",
    "- Production secrets are not available to you; do not try to reach the production database or services.",
  ];
  const withMigrations = repos.filter((r) => r.migrations_folder);
  if (withMigrations.length) {
    lines.push(
      `- Database changes go in a new migration file under ${withMigrations.map((r) => `${r.name}/${r.migrations_folder}/`).join(" or ")}. Do not run any migration and do not run commands that change a database: the developer approves and the runner applies it.`,
      "- Migrations must be backward compatible with the code currently deployed (additive). If anything is destructive (drop, rename, type change, not-null on an existing column), list it in `destructive`.",
    );
  } else {
    lines.push("- This project has no migration flow: do not change any database schema.");
  }
  const checks = repos.filter((r) => r.check_commands.length);
  if (checks.length) {
    lines.push(
      `- Before you finish, in each repo you changed, run its checks and fix what fails:\n${checks
        .map((r) => `    ${r.name}/: ${r.check_commands.join("; ")}`)
        .join("\n")}`,
    );
  }
  return lines;
}

function rules(opts: PromptOptions): string {
  if (opts.repos) return [...multiRepoRules(opts.repos), ...closingRules(opts)].join("\n");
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
  return [...lines, ...closingRules(opts)].join("\n");
}

function closingRules(opts: PromptOptions): string[] {
  return [
    "- Verify your work yourself. If dependencies are missing, install the dependencies yourself (npm ci, pnpm install, …), and run whatever tests, type checks, linters and builds you find useful, beyond the listed checks. A failure that was already there on the base branch: say so, do not hide it.",
    "- Never leave a command for the developer to run: run it yourself and report the result. `problems` is only for what you truly cannot do here (it needs production secrets or services, a real device, a sign-in, or the developer's decision); say why. `how_to_test` is what the developer clicks through in the preview, not commands.",
    opts.screenshotCommand
      ? `- The app is running for you. Take screenshots of what you changed with \`${opts.screenshotCommand} <path-in-app> <name>\` (e.g. \`${opts.screenshotCommand} /projects card\`); it prints the saved file path. List them in \`screenshots\`.`
      : "- This project has no preview: no screenshots; leave `screenshots` empty.",
    "- If the ticket is too unclear to build well, do not guess: ask in `question` and stop.",
    "- Write `brief`, `problems` and `how_to_test` in Finnish, for the developer.",
  ];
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
  if (ctx.parents.length) {
    const done = ctx.parents.map((p) => `### ${p.key}: ${p.title}\n\n${p.summary || "(no summary)"}`);
    parts.push(
      `## Builds on\n\nThis ticket depends on these tickets. They are already merged and deployed; build on their work.\n\n${done.join("\n\n")}`,
    );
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

export function followUpPrompt(
  kind: "reply" | "after_migration" | "fix_conflict",
  body: string,
  base = "main",
  repos?: { name: string; base_branch: string }[],
): string {
  if (kind === "fix_conflict" && repos) {
    const branches = repos.map((r) => `    ${r.name}/ → origin/${r.base_branch}`).join("\n");
    return `Merging stopped:\n\n${body}\n\nFix it in the repo the message names: cd into that repo, \`git fetch origin\`, rebase on its own deploy branch, resolve conflicts keeping both intents, run its checks and commit. Deploy branches:\n${branches}\nThen end with a new structured report. Do not push.`;
  }
  switch (kind) {
    case "reply":
      return `The developer replied on the ticket:\n\n${body}\n\nContinue on the same branch under the same rules, then end with a new structured report.`;
    case "after_migration":
      return "The developer approved your migration and it has been applied to the database. The app now runs against the new schema. Check your work against it, take the screenshots, and end with the final structured report.";
    case "fix_conflict":
      return `Merging into ${base} stopped:\n\n${body}\n\nRebase this branch on the latest origin/${base} (\`git fetch origin\` then \`git rebase origin/${base}\`), resolve the conflicts keeping both intents, run the checks, commit, and end with a new structured report. Do not push.`;
  }
}
