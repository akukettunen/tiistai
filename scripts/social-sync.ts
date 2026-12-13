/**
 * Adds or updates Some resources (the /some page) from files on disk.
 * Meant for Claude: describe the posts in a JSON manifest and run
 *
 *   npm run social:sync -- path/to/manifest.json [--dry-run]
 *
 * Manifest (paths are relative to the manifest file):
 *
 *   { "resources": [
 *     { "slug": "korkein-syotto-4", "title": "Kauden korkein syöttö",
 *       "note": "Karuselli, 4 kuvaa", "kind": "post",
 *       "slides": [ { "instagram": "korkein-syotto-4.png", "tiktok": "tiktok/korkein-syotto-4.png" }, … ] },
 *     { "slug": "ulkopeli-oulu", "title": "Mihin ulkopeli liikkuu", "note": "Takatilanne, Oulu",
 *       "kind": "video", "slides": [ { "video": "video/ulkopeli-oulu.mp4" } ] } ] }
 *
 * A resource is matched by slug. Its title, note and kind are set from the
 * manifest, and its files become exactly the listed ones: a slot whose bytes
 * are unchanged is left alone, a changed file is uploaded under a new
 * content-hashed path (so phones never see a stale copy) and the old copy is
 * deleted, and files in slots the manifest no longer lists are removed.
 * Resources not in the manifest are not touched.
 *
 * Needs SUPABASE_SECRET_KEY and MCP_OWNER_ID (the owner of the rows) in
 * .env.local.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  SOCIAL_BUCKET,
  contentTypeFor,
  isValidSlug,
  socialFilePath,
  type ResourceKind,
  type SocialFile,
  type SocialResource,
  type Variant,
} from "../src/lib/social.ts";

type ManifestResource = {
  slug: string;
  title: string;
  note?: string;
  kind: ResourceKind;
  slides: Partial<Record<Variant, string>>[];
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = resolve(root, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const manifestPath = args.find((a) => !a.startsWith("--"));
if (!manifestPath) {
  console.error("Käyttö: npm run social:sync -- manifest.json [--dry-run]");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
const ownerId = process.env.MCP_OWNER_ID?.trim();
if (!url || !key || !ownerId) {
  console.error("NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY ja MCP_OWNER_ID tarvitaan (.env.local).");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

function must<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

/** Width and height: PNG from its header, others with ffprobe when installed. */
function dimensions(path: string, bytes: Buffer): { width: number | null; height: number | null } {
  if (bytes.subarray(1, 4).toString("ascii") === "PNG") {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  try {
    const out = execFileSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
      { encoding: "utf8" },
    ).trim();
    const [width, height] = out.split(",").map(Number);
    if (width && height) return { width, height };
  } catch {
    // No ffprobe: the size stays unknown.
  }
  return { width: null, height: null };
}

function validate(resources: ManifestResource[], base: string) {
  const slugs = new Set<string>();
  for (const r of resources) {
    if (!isValidSlug(r.slug)) throw new Error(`Huono tunniste: "${r.slug}" (a–z, 0–9, viivat)`);
    if (slugs.has(r.slug)) throw new Error(`Tunniste kahdesti: ${r.slug}`);
    slugs.add(r.slug);
    if (!r.title?.trim()) throw new Error(`${r.slug}: otsikko puuttuu`);
    if (r.kind !== "post" && r.kind !== "video") throw new Error(`${r.slug}: kind on "post" tai "video"`);
    if (r.kind === "video" && r.slides.length !== 1) throw new Error(`${r.slug}: videolla on yksi slide`);
    for (const slide of r.slides) {
      for (const [variant, file] of Object.entries(slide)) {
        if (!["instagram", "tiktok", "video"].includes(variant)) throw new Error(`${r.slug}: tuntematon koko ${variant}`);
        if ((variant === "video") !== (r.kind === "video")) throw new Error(`${r.slug}: ${variant} ei sovi lajiin ${r.kind}`);
        const full = resolve(base, file!);
        if (!existsSync(full)) throw new Error(`${r.slug}: tiedostoa ei ole: ${full}`);
        if (!contentTypeFor(full)) throw new Error(`${r.slug}: tiedostotyyppi ei käy: ${full}`);
      }
    }
  }
}

