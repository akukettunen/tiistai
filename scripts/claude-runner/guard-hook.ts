/**
 * PreToolUse hook entry point. Claude Code runs it before every tool call with
 * the call as JSON on stdin; exit code 2 with a reason on stderr blocks it
 * (https://code.claude.com/docs/en/hooks.md). The guard context lives in a
 * JSON file outside the worktree, so Claude cannot edit it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { guardDecision, type GuardContext } from "./guard";

/** The --settings file for one run: the guard hook on every tool. */
export function writeRunSettings(runDir: string, selfDir: string, ctx: GuardContext): string {
  const guardPath = join(runDir, "guard.json");
  writeFileSync(guardPath, JSON.stringify(ctx));
  const settings = {
    hooks: {
      PreToolUse: [
        {
          matcher: "*",
          hooks: [
            {
              type: "command",
              command: `"${join(selfDir, "node_modules/.bin/tsx")}" "${join(selfDir, "scripts/claude-runner/guard-hook.ts")}" "${guardPath}"`,
            },
          ],
        },
      ],
    },
  };
  const settingsPath = join(runDir, "settings.json");
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  return settingsPath;
}

function main() {
  const guardPath = process.argv[2];
  let ctx: GuardContext;
  try {
    ctx = JSON.parse(readFileSync(guardPath, "utf8"));
  } catch {
    process.stderr.write("Vartija ei löytänyt asetuksiaan: työkalu estetty.");
    process.exit(2);
  }
  let call: { tool_name?: string; tool_input?: Record<string, unknown> };
  try {
    call = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("Vartija ei saanut kutsua: työkalu estetty.");
    process.exit(2);
  }
  const decision = guardDecision(call.tool_name ?? "", call.tool_input ?? {}, ctx);
  if (!decision.allow) {
    process.stderr.write(decision.reason);
    process.exit(2);
  }
  process.exit(0);
}

if (process.argv[1]?.endsWith("guard-hook.ts")) main();
