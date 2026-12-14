/**
 * Folder listings for the app's folder picker. Only folders, only under the
 * home folder (symlinks resolved), never file contents.
 */
import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { FolderEntry, FolderListing } from "../../src/lib/folders";

const SKIP = ["Library", "node_modules", ".Trash", ".tiistai-runner"];
/** Home folders macOS guards with a privacy prompt; the runner looks inside only when the user opens one. */
const PROTECTED = ["Downloads", "Movies", "Music", "Pictures"];
const OUTSIDE = "Kansio ei ole kotikansiossa";
const MISSING = "Kansiota ei löydy";

type Options = { deadlineMs?: number; max?: number; skip?: string[] };

function inside(home: string, path: string): boolean {
  const rel = relative(home, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Branch from .git/HEAD: `ref: refs/heads/x` → x, a detached sha → its first 7 chars. */
async function branchOf(folder: string): Promise<string | null> {
  try {
    const head = (await readFile(join(folder, ".git", "HEAD"), "utf8")).trim();
    const ref = /^ref: refs\/heads\/(.+)$/.exec(head);
    if (ref) return ref[1];
    return /^[0-9a-f]{40,64}$/.test(head) ? head.slice(0, 7) : null;
  } catch {
    return null;
  }
}

/** The folder's visible subfolders (symlinks only when they stay in home), sorted, capped. */
async function subfolders(home: string, dir: string, opts: Required<Options>, deadline: number) {
  const entries: Dirent[] = await readdir(dir, { withFileTypes: true });
  const names: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || opts.skip.includes(entry.name)) continue;
    if (entry.isDirectory()) names.push(entry.name);
    else if (entry.isSymbolicLink() && Date.now() < deadline) {
      try {
        const target = await realpath(join(dir, entry.name));
        if (inside(home, target) && (await stat(target)).isDirectory()) names.push(entry.name);
      } catch {
        // A broken link is not a folder.
      }
    }
  }
  names.sort((a, b) => a.localeCompare(b, "fi"));
  return names.slice(0, opts.max);
}

/** Whether the repo has an `origin` remote. A linked worktree (`.git` is a file) keeps its config elsewhere: assumed yes. */
async function hasOrigin(folder: string): Promise<boolean> {
  try {
    const config = await readFile(join(folder, ".git", "config"), "utf8");
    return /^\s*\[remote "origin"\]/m.test(config);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOTDIR";
  }
}

/** A repo has `.git`: a folder, or a file in a worktree. */
async function entry(path: string, name: string): Promise<FolderEntry> {
  const isRepo = await stat(join(path, ".git")).then(
    () => true,
    () => false,
  );
  if (!isRepo) return { name, path, is_repo: false, branch: null };
  return { name, path, is_repo: true, branch: await branchOf(path), remote: await hasOrigin(path) };
}

/**
 * Lists the folders in `path` (empty: the home folder), each with its own
 * subfolders. Throws "Kansio ei ole kotikansiossa" or "Kansiota ei löydy".
 */
export async function listFolders(home: string, path: string, options: Options = {}): Promise<FolderListing> {
  const opts: Required<Options> = {
    deadlineMs: options.deadlineMs ?? 2000,
    max: options.max ?? 500,
    skip: [...SKIP, ...(options.skip ?? [])],
  };
  const deadline = Date.now() + opts.deadlineMs;
  const root = await realpath(home);
  // The folder to list follows the same rules as its subfolders: absolute, not hidden, not skipped.
  if (path && !isAbsolute(path)) throw new Error(OUTSIDE);
  let target: string;
  try {
    target = await realpath(path || root);
  } catch {
    if (!inside(root, path)) throw new Error(OUTSIDE);
    throw new Error(MISSING);
  }
  if (!inside(root, target)) throw new Error(OUTSIDE);
  const below = relative(root, target).split("/").filter(Boolean);
  if (below.some((part) => part.startsWith(".") || opts.skip.includes(part))) throw new Error(OUTSIDE);
  if (!(await stat(target)).isDirectory()) throw new Error(MISSING);

  const folders: FolderEntry[] = [];
  for (const name of await subfolders(root, target, opts, deadline)) {
    if (target === root && PROTECTED.includes(name)) {
      // Looking inside would make macOS ask the user (or deny) for the background runner: only when opened.
      folders.push({ name, path: join(target, name), is_repo: false, branch: null, folders: [] });
      continue;
    }
    const child = await entry(join(target, name), name);
    child.folders = [];
    if (Date.now() < deadline) {
      try {
        const grand = await realpath(child.path);
        for (const inner of await subfolders(root, grand, opts, deadline)) {
          child.folders.push(await entry(join(child.path, inner), inner));
        }
      } catch {
        // Unreadable: listed without its subfolders.
      }
    }
    folders.push(child);
  }
  const isRepo = await stat(join(target, ".git")).then(
    () => true,
    () => false,
  );
  return { home: root, path: target, parent: target === root ? null : dirname(target), is_repo: isRepo, folders };
}
