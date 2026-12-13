/**
 * Some (social media publishing): the rules shared by the page, the MCP tools
 * and scripts/social-sync.ts. No imports with the "@/" alias, so Node can run
 * this file directly from the sync script.
 */

export const SOCIAL_BUCKET = "social-media";
export const MAX_SOCIAL_FILE_BYTES = 50 * 1024 * 1024;

export type ResourceKind = "post" | "video";
export type Variant = "instagram" | "tiktok" | "video";

export type SocialResource = {
  id: string;
  owner_id: string;
  slug: string;
  title: string;
  note: string;
  kind: ResourceKind;
  position: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SocialFile = {
  id: string;
  owner_id: string;
  resource_id: string;
  slide: number;
  variant: Variant;
  storage_path: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  created_at: string;
  updated_at: string;
};

export type SocialPlatform = {
  id: string;
  owner_id: string;
  name: string;
  variant: Variant | null;
  position: number;
};

export type SocialPost = {
  id: string;
  owner_id: string;
  resource_id: string;
  planned_on: string | null;
  caption: string;
  created_at: string;
  updated_at: string;
};

export type SocialTarget = {
  id: string;
  owner_id: string;
  post_id: string;
  platform_id: string;
  posted_on: string | null;
  url: string;
};

export const KINDS: { id: ResourceKind; label: string }[] = [
  { id: "post", label: "Kuvajulkaisu" },
  { id: "video", label: "Video" },
];

export const VARIANTS: Record<Variant, { label: string; short: string; width: number; height: number; format: string }> = {
  instagram: { label: "Instagram 4:5", short: "IG 4:5", width: 1080, height: 1350, format: "PNG/JPEG" },
  tiktok: { label: "TikTok 9:16", short: "TikTok 9:16", width: 1080, height: 1920, format: "PNG/JPEG" },
  video: { label: "Video 9:16", short: "Video", width: 1080, height: 1920, format: "MP4" },
};

/** "Video", "Kuva" or "Karuselli, 4 kuvaa". */
export function kindLabel(kind: ResourceKind, slides: number): string {
  if (kind === "video") return "Video";
  return slides > 1 ? `Karuselli, ${slides} kuvaa` : "Kuva";
}

/** Variants a kind of resource has, in display order. */
export function variantsFor(kind: ResourceKind): Variant[] {
  return kind === "video" ? ["video"] : ["instagram", "tiktok"];
}

/** Platforms every user starts with. */
export const DEFAULT_PLATFORMS: { name: string; variant: Variant | null }[] = [
  { name: "Instagram-syöte", variant: "instagram" },
  { name: "Instagram Reels", variant: "video" },
  { name: "TikTok", variant: "tiktok" },
];

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

export function contentTypeFor(fileName: string): string | null {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  const found = Object.entries(EXTENSIONS).find(([, e]) => e === ext || (ext === "jpeg" && e === "jpg"));
  return found ? found[0] : null;
}

/** Why this file cannot be added, in words for the user; null when it can. */
export function socialFileProblem(file: { type: string; size: number; name: string }): string | null {
  if (!(file.type in EXTENSIONS)) return `${file.name}: vain PNG-, JPEG-, WebP-, MP4- tai MOV-tiedosto käy.`;
  if (file.size > MAX_SOCIAL_FILE_BYTES) return `${file.name}: tiedosto on liian suuri (enintään 50 Mt).`;
  return null;
}

/** The size a file of these dimensions is meant for; null when it matches none. */
export function guessVariant(type: string, width: number | null, height: number | null): Variant | null {
  if (type.startsWith("video/")) return "video";
  if (!width || !height) return null;
  const ratio = width / height;
  if (Math.abs(ratio - 4 / 5) < 0.02) return "instagram";
  if (Math.abs(ratio - 9 / 16) < 0.02) return "tiktok";
  return null;
}

/** A warning when the file's size does not match its variant; null when it does or is unknown. */
export function sizeWarning(variant: Variant, width: number | null, height: number | null): string | null {
  if (!width || !height) return null;
  const want = VARIANTS[variant];
  if (width === want.width && height === want.height) return null;
  return `Koko on ${width}×${height}, ${want.label} on ${want.width}×${want.height}.`;
}

/** "korkein-syötto 4 (2).PNG" → "korkein-syotto-4-2". */
export function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,4}$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return slug || "julkaisu";
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,79}$/.test(slug);
}

/**
 * Storage path for a file. The content hash is in the name, so a changed
 * file always has a new URL and a phone never shows an old cached copy. The
 * nonce makes every upload's path its own, so two slots (or a reordered
 * carousel) never fight over one path.
 */
export function socialFilePath(
  ownerId: string,
  resourceId: string,
  stem: string,
  sha256: string,
  type: string,
  nonce: string,
): string {
  return `${ownerId}/${resourceId}/${slugify(stem)}-${sha256.slice(0, 12)}-${nonce}.${EXTENSIONS[type] ?? "bin"}`;
}

/**
 * The name a downloaded file is saved under: says what it is, e.g.
 * "korkein-syotto-4-kuva-2-ig-4x5.png" or "ulkopeli-oulu-video.mp4".
 */
export function downloadName(
  slug: string,
  file: Pick<SocialFile, "slide" | "variant" | "content_type">,
  slideCount: number,
): string {
  const ext = EXTENSIONS[file.content_type] ?? "bin";
  const slide = slideCount > 1 ? `-kuva-${file.slide + 1}` : "";
  const variant = file.variant === "instagram" ? "-ig-4x5" : file.variant === "tiktok" ? "-tiktok-9x16" : "-video";
  return `${slug}${slide}${variant}.${ext}`;
}

