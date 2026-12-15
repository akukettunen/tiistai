import { describe, expect, it } from "vitest";
import {
  MAX_PROMPT,
  claudeBadge,
  claudeCodeLink,
  docToMarkdown,
  folderForSave,
  folderProblem,
  projectFolder,
  statusOnHandoff,
  ticketBranch,
  ticketPrompt,
} from "./claude-link";

describe("docToMarkdown", () => {
  it("turns a ticket doc into markdown with images", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Tavoite" }] },
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] }],
        },
        { type: "ticketImage", attrs: { path: "owner/abc.png" } },
      ],
    };
    expect(docToMarkdown(doc, (p) => `images/${p.split("/")[1]}`)).toBe("## Tavoite\n\n- a\n\n![](images/abc.png)");
  });
});

describe("project folder", () => {
  it("reads local_folder from the saved settings, and nothing from junk", () => {
    expect(projectFolder({ local_folder: " /Users/a/koodi/app " })).toBe("/Users/a/koodi/app");
    expect(projectFolder(null)).toBe("");
    expect(projectFolder({ local_folder: 3 })).toBe("");
  });

  it("saves the folder and keeps the other saved keys", () => {
    expect(folderForSave({ local_folder: "/old", repos: [{ name: "web" }] }, "/new")).toEqual({
      local_folder: "/new",
      repos: [{ name: "web" }],
    });
    expect(folderForSave(null, "/new")).toEqual({ local_folder: "/new" });
  });

  it("needs an absolute folder, or none", () => {
    expect(folderProblem("")).toBeNull();
    expect(folderProblem("/Users/a/app")).toBeNull();
    expect(folderProblem("koodi/app")).toMatch(/\//);
  });
});

describe("ticketPrompt", () => {
  const base = { key: "SUP-3", title: "Kirjautuminen", projectName: "Superpörssi", description: "Tee näin.", dependsOn: [], branch: "feature/sup-3-kirjautuminen" };

  it("has the ticket and ends by asking to move it to done", () => {
    const prompt = ticketPrompt(base);
    expect(prompt).toContain("SUP-3 Kirjautuminen");
    expect(prompt).toContain("Superpörssi");
    expect(prompt).toContain("Tee näin.");
    expect(prompt).toMatch(/ask me whether to move SUP-3 to done[\s\S]*update_ticket/);
  });

  it("starts with the ticket code and title, and asks Claude to name the conversation so", () => {
    const prompt = ticketPrompt(base);
    expect(prompt.startsWith("SUP-3 Kirjautuminen\n")).toBe(true);
    expect(prompt).toContain('Name this conversation "SUP-3 Kirjautuminen"');
  });

  it("lists the tickets it depends on, with their state", () => {
    const prompt = ticketPrompt({ ...base, dependsOn: [{ key: "SUP-1", title: "Taulut", status: "Valmis" }] });
    expect(prompt).toContain("SUP-1: Taulut (Valmis)");
  });

  it("says when there is no description", () => {
    expect(ticketPrompt({ ...base, description: "" })).toContain("(no description)");
  });

  it("cuts a long description to fit the app's limit and keeps the closing instruction", () => {
    const prompt = ticketPrompt({ ...base, description: "x".repeat(30_000) });
    expect(prompt.length).toBeLessThanOrEqual(MAX_PROMPT);
    expect(prompt).toContain("get_ticket");
    expect(prompt).toContain("move SUP-3 to done");
  });
});

describe("claudeCodeLink", () => {
  it("opens a new Code conversation in the folder with the prompt", () => {
    const url = new URL(claudeCodeLink("/Users/a/koodi app", "Rivi 1\nä & #"));
    expect(url.protocol).toBe("claude:");
    expect(url.host).toBe("code");
    expect(url.pathname).toBe("/new");
    expect(url.searchParams.get("folder")).toBe("/Users/a/koodi app");
    expect(url.searchParams.get("q")).toBe("Rivi 1\nä & #");
  });
});

describe("ticketBranch", () => {
  it("is fix/ for bugs and feature/ otherwise, with the key and a plain slug of the title", () => {
    expect(ticketBranch("bug", "EPE-301", "Kirjautuminen ei toimi Äänestyksessä!")).toBe(
      "fix/epe-301-kirjautuminen-ei-toimi-aanestyksessa",
    );
    expect(ticketBranch("feature", "SUP-3", "Uusi näkymä")).toBe("feature/sup-3-uusi-nakyma");
    expect(ticketBranch("chore", "SUP-4", "Päivitä riippuvuudet")).toBe("chore/sup-4-paivita-riippuvuudet");
  });

  it("keeps the slug short and ends it cleanly", () => {
    const branch = ticketBranch("feature", "SUP-5", "a".repeat(30) + " " + "b".repeat(30));
    expect(branch.length).toBeLessThanOrEqual(60);
    expect(branch.endsWith("-")).toBe(false);
  });

  it("falls back to the key when the title has nothing usable", () => {
    expect(ticketBranch("feature", "SUP-6", "???")).toBe("feature/sup-6");
  });
});

describe("ticketPrompt branch rules", () => {
  it("tells Claude to work on its own branch and work copy from the latest main, not on uncommitted work", () => {
    const prompt = ticketPrompt({
      key: "SUP-3",
      title: "T",
      projectName: "P",
      description: "",
      dependsOn: [],
      branch: "feature/sup-3-t",
    });
    expect(prompt).toContain("feature/sup-3-t");
    expect(prompt).toMatch(/worktree/);
    expect(prompt).toMatch(/uncommitted/);
    expect(prompt).toMatch(/origin/);
    expect(prompt).toMatch(/deployed/);
    expect(prompt).toMatch(/prod/);
    expect(prompt).toMatch(/[Cc]ommit/);
  });
});

describe("claudeBadge", () => {
  const at = "2026-12-15T12:05:00Z";
  it("shows when the ticket was handed to Claude", () => {
    expect(claudeBadge({ status: "in_progress", handed_to_claude_at: at })).toBe(at);
  });
  it("is gone when never handed over, or once done or cancelled", () => {
    expect(claudeBadge({ status: "in_progress", handed_to_claude_at: null })).toBeNull();
    expect(claudeBadge({ status: "done", handed_to_claude_at: at })).toBeNull();
    expect(claudeBadge({ status: "cancelled", handed_to_claude_at: at })).toBeNull();
  });
});

describe("statusOnHandoff", () => {
  it("moves the ticket to in progress unless it is already there or further", () => {
    expect(statusOnHandoff("todo")).toBe("in_progress");
    expect(statusOnHandoff("backlog")).toBe("in_progress");
    expect(statusOnHandoff("in_progress")).toBeNull();
    expect(statusOnHandoff("in_review")).toBeNull();
    expect(statusOnHandoff("done")).toBeNull();
  });
});
