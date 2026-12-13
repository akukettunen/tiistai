"use client";

import { useEffect, useState } from "react";
import { Check, Download, Loader2, Share } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { SOCIAL_BUCKET, socialFilePath, socialFileProblem, type SocialFile } from "@/lib/social";

/**
 * Signed URLs for the private bucket. Paths carry the file's content hash, so
 * a URL is only ever reused for the very same bytes: nothing stale can show.
 */
const SIGNED_FOR_SECONDS = 6 * 60 * 60;
const signed = new Map<string, { url: string | null; at: number }>();
const pending = new Map<string, Promise<void>>();

async function signPaths(paths: string[]): Promise<void> {
  const fresh = Date.now() - (SIGNED_FOR_SECONDS - 600) * 1000;
  const missing = paths.filter((p) => !signed.has(p) || signed.get(p)!.at < fresh);
  if (missing.length === 0) return;
  const key = missing.join("|");
  let job = pending.get(key);
  if (!job) {
    job = createClient()
      .storage.from(SOCIAL_BUCKET)
      .createSignedUrls(missing, SIGNED_FOR_SECONDS)
      .then(({ data }) => {
        const at = Date.now();
        for (const path of missing) signed.set(path, { url: null, at });
        for (const row of data ?? []) if (row.path) signed.set(row.path, { url: row.signedUrl || null, at });
      })
      .catch(() => undefined)
      .finally(() => pending.delete(key));
    pending.set(key, job);
  }
  await job;
}

/** Signed URLs for these paths; a path maps to undefined while loading, null when it failed. */
export function useSignedUrls(paths: string[]): Record<string, string | null | undefined> {
  const key = paths.join("|");
  // The URLs live in state (not read from the module cache during render),
  // so the React Compiler's memoisation can never hold on to a stale result.
  const [state, setState] = useState<{ key: string; urls: Record<string, string | null> } | null>(null);
  useEffect(() => {
    let live = true;
    const list = key ? key.split("|") : [];
    void signPaths(list).then(() => {
      if (live) setState({ key, urls: Object.fromEntries(list.map((p) => [p, signed.get(p)?.url ?? null])) });
    });
    return () => {
      live = false;
    };
  }, [key]);
  return state?.key === key ? state.urls : {};
}

export function useSignedUrl(path: string | null): string | null | undefined {
  return useSignedUrls(path ? [path] : [])[path ?? ""];
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export type FileFacts = {
  sha256: string;
  width: number | null;
  height: number | null;
};

export async function sha256Of(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pixel size of an image or video; nulls when the browser cannot tell. */
export async function dimensionsOf(file: File): Promise<{ width: number | null; height: number | null }> {
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith("video/")) {
      return await new Promise((resolve) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.onloadedmetadata = () => resolve({ width: video.videoWidth || null, height: video.videoHeight || null });
        video.onerror = () => resolve({ width: null, height: null });
        video.src = url;
      });
    }
    return await new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth || null, height: image.naturalHeight || null });
      image.onerror = () => resolve({ width: null, height: null });
      image.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export type UploadedFile = Pick<
  SocialFile,
  "storage_path" | "file_name" | "content_type" | "size_bytes" | "sha256" | "width" | "height"
>;

/** Uploads a file as-is (no recompression) under a content-hashed path; returns the row fields. */
export async function uploadSocialFile(
  ownerId: string,
  resourceId: string,
  stem: string,
  file: File,
): Promise<UploadedFile | { error: string }> {
  const problem = socialFileProblem(file);
  if (problem) return { error: problem };
  const [sha256, dims] = await Promise.all([sha256Of(file), dimensionsOf(file)]);
  const path = socialFilePath(ownerId, resourceId, stem, sha256, file.type, crypto.randomUUID().slice(0, 8));
  const { error } = await createClient()
    .storage.from(SOCIAL_BUCKET)
    // The path changes with the content, so the file may be cached for a year.
    .upload(path, file, { contentType: file.type, cacheControl: "31536000", upsert: false });
  if (error) {
    return { error: `${file.name}: lataus epäonnistui (${error.message}).` };
  }
  return {
    storage_path: path,
    file_name: file.name.slice(0, 200),
    content_type: file.type,
    size_bytes: file.size,
    sha256,
    ...dims,
  };
}

export async function removeStoredFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await createClient().storage.from(SOCIAL_BUCKET).remove(paths).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Save to phone
// ---------------------------------------------------------------------------

