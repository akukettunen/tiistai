import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { listFolders } from "./folders";

describe("listFolders", () => {
  let home: string;
  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), "runner-home-")));
    for (const dir of ["a/inner", "b/.git", ".hidden", "node_modules", "Library", "c/.git", "a/.secret"]) {
      mkdirSync(join(home, dir), { recursive: true });
    }
    writeFileSync(join(home, "b/.git/HEAD"), "ref: refs/heads/dev\n");
    writeFileSync(join(home, "c/.git/HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
    writeFileSync(join(home, "f.txt"), "x");
    symlinkSync(tmpdir(), join(home, "out"));
  });

  it("lists only visible folders, sorted, two levels", async () => {
    const listing = await listFolders(home, "");
    expect(listing.path).toBe(home);
    expect(listing.home).toBe(home);
    expect(listing.parent).toBeNull();
    expect(listing.folders.map((f) => f.name)).toEqual(["a", "b", "c"]);
    expect(listing.folders[0].folders?.map((f) => f.name)).toEqual(["inner"]);
  });

  it("marks repos with their branch", async () => {
    const [a, b, c] = (await listFolders(home, "")).folders;
    expect(a).toMatchObject({ is_repo: false, branch: null });
    expect(b).toMatchObject({ is_repo: true, branch: "dev", path: join(home, "b") });
    expect(c).toMatchObject({ is_repo: true, branch: "0123456" });
  });

  it("says whether the listed folder itself is a repo", async () => {
    expect((await listFolders(home, join(home, "b"))).is_repo).toBe(true);
    expect((await listFolders(home, join(home, "a"))).is_repo).toBe(false);
  });

  it("says whether a repo has an origin to push to", async () => {
    writeFileSync(join(home, "b/.git/config"), '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@x:y/b.git\n');
    mkdirSync(join(home, "d"));
    writeFileSync(join(home, "d/.git"), "gitdir: /elsewhere/.git/worktrees/d\n");
    const [a, b, c, d] = (await listFolders(home, "")).folders;
    expect(a.remote).toBeUndefined();
    expect(b.remote).toBe(true);
    expect(c.remote).toBe(false);
    // A linked worktree keeps its config elsewhere: assumed to have one.
    expect(d).toMatchObject({ is_repo: true, remote: true });
  });

  it("finds the branch a repo deploys from: its own if origin has it, else origin's default, else main or master", async () => {
    const refs = (repo: string, ...names: string[]) => {
      mkdirSync(join(home, repo, ".git/refs/remotes/origin"), { recursive: true });
      for (const n of names) {
        mkdirSync(join(home, repo, ".git/refs/remotes/origin", n, ".."), { recursive: true });
        writeFileSync(join(home, repo, ".git/refs/remotes/origin", n), "0123456789abcdef0123456789abcdef01234567\n");
      }
    };
    // b is on "dev", which only exists on this Mac; origin's default is main.
    refs("b", "main");
    writeFileSync(join(home, "b/.git/refs/remotes/origin/HEAD"), "ref: refs/remotes/origin/main\n");
    let [, b] = (await listFolders(home, "")).folders;
    expect(b.deploy_branch).toBe("main");
    // Once origin has "dev" too, the checked-out branch is the deploy branch (a repo that deploys from prod).
    refs("b", "dev");
    [, b] = (await listFolders(home, "")).folders;
    expect(b.deploy_branch).toBe("dev");
    // c knows origin only from packed-refs, without a default: master.
    writeFileSync(join(home, "c/.git/packed-refs"), "# pack-refs\n0123456789abcdef0123456789abcdef01234567 refs/remotes/origin/master\n");
    const [, , c] = (await listFolders(home, "")).folders;
    expect(c.deploy_branch).toBe("master");
  });

  it("gives each repo's origin address, so two checkouts of one repo can be told apart", async () => {
    writeFileSync(join(home, "b/.git/config"), '[remote "origin"]\n\turl = git@github.com:me/b.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n');
    const [, b, c] = (await listFolders(home, "")).folders;
    expect(b.origin).toBe("git@github.com:me/b.git");
    expect(c.origin).toBeUndefined();
  });

  it("refuses paths outside home, symlinks included", async () => {
    for (const path of ["/", join(home, ".."), join(home, "out"), `${home}-other`]) {
      await expect(listFolders(home, path)).rejects.toThrow("Kansio ei ole kotikansiossa");
    }
  });

  it("refuses relative paths and hidden or skipped folders as the folder to list", async () => {
    mkdirSync(join(home, "Library", "inner"));
    mkdirSync(join(home, ".tiistai-runner", "worktrees"), { recursive: true });
    for (const path of [".", "a", join(home, ".hidden"), join(home, "Library"), join(home, "Library", "inner"), join(home, ".tiistai-runner", "worktrees"), join(home, "node_modules")]) {
      await expect(listFolders(home, path), path).rejects.toThrow("Kansio ei ole kotikansiossa");
    }
  });

  it("does not look inside macOS-protected folders until they are opened", async () => {
    for (const dir of ["Downloads/x/.git", "Pictures/y", "Movies", "Music"]) mkdirSync(join(home, dir), { recursive: true });
    mkdirSync(join(home, "Downloads", ".git"));
    const listing = await listFolders(home, "");
    for (const name of ["Downloads", "Pictures", "Movies", "Music"]) {
      expect(listing.folders.find((f) => f.name === name), name).toEqual({
        name,
        path: join(home, name),
        is_repo: false,
        branch: null,
        folders: [],
      });
    }
    // Opened directly, they list as usual.
    expect((await listFolders(home, join(home, "Downloads"))).folders.map((f) => f.name)).toEqual(["x"]);
  });

  it('a missing path rejects with "Kansiota ei löydy"', async () => {
    await expect(listFolders(home, join(home, "nope"))).rejects.toThrow("Kansiota ei löydy");
    await expect(listFolders(home, join(home, "f.txt"))).rejects.toThrow("Kansiota ei löydy");
  });

  it("a folder it cannot read → error", async () => {
    const dir = join(home, "a");
    chmodSync(dir, 0);
    try {
      await expect(listFolders(home, dir)).rejects.toThrow();
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it("a subfolder it cannot read is listed without its own subfolders", async () => {
    const dir = join(home, "a");
    chmodSync(dir, 0);
    try {
      const a = (await listFolders(home, "")).folders.find((f) => f.name === "a");
      expect(a).toMatchObject({ name: "a", folders: [] });
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it("parent of a subfolder is its parent path", async () => {
    const listing = await listFolders(home, join(home, "a"));
    expect(listing.parent).toBe(home);
    expect(listing.folders.map((f) => f.name)).toEqual(["inner"]);
  });

  it("caps a level at max", async () => {
    expect((await listFolders(home, "", { max: 1 })).folders).toHaveLength(1);
  });

  it("skips the runner's own folder", async () => {
    mkdirSync(join(home, ".tiistai-runner"));
    mkdirSync(join(home, "d"));
    const names = (await listFolders(home, "", { skip: ["d"] })).folders.map((f) => f.name);
    expect(names).not.toContain("d");
  });
});