async function syncResource(r: ManifestResource, base: string, position: number) {
  const fields = { title: r.title.trim(), note: (r.note ?? "").trim(), kind: r.kind };
  const existing = must(
    await db.from("social_resources").select("*").eq("owner_id", ownerId!).eq("slug", r.slug).maybeSingle(),
    "haku",
  ) as SocialResource | null;

  let resource: SocialResource;
  if (existing) {
    const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter((k) => existing[k] !== fields[k]);
    if (changed.length) console.log(`  ${r.slug}: päivitetään ${changed.join(", ")}`);
    resource = dryRun || !changed.length
      ? existing
      : (must(await db.from("social_resources").update(fields).eq("id", existing.id).select("*").single(), "päivitys") as SocialResource);
  } else {
    console.log(`  ${r.slug}: uusi`);
    if (dryRun) return;
    resource = must(
      await db
        .from("social_resources")
        .insert({ ...fields, slug: r.slug, position, owner_id: ownerId })
        .select("*")
        .single(),
      "lisäys",
    ) as SocialResource;
  }

  const files = must(
    await db.from("social_resource_files").select("*").eq("resource_id", resource.id).eq("owner_id", ownerId!),
    "tiedostot",
  ) as SocialFile[];
  const wanted = new Set<string>();

  for (const [slide, slots] of r.slides.entries()) {
    for (const [variant, file] of Object.entries(slots) as [Variant, string][]) {
      wanted.add(`${slide}:${variant}`);
      const full = resolve(base, file);
      const bytes = readFileSync(full);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const current = files.find((f) => f.slide === slide && f.variant === variant);
      if (current?.sha256 === sha256) continue;

      const type = contentTypeFor(full)!;
      const path = socialFilePath(ownerId!, resource.id, `${r.slug}-${variant}`, sha256, type, randomUUID().slice(0, 8));
      console.log(`  ${r.slug}: ${current ? "vaihdetaan" : "lisätään"} kuva ${slide + 1} ${variant} ← ${file}`);
      if (dryRun) continue;

      const upload = await db.storage
        .from(SOCIAL_BUCKET)
        .upload(path, bytes, { contentType: type, cacheControl: "31536000", upsert: false });
      if (upload.error) throw new Error(`${file}: ${upload.error.message}`);
      const row = {
        storage_path: path,
        file_name: file.split("/").pop()!.slice(0, 200),
        content_type: type,
        size_bytes: bytes.length,
        sha256,
        ...dimensions(full, bytes),
      };
      if (current) {
        must(await db.from("social_resource_files").update(row).eq("id", current.id), "tiedoston päivitys");
        if (current.storage_path !== path) await db.storage.from(SOCIAL_BUCKET).remove([current.storage_path]);
      } else {
        must(
          await db.from("social_resource_files").insert({ ...row, owner_id: ownerId, resource_id: resource.id, slide, variant }),
          "tiedoston lisäys",
        );
      }
    }
  }

  const extra = files.filter((f) => !wanted.has(`${f.slide}:${f.variant}`));
  for (const f of extra) console.log(`  ${r.slug}: poistetaan kuva ${f.slide + 1} ${f.variant} (ei manifestissa)`);
  if (extra.length && !dryRun) {
    must(await db.from("social_resource_files").delete().in("id", extra.map((f) => f.id)), "poisto");
    await db.storage.from(SOCIAL_BUCKET).remove(extra.map((f) => f.storage_path));
  }
}

async function main() {
  const full = resolve(manifestPath!);
  const base = dirname(full);
  const manifest = JSON.parse(readFileSync(full, "utf8")) as { resources: ManifestResource[] };
  validate(manifest.resources, base);
  console.log(`${dryRun ? "[kuivaharjoitus] " : ""}${manifest.resources.length} materiaalia: ${full}`);

  const { data: last } = await db
    .from("social_resources")
    .select("position")
    .eq("owner_id", ownerId!)
    .order("position", { ascending: false })
    .limit(1);
  let position = (last?.[0]?.position ?? -1) + 1;
  for (const r of manifest.resources) await syncResource(r, base, position++);
  console.log("Valmis.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
