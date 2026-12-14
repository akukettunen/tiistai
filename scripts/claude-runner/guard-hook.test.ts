import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { writeRunSettings } from "./guard-hook";

const selfDir = resolve(__dirname, "../..");

describe("guard hook", () => {
  const runDir = mkdtempSync(join(tmpdir(), "runner-hook-"));
  const settingsPath = writeRunSettings(runDir, selfDir, {
    worktree: "/w/SUP-1",
    forbiddenPaths: ["/src/superporssi"],
    applyCommands: [],
    baseBranches: ["main"],
  });
  const command: string = JSON.parse(readFileSync(settingsPath, "utf8")).hooks.PreToolUse[0].hooks[0].command;

  const call = (input: object) => spawnSync("sh", ["-c", command], { input: JSON.stringify(input), encoding: "utf8" });

  it("exits 2 with a reason for a blocked call", () => {
    const r = call({ tool_name: "Bash", tool_input: { command: "git push" } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/pushaa/);
  });

  it("exits 0 for an allowed call", () => {
    expect(call({ tool_name: "Bash", tool_input: { command: "npm test" } }).status).toBe(0);
  });

  it("blocks when the input is not JSON", () => {
    expect(spawnSync("sh", ["-c", command], { input: "nope", encoding: "utf8" }).status).toBe(2);
  });
});
