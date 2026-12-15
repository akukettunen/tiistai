/** Folder listings the runner sends to the app's folder picker. */
import { REPO_DEFAULTS, type RepoSettings } from "./claude";

export type FolderEntry = {
  name: string;
  /** Absolute path on the Mac. */
  path: string;
  /** The folder contains `.git`. */
  is_repo: boolean;
  /** Branch from `.git/HEAD` (a short sha when detached), null when unknown. */
  branch: string | null;
  /** The branch the repo deploys from, as found on origin; null when unknown. */
  deploy_branch?: string | null;
  /** origin's address: two checkouts of one repo share it. */
  origin?: string;
  /** Repos only: whether it has an `origin` to push to. */
  remote?: boolean;
  /** The folder's own subfolders, prefetched one level down. */
  folders?: FolderEntry[];
};

export type FolderListing = {
  /** The runner's home folder: the top the picker can reach. */
  home: string;
  path: string;
  /** null at the home folder: the picker cannot go higher. */
  parent: string | null;
  /** The listed folder itself contains `.git` (older runners leave it out). */
  is_repo?: boolean;
  folders: FolderEntry[];
};

/** The path from home down to the listing, each segment clickable. */
export function breadcrumb(listing: FolderListing): { label: string; path: string }[] {
  const { home } = listing;
  const crumbs = [{ label: "~", path: home }];
  if (!listing.path.startsWith(`${home}/`)) return crumbs;
  let path = home;
  for (const part of listing.path.slice(home.length + 1).split("/").filter(Boolean)) {
    path = `${path}/${part}`;
    crumbs.push({ label: part, path });
  }
  return crumbs;
}

/** Where the picker opens: the field's folder when it is absolute, else home (""). */
export function startPath(current: string): string {
  const path = current.trim();
  return path.startsWith("/") ? path : "";
}

/** Shown when the runner does not answer in time. */
export const NO_RUNNER = "Ajuri ei vastaa — kirjoita polku käsin.";

/**
 * Only the folder the picker opened at (the field's value) falls back to home
 * when it cannot be listed; errors while browsing are shown instead.
 */
export function fallsBackToHome(o: { path: string; fromStart: boolean; error: string }): boolean {
  return o.fromStart && o.path !== "" && o.error !== NO_RUNNER;
}

/**
 * The repos inside a picked folder, as project repo settings: what was set
 * for a repo before stays; a new one deploys from the branch found on origin
 * (else its checked-out branch) and is on when it has an origin to push to and
 * is not a second checkout of a repo already listed. No repos inside: [] (the folder is the repo).
 */
export function reposFromListing(listing: FolderListing, existing: RepoSettings[]): RepoSettings[] {
  if (listing.is_repo) return [];
  const seen = new Set<string>();
  return listing.folders
    .filter((f) => f.is_repo)
    .map((f) => {
      const copy = f.origin !== undefined && seen.has(f.origin);
      if (f.origin !== undefined) seen.add(f.origin);
      const local = f.branch && !/^[0-9a-f]{7}$/.test(f.branch) ? f.branch : null;
      return (
        existing.find((r) => r.name === f.name) ?? {
          ...REPO_DEFAULTS,
          name: f.name,
          base_branch: f.deploy_branch ?? local ?? REPO_DEFAULTS.base_branch,
          enabled: f.remote !== false && !copy,
        }
      );
    });
}
