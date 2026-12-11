/**
 * Images in a ticket's description. The file lives in a private storage
 * bucket under its owner's folder; the description holds a `ticketImage`
 * node with the file's path, never a URL (signed URLs expire).
 */

export const TICKET_IMAGE_BUCKET = "ticket-images";
export const TICKET_IMAGE_NODE = "ticketImage";
export const MAX_TICKET_IMAGE_BYTES = 10 * 1024 * 1024;

/** What a browser can show inline; SVG is left out because it can carry scripts. */
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

type FileLike = { type: string; size: number; name: string };
type DocNode = { type?: string; attrs?: Record<string, unknown>; content?: DocNode[] };

/** Why this file cannot be attached, in words for the user; null when it can. */
export function ticketImageProblem(file: FileLike): string | null {
  if (!(file.type in EXTENSIONS)) return `${file.name}: vain PNG-, JPEG-, WebP- tai GIF-kuva käy.`;
  if (file.size > MAX_TICKET_IMAGE_BYTES) return `${file.name}: kuva on liian suuri (enintään 10 Mt).`;
  return null;
}

export function ticketImagePath(ownerId: string, id: string, type: string): string {
  return `${ownerId}/${id}.${EXTENSIONS[type] ?? "png"}`;
}

export function ticketImageNode(path: string, alt = ""): DocNode {
  return { type: TICKET_IMAGE_NODE, attrs: { path, alt } };
}

/** The document with these images added at the end; an empty document becomes just the images. */
export function docWithImages<T extends { content?: unknown[] }>(doc: T, paths: string[]): T {
  if (paths.length === 0) return doc;
  const content = ((doc.content ?? []) as DocNode[]).filter(
    (node, index, all) => !(all.length === 1 && node.type === "paragraph" && !node.content?.length),
  );
  return { ...doc, content: [...content, ...paths.map((path) => ticketImageNode(path))] };
}

/** The storage paths of every image in a document. */
export function ticketImagePaths(doc: unknown): string[] {
  const found: string[] = [];
  function walk(node: DocNode | null | undefined) {
    if (!node || typeof node !== "object") return;
    if (node.type === TICKET_IMAGE_NODE && typeof node.attrs?.path === "string") found.push(node.attrs.path);
    if (Array.isArray(node.content)) node.content.forEach(walk);
  }
  walk(doc as DocNode);
  return found;
}