/** What a file shows, for its label: "Kuva 2/4 · Instagram 4:5 · 1080×1350 · 190 kt". */
export function fileLabel(file: Pick<SocialFile, "slide" | "variant" | "width" | "height" | "size_bytes">, slideCount: number): string {
  const parts: string[] = [];
  if (slideCount > 1) parts.push(`Kuva ${file.slide + 1}/${slideCount}`);
  parts.push(VARIANTS[file.variant].label);
  if (file.width && file.height) parts.push(`${file.width}×${file.height}`);
  parts.push(formatBytes(file.size_bytes));
  return parts.join(" · ");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} kt`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} Mt`;
}

/** Number of carousel slides (0 for a resource with no files). */
export function slideCount(files: Pick<SocialFile, "slide">[]): number {
  return files.length === 0 ? 0 : Math.max(...files.map((f) => f.slide)) + 1;
}

/** Files grouped by slide in order; each slide's files in variant order. */
export function slidesOf<T extends Pick<SocialFile, "slide" | "variant">>(files: T[]): T[][] {
  const count = slideCount(files);
  const order: Variant[] = ["instagram", "tiktok", "video"];
  return Array.from({ length: count }, (_, slide) =>
    files.filter((f) => f.slide === slide).sort((a, b) => order.indexOf(a.variant) - order.indexOf(b.variant)),
  );
}

/** Files of one variant in carousel order: what "Tallenna kaikki" saves. */
export function filesInPostingOrder<T extends Pick<SocialFile, "slide" | "variant">>(files: T[], variant: Variant): T[] {
  return files.filter((f) => f.variant === variant).sort((a, b) => a.slide - b.slide);
}

/**
 * New slide numbers after moving slide `from` one step in `direction`.
 * Returns a map old slide → new slide for the slides that change.
 */
export function moveSlide(count: number, from: number, direction: -1 | 1): Map<number, number> {
  const to = from + direction;
  if (from < 0 || from >= count || to < 0 || to >= count) return new Map();
  return new Map([
    [from, to],
    [to, from],
  ]);
}

/** Slide numbers after removing one slide: later slides shift down. */
export function slidesAfterRemoving(count: number, removed: number): Map<number, number> {
  const changes = new Map<number, number>();
  for (let slide = removed + 1; slide < count; slide += 1) changes.set(slide, slide - 1);
  return changes;
}

// ---------------------------------------------------------------------------
// Planning and posted status
// ---------------------------------------------------------------------------

export type TargetState = "posted" | "today" | "late" | "planned" | "unscheduled";

export const TARGET_STATE_LABEL: Record<TargetState, string> = {
  posted: "Julkaistu",
  today: "Tänään",
  late: "Myöhässä",
  planned: "Suunniteltu",
  unscheduled: "Ei päivää",
};

export function targetState(
  target: Pick<SocialTarget, "posted_on">,
  plannedOn: string | null,
  today: string,
): TargetState {
  if (target.posted_on) return "posted";
  if (!plannedOn) return "unscheduled";
  if (plannedOn === today) return "today";
  return plannedOn < today ? "late" : "planned";
}

export type PostState = TargetState | "partial" | "no_targets";

/** One word for a whole post: all posted, some posted, or the state of the planned date. */
export function postState(
  post: Pick<SocialPost, "planned_on">,
  targets: Pick<SocialTarget, "posted_on">[],
  today: string,
): PostState {
  if (targets.length === 0) return "no_targets";
  const posted = targets.filter((t) => t.posted_on).length;
  if (posted === targets.length) return "posted";
  if (posted > 0) return "partial";
  return targetState({ posted_on: null }, post.planned_on, today);
}

export const POST_STATE_LABEL: Record<PostState, string> = {
  ...TARGET_STATE_LABEL,
  partial: "Osittain julkaistu",
  no_targets: "Ei kanavia",
};

/** Posts in plan order: dated first by date, then undated by creation. */
export function sortPosts<T extends Pick<SocialPost, "planned_on" | "created_at">>(posts: T[]): T[] {
  return [...posts].sort((a, b) => {
    if (a.planned_on && b.planned_on) return a.planned_on.localeCompare(b.planned_on) || a.created_at.localeCompare(b.created_at);
    if (a.planned_on) return -1;
    if (b.planned_on) return 1;
    return a.created_at.localeCompare(b.created_at);
  });
}

/** Monday (YYYY-MM-DD) of the week a date falls in. */
export function mondayOf(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ["su", "ma", "ti", "ke", "to", "pe", "la"];

/** "ma 14.12." */
export function dayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}.${d.getUTCMonth() + 1}.`;
}

/** ISO week number. */
export function isoWeek(date: string): number {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

/** Per resource: platform names it is already posted on. Used in the library. */
export function postedPlatformsByResource(
  posts: Pick<SocialPost, "id" | "resource_id">[],
  targets: Pick<SocialTarget, "post_id" | "platform_id" | "posted_on">[],
  platforms: Pick<SocialPlatform, "id" | "name">[],
): Map<string, string[]> {
  const resourceOfPost = new Map(posts.map((p) => [p.id, p.resource_id]));
  const nameOf = new Map(platforms.map((p) => [p.id, p.name]));
  const result = new Map<string, string[]>();
  for (const target of targets) {
    if (!target.posted_on) continue;
    const resource = resourceOfPost.get(target.post_id);
    const name = nameOf.get(target.platform_id);
    if (!resource || !name) continue;
    const list = result.get(resource) ?? [];
    if (!list.includes(name)) list.push(name);
    result.set(resource, list);
  }
  return result;
}
