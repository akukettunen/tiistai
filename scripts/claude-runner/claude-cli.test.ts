import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeArgs, claudeEnv, detectUsageLimit, parseStream, runClaude } from "./claude-cli";

const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8").split("\n");

describe("parseStream", () => {
  it("reads a successful run", () => {
    const r = parseStream(fixture("stream-ok.jsonl"), new Date());
    expect(r.stop).toBe("done");
    expect(r.ok).toBe(true);
    expect(r.sessionId).toBe("sess-1");
    expect(r.report?.brief).toBe("Lisäsin lihavoinnin.");
    expect(r.report?.screenshots[0].file).toBe(".claude-shots/card.png");
    // Whole-tree usage from modelUsage; cost from total_cost_usd.
    expect(r.usage).toEqual({
      input_tokens: 2000,
      output_tokens: 1000,
      cache_read_tokens: 20000,
      cache_write_tokens: 3000,
      cost_usd: 1.2345,
    });
  });

  it("recognises the budget cap", () => {
    const r = parseStream(fixture("stream-budget.jsonl"), new Date());
    expect(r.stop).toBe("budget");
    expect(r.ok).toBe(false);
    expect(r.usage.cost_usd).toBe(2.05);
  });

  it("recognises the subscription usage limit", () => {
    const now = new Date(2026, 11, 14, 10, 0);
    const r = parseStream(fixture("stream-limit.jsonl"), now);
    expect(r.stop).toBe("usage_limit");
    expect(r.resetsAt).toEqual(new Date(2026, 11, 14, 15, 45));
  });

  it("is an error when the stream has no result", () => {
    const r = parseStream(['{"type":"system"}'], new Date());
    expect(r.stop).toBe("error");
    expect(r.error).toMatch(/tulos/i);
  });

  it("is an error when a success has no structured report", () => {
    const lines = fixture("stream-ok.jsonl").map((l) => l.replace(/,"structured_output":\{.*\}\}$/, "}"));
    const r = parseStream(lines, new Date());
    expect(r.stop).toBe("error");
  });
});

describe("detectUsageLimit", () => {
  const now = new Date(2026, 11, 14, 16, 0); // Monday 16:00
  it("parses a time later today, or tomorrow when it has passed", () => {
    expect(detectUsageLimit("You've hit your session limit · resets 5pm", now).resetsAt).toEqual(new Date(2026, 11, 14, 17, 0));
    expect(detectUsageLimit("You've hit your Opus limit · resets 3:45pm", now).resetsAt).toEqual(new Date(2026, 11, 15, 15, 45));
  });
  it("parses a weekday", () => {
    expect(detectUsageLimit("You've hit your weekly limit · resets Wed 12:00am", now).resetsAt).toEqual(
      new Date(2026, 11, 16, 0, 0),
    );
  });
  it("falls back to 30 minutes", () => {
    const r = detectUsageLimit("You've hit your limit", now);
    expect(r.limited).toBe(true);
    expect(r.resetsAt).toEqual(new Date(now.getTime() + 30 * 60_000));
  });
  it("ignores other errors", () => {
    expect(detectUsageLimit("API Error: Request rejected (429)", now).limited).toBe(false);
  });
});

describe("claudeArgs", () => {
  it("builds the headless command", () => {
    const args = claudeArgs({ model: "claude-haiku-5-5", budgetUsd: 3.5, sessionId: null, settingsPath: "/s.json" });
    expect(args).toEqual(expect.arrayContaining(["-p", "--output-format", "stream-json", "--verbose"]));
    expect(args.join(" ")).toContain("--model claude-haiku-5-5");
    expect(args.join(" ")).toContain("--max-budget-usd 3.50");
    expect(args.join(" ")).toContain("--settings /s.json");
    expect(args).toContain("--json-schema");
    expect(args).not.toContain("--resume");
    expect(args).not.toContain("--bare");
    expect(claudeArgs({ model: "claude-haiku-5-5", budgetUsd: 1, sessionId: "s1", settingsPath: "/s" }).join(" ")).toContain(
      "--resume s1",
    );
  });
});

describe("claudeEnv", () => {
  it("removes API keys so the subscription is used", () => {
    const env = claudeEnv({ ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t", CLAUDE_CODE_USE_BEDROCK: "1", PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "o" });
    expect(env).toEqual({ PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "o" });
  });
});

describe("runClaude", () => {
  it("does not start the CLI when the run is already cancelled", async () => {
    const c = new AbortController();
    c.abort("cancel");
    const r = await runClaude({ cwd: "/nonexistent-dir", args: [], prompt: "", env: { PATH: "/nonexistent" }, signal: c.signal });
    expect(r.stop).toBe("cancelled");
  });
});
