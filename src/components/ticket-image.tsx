"use client";

import { Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  TICKET_IMAGE_BUCKET,
  TICKET_IMAGE_NODE,
  ticketImagePath,
  ticketImageProblem,
} from "@/lib/ticket-images";

/** Signed URLs last an hour; a path is signed once per page load and reused. */
const SIGNED_FOR_SECONDS = 60 * 60;
const signed = new Map<string, Promise<string | null>>();

/** A URL the browser can load for an image in the private bucket; null when it is gone or not ours. */
export function ticketImageUrl(path: string): Promise<string | null> {
  let url = signed.get(path);
  if (!url) {
    url = createClient()
      .storage.from(TICKET_IMAGE_BUCKET)
      .createSignedUrl(path, SIGNED_FOR_SECONDS)
      .then(({ data }) => data?.signedUrl ?? null)
      .catch(() => null);
    signed.set(path, url);
  }
  return url;
}

export type ImageUpload = { path: string } | { error: string };

/** Uploads one image to the signed-in user's folder and returns its path, or why it failed. */
export async function uploadTicketImage(file: File): Promise<ImageUpload> {
  const problem = ticketImageProblem(file);
  if (problem) return { error: problem };
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: "Kirjaudu sisään lisätäksesi kuvan." };
  const path = ticketImagePath(auth.user.id, crypto.randomUUID(), file.type);
  const { error } = await supabase.storage
    .from(TICKET_IMAGE_BUCKET)
    .upload(path, file, { contentType: file.type, cacheControl: "3600" });
  if (error) return { error: `${file.name}: kuvan lataus epäonnistui (${error.message}).` };
  // The file is in hand, so show it at once instead of waiting for a signed URL.
  signed.set(path, Promise.resolve(URL.createObjectURL(file)));
  return { path };
}

/** Removes uploaded images that ended up in no ticket. Failures are ignored: an orphan file harms nothing. */
export async function discardTicketImages(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await createClient()
    .storage.from(TICKET_IMAGE_BUCKET)
    .remove(paths)
    .catch(() => undefined);
}

/** The image files in a drop or paste, or an empty list when it carries none. */
export function imageFilesOf(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter((file) => file.type.startsWith("image/"));
}

export function useTicketImageUrl(path: string | null): string | null | undefined {
  // undefined = still loading, null = could not be loaded.
  const [state, setState] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    void ticketImageUrl(path).then((url) => {
      if (live) setState({ path, url });
    });
    return () => {
      live = false;
    };
  }, [path]);
  return state && state.path === path ? state.url : undefined;
}

function TicketImageView({ node, selected }: NodeViewProps) {
  const path = typeof node.attrs.path === "string" ? node.attrs.path : null;
  const url = useTicketImageUrl(path);
  return (
    <NodeViewWrapper className="ticket-image" data-selected={selected || undefined} data-drag-handle>
      {url ? (
        // A signed URL from our own storage; next/image cannot optimise it and need not.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={typeof node.attrs.alt === "string" ? node.attrs.alt : ""} draggable={false} />
      ) : (
        <span className="ticket-image-missing">{url === undefined ? "Ladataan kuvaa…" : "Kuvaa ei löydy."}</span>
      )}
    </NodeViewWrapper>
  );
}

/** A block image stored by path. Registered in every DocEditor so a document holding one always loads. */
export const TicketImage = Node.create({
  name: TICKET_IMAGE_NODE,
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return { path: { default: null }, alt: { default: "" } };
  },
  parseHTML() {
    return [
      {
        tag: "img[data-ticket-image]",
        getAttrs: (element) => ({
          path: element.getAttribute("data-ticket-image"),
          alt: element.getAttribute("alt") ?? "",
        }),
      },
    ];
  },
  renderHTML({ node }) {
    return ["img", { "data-ticket-image": node.attrs.path, alt: node.attrs.alt }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TicketImageView);
  },
});
