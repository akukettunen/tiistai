"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  guessVariant,
  isValidSlug,
  slideCount,
  slidesAfterRemoving,
  slugify,
  type ResourceKind,
  type SocialFile,
  type SocialPlatform,
  type SocialPost,
  type SocialResource,
  type SocialTarget,
  type Variant,
} from "@/lib/social";
import { dimensionsOf, removeStoredFiles, uploadSocialFile } from "./media";

export type SomeData = {
  resources: SocialResource[];
  files: SocialFile[];
  platforms: SocialPlatform[];
  posts: SocialPost[];
  targets: SocialTarget[];
};

export type PostDraft = {
  id?: string;
  resource_id: string;
  planned_on: string | null;
  caption: string;
  /** platform id → posted date (null = not posted yet) and link. */
  targets: Record<string, { posted_on: string | null; url: string }>;
};

/** Thrown errors carry a message meant for the user. */
function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

/** All reads and writes of the Some page. Every write goes through RLS as the signed-in user. */
export function useSomeData(ownerId: string, initial: SomeData, today: string) {
  const supabase = useMemo(() => createClient(), []);
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run<T>(label: string | null, work: () => Promise<T>): Promise<T | undefined> {
    setError(null);
    if (label) setBusy(label);
    try {
      return await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Jokin meni pieleen.");
      return undefined;
    } finally {
      if (label) setBusy(null);
    }
  }

  const replaceFile = (row: SocialFile) =>
    setData((d) => ({ ...d, files: [...d.files.filter((f) => f.id !== row.id), row] }));

  function uniqueSlug(base: string, exceptId?: string) {
    const taken = new Set(data.resources.filter((r) => r.id !== exceptId).map((r) => r.slug));
    let slug = slugify(base);
    for (let n = 2; taken.has(slug); n += 1) slug = `${slugify(base).slice(0, 75)}-${n}`;
    return slug;
  }

  // -------------------------------------------------------------------------
  // Files
  // -------------------------------------------------------------------------

  /** Puts a file in a slide's slot, replacing what was there (the old copy is removed from storage). */
  async function putFileRaw(resource: SocialResource, slide: number, variant: Variant, file: File) {
    const uploaded = await uploadSocialFile(ownerId, resource.id, `${resource.slug}-${slide + 1}-${variant}`, file);
    if ("error" in uploaded) throw new Error(uploaded.error);
    const existing = check(
      await supabase
        .from("social_resource_files")
        .select("*")
        .eq("resource_id", resource.id)
        .eq("slide", slide)
        .eq("variant", variant)
        .maybeSingle(),
    ) as SocialFile | null;
    if (existing) {
      const row = check(
        await supabase.from("social_resource_files").update(uploaded).eq("id", existing.id).select("*").single(),
      ) as SocialFile;
      replaceFile(row);
      // Paths are per resource, slide and size, so the old copy is used nowhere else.
      if (existing.storage_path !== row.storage_path) await removeStoredFiles([existing.storage_path]);
      return row;
    }
    const row = check(
      await supabase
        .from("social_resource_files")
        .insert({ ...uploaded, owner_id: ownerId, resource_id: resource.id, slide, variant })
        .select("*")
        .single(),
    ) as SocialFile;
    replaceFile(row);
    return row;
  }

  async function putFile(resource: SocialResource, slide: number, variant: Variant, file: File) {
    return run(`Ladataan ${file.name}…`, () => putFileRaw(resource, slide, variant, file));
  }

  /**
   * Adds files as new slides. Files are taken in name order; each one goes to
   * the size its dimensions match (4:5 → Instagram, 9:16 → TikTok, video →
   * video), so picking four 4:5 and four 9:16 images makes four slides with
   * both sizes.
   */
  async function addFiles(resource: SocialResource, picked: File[]) {
    return run("Ladataan tiedostoja…", async () => {
      const sorted = [...picked].sort((a, b) => a.name.localeCompare(b.name, "fi", { numeric: true }));
      const start = slideCount(data.files.filter((f) => f.resource_id === resource.id));
      const next: Record<Variant, number> = { instagram: start, tiktok: start, video: start };
      let done = 0;
      for (const file of sorted) {
        const dims = await dimensionsOf(file);
        const variant: Variant =
          resource.kind === "video" ? "video" : (guessVariant(file.type, dims.width, dims.height) ?? "instagram");
        const slide = resource.kind === "video" ? 0 : next[variant]++;
        setBusy(`Ladataan ${++done}/${sorted.length}: ${file.name}`);
        await putFileRaw(resource, slide, variant, file);
      }
    });
  }

  async function removeFile(file: SocialFile) {
    return run(null, async () => {
      check(await supabase.from("social_resource_files").delete().eq("id", file.id));
      setData((d) => ({ ...d, files: d.files.filter((f) => f.id !== file.id) }));
      await removeStoredFiles([file.storage_path]);
    });
  }

  async function setSlide(fileIds: string[], slide: number) {
    if (fileIds.length === 0) return [];
    return check(
      await supabase.from("social_resource_files").update({ slide }).in("id", fileIds).select("*"),
    ) as SocialFile[];
  }

  /** Swaps a slide with its neighbour. Goes through a parking number because (slide, size) is unique. */
  async function moveSlide(resource: SocialResource, slide: number, direction: -1 | 1) {
    const files = data.files.filter((f) => f.resource_id === resource.id);
    const other = slide + direction;
    if (other < 0 || other >= slideCount(files)) return;
    return run(null, async () => {
      const a = files.filter((f) => f.slide === slide).map((f) => f.id);
      const b = files.filter((f) => f.slide === other).map((f) => f.id);
      await setSlide(a, 100000);
      const movedB = await setSlide(b, slide);
      const movedA = await setSlide(a, other);
      for (const row of [...movedA, ...movedB]) replaceFile(row);
    });
  }

  async function removeSlide(resource: SocialResource, slide: number) {
    const files = data.files.filter((f) => f.resource_id === resource.id);
    const gone = files.filter((f) => f.slide === slide);
    return run(null, async () => {
      check(await supabase.from("social_resource_files").delete().in("id", gone.map((f) => f.id)));
      setData((d) => ({ ...d, files: d.files.filter((f) => !gone.some((g) => g.id === f.id)) }));
      for (const [from, to] of slidesAfterRemoving(slideCount(files), slide)) {
        const moved = await setSlide(files.filter((f) => f.slide === from).map((f) => f.id), to);
        for (const row of moved) replaceFile(row);
      }
      await removeStoredFiles(gone.map((f) => f.storage_path));
    });
  }

  // -------------------------------------------------------------------------
  // Resources
  // -------------------------------------------------------------------------

  async function createResource(input: { title: string; note: string; kind: ResourceKind }, files: File[]) {
    const resource = await run("Luodaan…", async () => {
      const position = Math.max(-1, ...data.resources.map((r) => r.position)) + 1;
      const row = check(
        await supabase
          .from("social_resources")
          .insert({ ...input, slug: uniqueSlug(input.title), position, owner_id: ownerId })
          .select("*")
          .single(),
      ) as SocialResource;
      setData((d) => ({ ...d, resources: [...d.resources, row] }));
      return row;
    });
    if (resource && files.length) await addFiles(resource, files);
    return resource;
  }

  async function updateResource(id: string, patch: Partial<Pick<SocialResource, "title" | "note" | "slug" | "kind" | "archived_at">>) {
    if (patch.slug !== undefined && !isValidSlug(patch.slug)) {
      setError("Tunnisteessa saa olla vain pieniä kirjaimia a–z, numeroita ja viivoja.");
      return;
    }
    return run(null, async () => {
      const row = check(
        await supabase.from("social_resources").update(patch).eq("id", id).select("*").single(),
      ) as SocialResource;
      setData((d) => ({ ...d, resources: d.resources.map((r) => (r.id === id ? row : r)) }));
    });
  }

  async function deleteResource(resource: SocialResource) {
    return run(null, async () => {
      const paths = data.files.filter((f) => f.resource_id === resource.id).map((f) => f.storage_path);
      check(await supabase.from("social_resources").delete().eq("id", resource.id));
      setData((d) => {
        const postIds = new Set(d.posts.filter((p) => p.resource_id === resource.id).map((p) => p.id));
        return {
          ...d,
          resources: d.resources.filter((r) => r.id !== resource.id),
          files: d.files.filter((f) => f.resource_id !== resource.id),
          posts: d.posts.filter((p) => !postIds.has(p.id)),
          targets: d.targets.filter((t) => !postIds.has(t.post_id)),
        };
      });
      await removeStoredFiles(paths);
    });
  }

  // -------------------------------------------------------------------------
  // Platforms
  // -------------------------------------------------------------------------

  async function addPlatform(name: string, variant: Variant | null) {
    return run(null, async () => {
      const position = Math.max(-1, ...data.platforms.map((p) => p.position)) + 1;
      const row = check(
        await supabase
          .from("social_platforms")
          .insert({ name: name.trim(), variant, position, owner_id: ownerId })
          .select("*")
          .single(),
      ) as SocialPlatform;
      setData((d) => ({ ...d, platforms: [...d.platforms, row] }));
    });
  }

  async function updatePlatform(id: string, patch: Partial<Pick<SocialPlatform, "name" | "variant">>) {
    return run(null, async () => {
      const row = check(
        await supabase.from("social_platforms").update(patch).eq("id", id).select("*").single(),
      ) as SocialPlatform;
      setData((d) => ({ ...d, platforms: d.platforms.map((p) => (p.id === id ? row : p)) }));
    });
  }

  async function removePlatform(id: string) {
    return run(null, async () => {
      check(await supabase.from("social_platforms").delete().eq("id", id));
      setData((d) => ({
        ...d,
        platforms: d.platforms.filter((p) => p.id !== id),
        targets: d.targets.filter((t) => t.platform_id !== id),
      }));
    });
  }

  // -------------------------------------------------------------------------
  // Posts
  // -------------------------------------------------------------------------

  async function savePost(draft: PostDraft) {
    return run("Tallennetaan…", async () => {
      const fields = { resource_id: draft.resource_id, planned_on: draft.planned_on, caption: draft.caption };
      const post = (
        draft.id
          ? check(await supabase.from("social_posts").update(fields).eq("id", draft.id).select("*").single())
          : check(await supabase.from("social_posts").insert({ ...fields, owner_id: ownerId }).select("*").single())
      ) as SocialPost;

      const before = data.targets.filter((t) => t.post_id === post.id);
      const wanted = Object.entries(draft.targets);
      const gone = before.filter((t) => !(t.platform_id in draft.targets));
      if (gone.length) check(await supabase.from("social_post_targets").delete().in("id", gone.map((t) => t.id)));
      const rows = wanted.length
        ? (check(
            await supabase
              .from("social_post_targets")
              .upsert(
                wanted.map(([platform_id, t]) => ({
                  owner_id: ownerId,
                  post_id: post.id,
                  platform_id,
                  posted_on: t.posted_on,
                  url: t.url.trim(),
                })),
                { onConflict: "post_id,platform_id" },
              )
              .select("*"),
          ) as SocialTarget[])
        : [];
      setData((d) => ({
        ...d,
        posts: [...d.posts.filter((p) => p.id !== post.id), post],
        targets: [...d.targets.filter((t) => t.post_id !== post.id), ...rows],
      }));
      return post;
    });
  }

  async function setPosted(target: SocialTarget, postedOn: string | null) {
    return run(null, async () => {
      const row = check(
        await supabase.from("social_post_targets").update({ posted_on: postedOn }).eq("id", target.id).select("*").single(),
      ) as SocialTarget;
      setData((d) => ({ ...d, targets: d.targets.map((t) => (t.id === row.id ? row : t)) }));
    });
  }

  async function deletePost(id: string) {
    return run(null, async () => {
      check(await supabase.from("social_posts").delete().eq("id", id));
      setData((d) => ({
        ...d,
        posts: d.posts.filter((p) => p.id !== id),
        targets: d.targets.filter((t) => t.post_id !== id),
      }));
    });
  }

  return {
    data,
    today,
    error,
    setError,
    busy,
    putFile,
    addFiles,
    removeFile,
    moveSlide,
    removeSlide,
    createResource,
    updateResource,
    deleteResource,
    addPlatform,
    updatePlatform,
    removePlatform,
    savePost,
    setPosted,
    deletePost,
  };
}

export type SomeStore = ReturnType<typeof useSomeData>;
