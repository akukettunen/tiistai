import { describe, expect, it } from "vitest";
import { NO_CLAUDE, RUNNER_DEFAULTS } from "../../src/lib/claude";
import type { TicketContext, TicketRow } from "./db";
import { REPORT_SCHEMA, buildPrompt, followUpPrompt } from "./prompt";

const ticket = {
  ...NO_CLAUDE,
  id: "t1",
  number: 42,
  title: "Näytä numero lihavoituna",
  description: {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Kortissa numero on liian haalea." }] },
      { type: "ticketImage", attrs: { path: "owner/abc.png" } },
    ],
  },
} as unknown as TicketRow;

const ctx: TicketContext = {
  ticket,
  key: "SUP-42",
  project: { id: "p", key: "SUP", name: "Superpörssi", description: "Pörssisovellus" },
  settings: { ...RUNNER_DEFAULTS, local_folder: "/x", migrations_folder: "supabase/migrations" },
  feature: { title: "Tikettikortit", description: { type: "doc", content: [] } },
  checklist: [{ text: "Päivitä testit", done: false }],
  messages: [],
  spent: 0,
  runCosts: [],
  parents: [],
};

const opts = {
  imageFiles: { "owner/abc.png": ".claude-images/abc.png" },
  screenshotCommand: "tiistai-shot",
  checkCommands: ["npm test", "npm run lint"],
  migrationsFolder: "supabase/migrations",
};

describe("buildPrompt", () => {
  const prompt = buildPrompt(ctx, opts);

  it("carries the ticket", () => {
    expect(prompt).toContain("SUP-42");
    expect(prompt).toContain("Näytä numero lihavoituna");
    expect(prompt).toContain("Kortissa numero on liian haalea.");
    expect(prompt).toContain("![](.claude-images/abc.png)");
    expect(prompt).toContain("- [ ] Päivitä testit");
    expect(prompt).toContain("Tikettikortit");
  });

  it("tells Claude what the tickets this one depends on already did", () => {
    const withParents = buildPrompt(
      { ...ctx, parents: [{ key: "SUP-40", title: "Mainosrajapinta", summary: "Lisäsin /api/ads-reitin." }] },
      opts,
    );
    expect(withParents).toContain("## Builds on");
    expect(withParents).toContain("SUP-40: Mainosrajapinta");
    expect(withParents).toContain("Lisäsin /api/ads-reitin.");
    expect(prompt).not.toContain("## Builds on");
  });

  it("Claude runs installs, tests and builds itself instead of leaving them to the developer", () => {
    const multi = buildPrompt(ctx, { ...opts, repos: [{ name: "web", base_branch: "main", check_commands: [], migrations_folder: "" }] });
    for (const p of [prompt, multi]) {
      expect(p).toMatch(/install the dependencies yourself/i);
      expect(p).toMatch(/never leave a command for the developer/i);
      expect(p).toMatch(/`problems`.*only/i);
    }
  });

  it("lists checks and the screenshot command", () => {
    expect(prompt).toContain("npm test");
    expect(prompt).toContain("npm run lint");
    expect(prompt).toContain("tiistai-shot");
    expect(buildPrompt(ctx, { ...opts, screenshotCommand: null })).toMatch(/no screenshots/i);
  });

  it("states the rules", () => {
    expect(prompt).toMatch(/do not push/i);
    expect(prompt).toMatch(/do not run .*migration/i);
    expect(prompt).toMatch(/commit .*this branch/i);
    expect(prompt).toMatch(/backward compatible/i);
    expect(prompt).toContain("destructive");
    expect(prompt).toContain("supabase/migrations");
  });
});

describe("followUpPrompt", () => {
  it("frames each follow-up", () => {
    expect(followUpPrompt("reply", "Tee isompi")).toContain("Tee isompi");
    expect(followUpPrompt("after_migration", "")).toMatch(/migration .*applied/i);
    expect(followUpPrompt("fix_conflict", "Ristiriita: README.md")).toContain("README.md");
  });
});

describe("REPORT_SCHEMA", () => {
  it("requires the report fields", () => {
    expect(REPORT_SCHEMA.required).toEqual(
      expect.arrayContaining(["brief", "problems", "how_to_test", "screenshots", "question", "destructive"]),
    );
  });
});
