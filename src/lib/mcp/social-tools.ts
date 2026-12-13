import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { db, fetchAll, isoDate, uuid } from "@/lib/mcp/common";
import { fail, ok, throwDb } from "@/lib/mcp/result";
import { todayIso } from "@/lib/planning";
import {
  DEFAULT_PLATFORMS,
  fileLabel,
  isValidSlug,
  postState,
  slideCount,
  sortPosts,
  targetState,
  type SocialFile,
  type SocialPlatform,
  type SocialPost,
  type SocialResource,
  type SocialTarget,
} from "@/lib/social";

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

const slugInput = z.string().min(1).max(80).describe("Resource slug, e.g. korkein-syotto-4");
const platformNames = z
  .array(z.string().min(1).max(60))
  .describe('Platform names as on the Some page, e.g. ["Instagram-syöte", "TikTok"] (case-insensitive)');

/**
 * Some (social media publishing) tools. Files are added with the sync script
 * (npm run social:sync -- manifest.json), not over MCP: these tools read the
 * library and plan, edit and mark posts.
 */
export function registerSocialTools(server: McpServer, ownerId: string) {
  async function platforms(): Promise<SocialPlatform[]> {
    const { data, error } = await db().from("social_platforms").select("*").eq("owner_id", ownerId).order("position");
    throwDb(error);
    if (data?.length) return data as SocialPlatform[];
    const created = await db()
      .from("social_platforms")
      .insert(DEFAULT_PLATFORMS.map((p, position) => ({ ...p, position, owner_id: ownerId })))
      .select("*");
    throwDb(created.error);
    return (created.data ?? []) as SocialPlatform[];
  }

  async function resourceBySlug(slug: string): Promise<SocialResource> {
    const { data, error } = await db().from("social_resources").select("*").eq("owner_id", ownerId).eq("slug", slug).maybeSingle();
    throwDb(error);
    if (!data) throw new Error(`No resource with slug ${slug}. Add it with: npm run social:sync -- manifest.json`);
    return data as SocialResource;
  }

  function platformIds(all: SocialPlatform[], names: string[]): string[] {
    return names.map((name) => {
      const found = all.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
      if (!found) throw new Error(`Unknown platform "${name}". Known: ${all.map((p) => p.name).join(", ")}`);
      return found.id;
    });
  }

  server.registerTool(
    "list_social",
    {
      title: "List Some resources and plan",
      description:
        "The Some page (social media publishing): every resource (post or video) with its files, and every planned post with per-platform posted dates and state (posted / today / late / planned / unscheduled).",
      inputSchema: z.object({ include_archived: z.boolean().default(false) }).strict(),
      annotations: READ,
    },
    async ({ include_archived }) => {
      const today = todayIso();
      const [plats, resources, files, posts, targets] = await Promise.all([
        platforms(),
        fetchAll<SocialResource>((from, to) =>
          db().from("social_resources").select("*").eq("owner_id", ownerId).order("position").range(from, to) as never,
        ),
        fetchAll<SocialFile>((from, to) =>
          db().from("social_resource_files").select("*").eq("owner_id", ownerId).order("slide").range(from, to) as never,
        ),
        fetchAll<SocialPost>((from, to) =>
          db().from("social_posts").select("*").eq("owner_id", ownerId).order("planned_on").range(from, to) as never,
        ),
        fetchAll<SocialTarget>((from, to) =>
          db().from("social_post_targets").select("*").eq("owner_id", ownerId).order("id").range(from, to) as never,
        ),
      ]);
      const name = (id: string) => plats.find((p) => p.id === id)?.name ?? id;
      const slugOf = (id: string) => resources.find((r) => r.id === id)?.slug ?? id;
      return ok({
        today,
        platforms: plats.map((p) => ({ name: p.name, size: p.variant })),
        resources: resources
          .filter((r) => include_archived || !r.archived_at)
          .map((r) => {
            const own = files.filter((f) => f.resource_id === r.id);
            const count = slideCount(own);
            return {
              slug: r.slug,
              title: r.title,
              note: r.note,
              kind: r.kind,
              archived: !!r.archived_at,
              files: own.map((f) => ({ label: fileLabel(f, count), slide: f.slide + 1, size: f.variant, file_name: f.file_name, sha256: f.sha256 })),
            };
          }),
        posts: sortPosts(posts).map((p) => {
          const own = targets.filter((t) => t.post_id === p.id);
          return {
            id: p.id,
            resource: slugOf(p.resource_id),
            planned_on: p.planned_on,
            caption: p.caption,
            state: postState(p, own, today),
            platforms: own.map((t) => ({
              platform: name(t.platform_id),
              posted_on: t.posted_on,
              state: targetState(t, p.planned_on, today),
              url: t.url || undefined,
            })),
          };
        }),
      });
    },
  );

  server.registerTool(
    "update_social_resource",
    {
      title: "Edit a Some resource",
      description:
        "Rename a resource, change its note (what exactly it shows), its slug, or archive it. To add or replace files, run npm run social:sync with a manifest.",
      inputSchema: z
        .object({
          slug: slugInput,
          title: z.string().min(1).max(200).optional(),
          note: z.string().max(2000).optional(),
          new_slug: z.string().optional(),
          archived: z.boolean().optional(),
        })
        .strict(),
      annotations: WRITE,
    },
    async ({ slug, title, note, new_slug, archived }) => {
      const resource = await resourceBySlug(slug);
      const patch: Record<string, unknown> = {};
      if (title !== undefined) patch.title = title.trim();
      if (note !== undefined) patch.note = note.trim();
      if (new_slug !== undefined) {
        if (!isValidSlug(new_slug)) return fail("Slug: lowercase a-z, digits and dashes, max 80.");
        patch.slug = new_slug;
      }
      if (archived !== undefined) patch.archived_at = archived ? new Date().toISOString() : null;
      if (!Object.keys(patch).length) return fail("Nothing to change.");
      const { data, error } = await db().from("social_resources").update(patch).eq("id", resource.id).eq("owner_id", ownerId).select("*").single();
      throwDb(error);
      return ok(data);
    },
  );

  server.registerTool(
    "plan_social_post",
    {
      title: "Plan a Some post",
      description: "Plan a resource to go out on a date (or no date yet) to the given platforms, with a caption.",
      inputSchema: z
        .object({
          slug: slugInput,
          planned_on: isoDate.nullable().describe("YYYY-MM-DD, or null for not scheduled yet"),
          platforms: platformNames,
          caption: z.string().max(5000).default(""),
        })
        .strict(),
      annotations: CREATE,
    },
    async ({ slug, planned_on, platforms: names, caption }) => {
      const resource = await resourceBySlug(slug);
      const ids = platformIds(await platforms(), names);
      const { data: post, error } = await db()
        .from("social_posts")
        .insert({ owner_id: ownerId, resource_id: resource.id, planned_on, caption })
        .select("*")
        .single();
      throwDb(error);
      if (ids.length) {
        const inserted = await db()
          .from("social_post_targets")
          .insert(ids.map((platform_id) => ({ owner_id: ownerId, post_id: post!.id, platform_id })));
        throwDb(inserted.error);
      }
      return ok({ id: post!.id, resource: slug, planned_on, platforms: names });
    },
  );

  server.registerTool(
    "update_social_post",
    {
      title: "Edit a Some post",
      description: "Change a planned post's date, caption or platforms (platforms replaces the list; posted marks on kept platforms stay).",
      inputSchema: z
        .object({
          post_id: uuid,
          planned_on: isoDate.nullable().optional(),
          caption: z.string().max(5000).optional(),
          platforms: platformNames.optional(),
          slug: slugInput.optional().describe("Swap in another resource"),
        })
        .strict(),
      annotations: WRITE,
    },
    async ({ post_id, planned_on, caption, platforms: names, slug }) => {
      const patch: Record<string, unknown> = {};
      if (planned_on !== undefined) patch.planned_on = planned_on;
      if (caption !== undefined) patch.caption = caption;
      if (slug !== undefined) patch.resource_id = (await resourceBySlug(slug)).id;
      if (Object.keys(patch).length) {
        const { error } = await db().from("social_posts").update(patch).eq("id", post_id).eq("owner_id", ownerId);
        throwDb(error);
      }
      if (names) {
        const ids = platformIds(await platforms(), names);
        const { data: current, error } = await db().from("social_post_targets").select("*").eq("post_id", post_id).eq("owner_id", ownerId);
        throwDb(error);
        const gone = (current ?? []).filter((t) => !ids.includes(t.platform_id)).map((t) => t.id);
        if (gone.length) throwDb((await db().from("social_post_targets").delete().in("id", gone)).error);
        const added = ids.filter((id) => !(current ?? []).some((t) => t.platform_id === id));
        if (added.length)
          throwDb(
            (await db().from("social_post_targets").insert(added.map((platform_id) => ({ owner_id: ownerId, post_id, platform_id })))).error,
          );
      }
      return ok({ updated: post_id });
    },
  );

  server.registerTool(
    "mark_social_posted",
    {
      title: "Mark a Some post posted",
      description: "Mark a planned post as posted (or not) on one platform. Adds the platform to the post if it was not there.",
      inputSchema: z
        .object({
          post_id: uuid,
          platform: z.string().min(1).max(60),
          posted_on: isoDate.nullable().optional().describe("Date it went out; default today; null clears the mark"),
          url: z.string().max(500).optional(),
        })
        .strict(),
      annotations: WRITE,
    },
    async ({ post_id, platform, posted_on, url }) => {
      const [platform_id] = platformIds(await platforms(), [platform]);
      const row: Record<string, unknown> = {
        owner_id: ownerId,
        post_id,
        platform_id,
        posted_on: posted_on === undefined ? todayIso() : posted_on,
      };
      if (url !== undefined) row.url = url;
      const { data, error } = await db()
        .from("social_post_targets")
        .upsert(row, { onConflict: "post_id,platform_id" })
        .select("*")
        .single();
      throwDb(error);
      return ok(data);
    },
  );
}
