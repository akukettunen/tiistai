/** Folder listings the runner sends to the app's folder picker. */

export type FolderEntry = {
  name: string;
  /** Absolute path on the Mac. */
  path: string;
  /** The folder contains `.git`. */
  is_repo: boolean;
  /** Branch from `.git/HEAD` (a short sha when detached), null when unknown. */
  branch: string | null;
  /** The folder's own subfolders, prefetched one level down. */
  folders?: FolderEntry[];
};

export type FolderListing = {
  /** The runner's home folder: the top the picker can reach. */
  home: string;
  path: string;
  /** null at the home folder: the picker cannot go higher. */
  parent: string | null;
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
