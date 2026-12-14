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
  path: string;
  /** null at the home folder: the picker cannot go higher. */
  parent: string | null;
  folders: FolderEntry[];
};
