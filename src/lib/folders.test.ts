import { describe, expect, it } from "vitest";
import { REPO_DEFAULTS } from "./claude";
import { NO_RUNNER, breadcrumb, fallsBackToHome, reposFromListing, startPath } from "./folders";

describe("reposFromListing", () => {
  const listing = {
    home: "/Users/x",
    path: "/Users/x/sp",
    parent: "/Users/x",
    folders: [
      { name: "admin", path: "/Users/x/sp/admin", is_repo: true, branch: "main", remote: true },
      { name: "app", path: "/Users/x/sp/app", is_repo: true, branch: "updates", remote: false },
      { name: "backend", path: "/Users/x/sp/backend", is_repo: true, branch: "prod", remote: true },
      { name: "docs", path: "/Users/x/sp/docs", is_repo: false, branch: null },
      { name: "odd", path: "/Users/x/sp/odd", is_repo: true, branch: null, remote: true },
    ],
  };

  it("a folder of repos: each repo on its checked-out branch, switched on when it can be pushed", () => {
    expect(reposFromListing(listing, []).map((r) => [r.name, r.base_branch, r.enabled])).toEqual([
      ["admin", "main", true],
      ["app", "updates", false],
      ["backend", "prod", true],
      ["odd", "main", true],
    ]);
  });

  it("keeps what was already set for a repo, drops repos no longer there", () => {
    const existing = [
      { ...REPO_DEFAULTS, name: "backend", base_branch: "release", check_commands: ["npm test"] },
      { ...REPO_DEFAULTS, name: "gone" },
    ];
    const repos = reposFromListing(listing, existing);
    expect(repos.find((r) => r.name === "backend")).toEqual(existing[0]);
    expect(repos.map((r) => r.name)).not.toContain("gone");
  });

  it("deploys from the branch the runner found on origin, not a local work branch", () => {
    const pes = {
      ...listing,
      folders: [
        { name: "app", path: "/p/app", is_repo: true, branch: "newplan", remote: true, deploy_branch: "main", origin: "git@g:me/app.git" },
        { name: "coach", path: "/p/coach", is_repo: true, branch: "calendar-public-link", remote: true, deploy_branch: "main", origin: "git@g:me/coach.git" },
        { name: "coach-copy", path: "/p/coach-copy", is_repo: true, branch: "fix/x", remote: true, deploy_branch: "fix/x", origin: "git@g:me/coach.git" },
      ],
    };
    expect(reposFromListing(pes, []).map((r) => [r.name, r.base_branch, r.enabled])).toEqual([
      ["app", "main", true],
      ["coach", "main", true],
      // A second checkout of the same repo would push to it twice: off.
      ["coach-copy", "fix/x", false],
    ]);
  });

  it("a folder that is itself a repo stays one repo, even with a nested repo inside", () => {
    expect(reposFromListing({ ...listing, is_repo: true }, [])).toEqual([]);
  });

  it("a folder with no repos inside is not a folder of repos", () => {
    expect(reposFromListing({ ...listing, folders: [listing.folders[3]] }, [])).toEqual([]);
  });
});

describe("fallsBackToHome", () => {
  it("only the folder the picker opened at falls back to home when it cannot be listed", () => {
    expect(fallsBackToHome({ path: "/Users/x/gone", fromStart: true, error: "Kansiota ei löydy" })).toBe(true);
  });

  it("navigation errors are shown, not hidden by a jump home", () => {
    expect(fallsBackToHome({ path: "/Users/x/a", fromStart: false, error: "Kansiota ei löydy" })).toBe(false);
  });

  it("no fallback at home itself or when the runner does not answer", () => {
    expect(fallsBackToHome({ path: "", fromStart: true, error: "Kansiota ei löydy" })).toBe(false);
    expect(fallsBackToHome({ path: "/a", fromStart: true, error: NO_RUNNER })).toBe(false);
  });
});

describe("breadcrumb", () => {
  it("starts at ~ and adds each folder below home", () => {
    const listing = { home: "/Users/x", path: "/Users/x/Desktop/t", parent: "/Users/x/Desktop", folders: [] };
    expect(breadcrumb(listing)).toEqual([
      { label: "~", path: "/Users/x" },
      { label: "Desktop", path: "/Users/x/Desktop" },
      { label: "t", path: "/Users/x/Desktop/t" },
    ]);
  });

  it("is just ~ at home", () => {
    expect(breadcrumb({ home: "/Users/x", path: "/Users/x", parent: null, folders: [] })).toEqual([
      { label: "~", path: "/Users/x" },
    ]);
  });
});

describe("startPath", () => {
  it("uses an absolute folder and trims it", () => {
    expect(startPath(" /a ")).toBe("/a");
  });

  it("falls back to home for empty or relative values", () => {
    expect(startPath("")).toBe("");
    expect(startPath("relative")).toBe("");
  });
});