export type SaveItem = { path: string; name: string; type: string };

/** Original bytes of a stored file; fetched once per page load. */
const blobs = new Map<string, Promise<Blob>>();

function blobOf(path: string): Promise<Blob> {
  let blob = blobs.get(path);
  if (!blob) {
    blob = createClient()
      .storage.from(SOCIAL_BUCKET)
      .download(path)
      .then(({ data, error }) => {
        if (error || !data) throw new Error(error?.message ?? "Tiedostoa ei löytynyt.");
        return data;
      });
    blob.catch(() => blobs.delete(path));
    blobs.set(path, blob);
  }
  return blob;
}

function canShareFiles(files: File[]): boolean {
  return typeof navigator !== "undefined" && !!navigator.canShare && navigator.canShare({ files });
}

async function downloadLink(item: SaveItem) {
  // Signed URL that tells the browser to save the file under its own name.
  const { data, error } = await createClient()
    .storage.from(SOCIAL_BUCKET)
    .createSignedUrl(item.path, 600, { download: item.name });
  if (error || !data) throw new Error(error?.message ?? "Latauslinkki epäonnistui.");
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.download = item.name;
  document.body.append(a);
  a.click();
  a.remove();
}

type SaveState = "idle" | "loading" | "ready" | "done" | "error";

/**
 * Saves files to the phone: the share sheet ("Tallenna kuva / video" to
 * Photos) when the browser can share files, otherwise a plain download. The
 * file is the original upload, byte for byte. A share needs a fresh tap, so
 * when fetching a large file takes too long the button asks for a second tap.
 */
export function SaveButton({
  items,
  label,
  compact = false,
}: {
  items: SaveItem[];
  label: string;
  compact?: boolean;
}) {
  const [state, setState] = useState<SaveState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [ready, setReady] = useState<File[] | null>(null);

  async function share(files: File[]) {
    try {
      await navigator.share({ files });
      setState("done");
      setReady(null);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return setState("idle");
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setReady(files);
        return setState("ready");
      }
      throw error;
    }
  }

  async function save() {
    setMessage(null);
    try {
      if (ready) return await share(ready);
      setState("loading");
      const files = await Promise.all(
        items.map(async (item) => new File([await blobOf(item.path)], item.name, { type: item.type })),
      );
      if (canShareFiles(files)) return await share(files);
      for (const item of items) await downloadLink(item);
      setState("done");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Tallennus epäonnistui.");
    }
  }

  const icon =
    state === "loading" ? (
      <Loader2 size={15} className="animate-spin" />
    ) : state === "done" ? (
      <Check size={15} />
    ) : state === "ready" ? (
      <Share size={15} />
    ) : (
      <Download size={15} />
    );
  const text = state === "loading" ? "Haetaan…" : state === "ready" ? "Valmis – napauta tallentaaksesi" : label;

  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        onClick={() => void save()}
        disabled={state === "loading" || items.length === 0}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold ${
          state === "ready"
            ? "bg-[#10b981] text-white"
            : "bg-[#6c63ff] text-white hover:bg-[#5b52e6] disabled:opacity-50"
        } ${compact ? "h-8 px-2.5 text-xs" : "h-10 px-3.5 text-sm"}`}
      >
        {icon}
        {text}
      </button>
      {message && (
        <span role="alert" className="mt-1 text-xs text-[#c62f3a]">
          {message}
        </span>
      )}
    </span>
  );
}

/** A stored image or video, shown inline. */
export function MediaPreview({
  path,
  type,
  alt,
  className = "",
}: {
  path: string;
  type: string;
  alt: string;
  className?: string;
}) {
  const url = useSignedUrl(path);
  if (url === undefined) return <div className={`animate-pulse bg-[#efeff4] ${className}`} aria-label="Ladataan" />;
  if (url === null)
    return (
      <div className={`grid place-items-center bg-[#fdecee] text-xs text-[#c62f3a] ${className}`}>Ei saatavilla</div>
    );
  if (type.startsWith("video/"))
    return <video src={url} controls playsInline preload="metadata" className={`bg-black ${className}`} aria-label={alt} />;
  // eslint-disable-next-line @next/next/no-img-element -- signed URL from a private bucket, shown as uploaded
  return <img src={url} alt={alt} loading="lazy" className={`bg-[#efeff4] object-contain ${className}`} />;
}
