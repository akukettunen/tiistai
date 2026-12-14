import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runChecks } from "./checks";

describe("runChecks", () => {
  const cwd = mkdtempSync(join(tmpdir(), "runner-checks-"));

  it("runs every command in order and reports each", async () => {
    const results = await runChecks(cwd, ["echo one", "echo bad >&2; exit 3", "echo three"], {});
    expect(results.map((r) => [r.command, r.ok])).toEqual([
      ["echo one", true],
      ["echo bad >&2; exit 3", false],
      ["echo three", true],
    ]);
    expect(results[1].output_tail).toContain("bad");
  });

  it("keeps only the last 40 lines of output", async () => {
    const [result] = await runChecks(cwd, ["for i in $(seq 1 100); do echo line$i; done"], {});
    const lines = result.output_tail.split("\n");
    expect(lines).toHaveLength(40);
    expect(lines[39]).toBe("line100");
  });

  it("passes the given environment", async () => {
    const [result] = await runChecks(cwd, ['test "$FOO" = bar'], { FOO: "bar" });
    expect(result.ok).toBe(true);
  });
});
