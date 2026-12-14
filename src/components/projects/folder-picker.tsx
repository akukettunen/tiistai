"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronUp, Folder, GitBranch, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { NO_RUNNER, breadcrumb, fallsBackToHome, startPath, type FolderEntry, type FolderListing } from "@/lib/folders";
import { ghostButton, primaryButton } from "./ui";

const POLL_MS = 500;
const TIMEOUT_MS = 10_000;

type Answer = { listing: FolderListing } | { error: string };

/**
 * Browses the Mac's folders through the runner (runner_queries): every folder
 * opened is a live question, answered within a second or two while the runner
 * runs. A folder's prefetched subfolders show at once while its listing loads.
 */
export function FolderPicker({
  initial,
  onPick,
  onClose,
}: {
  initial: string;
  /** The picked folder, with its listing (what is inside it). */
  onPick: (path: string, listing: FolderListing) => void;
  onClose: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const cache = useRef(new Map<string, FolderListing>());
  // Each question gets a number; only the latest one's answer is shown.
  const latest = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Asks the runner for one folder's listing; null when superseded or the panel closed. */
  async function ask(path: string): Promise<Answer | null> {
    const inserted = await supabase.from("runner_queries").insert({ kind: "list_dir", path }).select("id").single();
    if (inserted.error) return { error: inserted.error.message };
    const deadline = Date.now() + TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      if (!alive.current) return null;
      const { data } = await supabase
        .from("runner_queries")
        .select("result, error, answered_at")
        .eq("id", inserted.data.id)
        .maybeSingle();
      if (data?.answered_at) return data.error ? { error: data.error } : { listing: data.result as FolderListing };
    }
    return { error: NO_RUNNER };
  }

  /** Shows `path` (cached or prefetched at once when known) and loads its full listing. */
  async function open(path: string, preview?: FolderListing, fromStart = false) {
    const turn = ++latest.current;
    const known = cache.current.get(path) ?? preview;
    if (known) setListing(known);
    setLoading(true);
    setError(null);
    const answer = await ask(path);
    if (!answer || turn !== latest.current) return;
    setLoading(false);
    if ("listing" in answer) {
      cache.current.set(answer.listing.path, answer.listing);
      if (path === "") cache.current.set("", answer.listing);
      setListing(answer.listing);
    } else if (fallsBackToHome({ path, fromStart, error: answer.error })) {
      // The field's folder is gone or outside home: start from home instead.
      void open("");
    } else {
      setError(answer.error);
    }
  }

  useEffect(() => {
    void open(startPath(initial), undefined, true);
    // Opens once, at the field's folder when the panel appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function enter(entry: FolderEntry) {
    if (!listing) return;
    void open(entry.path, {
      home: listing.home,
      path: entry.path,
      parent: listing.path,
      folders: entry.folders ?? [],
    });
  }

  return (
    <div className="mt-2 rounded-lg border border-[#e4e3eb] bg-[#fafafc]">
      <div className="flex items-center gap-1 border-b border-[#f0f0f5] px-2 py-1.5">
        <nav aria-label="Polku" className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 text-[13px]">
          {listing ? (
            breadcrumb(listing).map((crumb, i, all) => (
              <span key={crumb.path} className="flex items-center gap-0.5">
                {i > 0 && <span className="text-[#a9a7b8]">/</span>}
                <button
                  type="button"
                  className={`rounded px-1 font-mono hover:bg-[#ececf3] ${i === all.length - 1 ? "font-semibold text-[#29283a]" : "text-[#6e6c7d]"}`}
                  onClick={() => void open(crumb.path)}
                >
                  {crumb.label}
                </button>
              </span>
            ))
          ) : (
            <span className="px-1 text-[#6e6c7d]">Kansiot</span>
          )}
        </nav>
        <button
          type="button"
          className={`${ghostButton} h-7 px-2`}
          disabled={!listing?.parent}
          onClick={() => listing?.parent && void open(listing.parent)}
        >
          <ChevronUp size={14} /> Ylös
        </button>
        <button
          type="button"
          className="rounded-lg p-1 text-[#6e6c7d] hover:bg-[#ececf3]"
          onClick={onClose}
          aria-label="Sulje"
        >
          <X size={16} />
        </button>
      </div>

      <ul className="max-h-64 overflow-y-auto py-1" aria-label="Kansiot" aria-busy={loading}>
        {listing?.folders.map((entry) => (
          <li key={entry.path}>
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-[#ececf3]"
              onClick={() => enter(entry)}
            >
              <Folder size={15} className="shrink-0 text-[#8b88a0]" />
              <span className="min-w-0 truncate">{entry.name}</span>
              {entry.is_repo && (
                <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-[#6e6c7d]">
                  <GitBranch size={12} /> git
                  {entry.branch ? ` · ${entry.branch}` : ""}
                </span>
              )}
            </button>
          </li>
        ))}
        {listing && listing.folders.length === 0 && !loading && (
          <li className="px-3 py-1.5 text-sm text-[#8b88a0]">Ei alikansioita.</li>
        )}
      </ul>

      <div className="flex items-center gap-2 border-t border-[#f0f0f5] px-3 py-2">
        <span role="status" className={`min-w-0 flex-1 text-xs ${error ? "text-[#c62f3a]" : "text-[#6e6c7d]"}`}>
          {error ?? (loading ? "Haetaan…" : "")}
        </span>
        <button
          type="button"
          className={`${primaryButton} h-8`}
          disabled={!listing}
          onClick={() => listing && onPick(listing.path, listing)}
        >
          Valitse tämä kansio
        </button>
      </div>
    </div>
  );
}
