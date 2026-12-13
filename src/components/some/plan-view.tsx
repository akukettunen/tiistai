"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Pencil } from "lucide-react";
import { ghostButton } from "@/components/projects/ui";
import {
  POST_STATE_LABEL,
  TARGET_STATE_LABEL,
  addDays,
  dayLabel,
  isoWeek,
  mondayOf,
  kindLabel,
  postState,
  slideCount,
  sortPosts,
  targetState,
  type PostState,
  type SocialPost,
  type TargetState,
  type Variant,
} from "@/lib/social";
import { ResourceFiles } from "./resource-files";
import type { SomeStore } from "./use-some-data";

const STATE_STYLE: Record<PostState, string> = {
  posted: "bg-[#e7f8f1] text-[#0f7a55]",
  partial: "bg-[#eef0ff] text-[#4b44c8]",
  today: "bg-[#fff4e0] text-[#b45309]",
  late: "bg-[#fdecee] text-[#c62f3a]",
  planned: "bg-[#f2f2f6] text-[#55536a]",
  unscheduled: "bg-[#f2f2f6] text-[#8b8998]",
  no_targets: "bg-[#f2f2f6] text-[#8b8998]",
};

const TARGET_STYLE: Record<TargetState, string> = {
  posted: "border-[#10b981] bg-[#e7f8f1] text-[#0f7a55]",
  today: "border-[#f59e0b] bg-white text-[#b45309]",
  late: "border-[#e5484d] bg-white text-[#c62f3a]",
  planned: "border-[#d9d8e3] bg-white text-[#55536a]",
  unscheduled: "border-[#d9d8e3] bg-white text-[#55536a]",
};

export function PlanView({ store, onEdit }: { store: SomeStore; onEdit: (post: SocialPost) => void }) {
  const { data, today } = store;
  const [showPosted, setShowPosted] = useState(false);

  const targetsOf = (postId: string) => data.targets.filter((t) => t.post_id === postId);
  const states = new Map(data.posts.map((p) => [p.id, postState(p, targetsOf(p.id), today)]));
  const count = (s: PostState) => [...states.values()].filter((v) => v === s).length;

  const sorted = sortPosts(data.posts);
  const open = sorted.filter((p) => states.get(p.id) !== "posted");
  const done = sorted.filter((p) => states.get(p.id) === "posted").reverse();

  const dated = open.filter((p) => p.planned_on);
  const undated = open.filter((p) => !p.planned_on);
  const weeks = new Map<string, SocialPost[]>();
  for (const post of dated) {
    // Overdue posts collect at the top under one heading, whatever their week.
    const key = post.planned_on! < mondayOf(today) ? "late" : mondayOf(post.planned_on!);
    weeks.set(key, [...(weeks.get(key) ?? []), post]);
  }

  return (
    <div>
      <ul className="mb-5 flex flex-wrap gap-2 text-xs font-semibold" aria-label="Yhteenveto">
        {(["late", "today", "planned", "partial", "unscheduled", "posted"] as PostState[]).map((s) => (
          <li key={s} className={`rounded-full px-2.5 py-1 ${STATE_STYLE[s]}`}>
            {POST_STATE_LABEL[s]} {count(s)}
          </li>
        ))}
      </ul>

      {open.length === 0 && (
        <div className="mb-6 rounded-2xl border border-dashed border-[#d9d8e3] bg-white px-6 py-10 text-center text-sm text-[#6e6c7d]">
          Ei suunniteltuja julkaisuja. Valitse materiaali ja anna sille päivä.
        </div>
      )}

      {[...weeks.entries()].map(([key, posts]) => (
        <section key={key} className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-[#55536a]">
            {key === "late"
              ? "Aiemmilta viikoilta, julkaisematta"
              : `${key === mondayOf(today) ? "Tämä viikko" : `Viikko ${isoWeek(key)}`} · ${dayLabel(key)} – ${dayLabel(addDays(key, 6))}`}
          </h2>
          <ul className="space-y-3">
            {posts.map((post) => (
              <PostCard key={post.id} store={store} post={post} onEdit={() => onEdit(post)} />
            ))}
          </ul>
        </section>
      ))}

      {undated.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-[#55536a]">Ei vielä päivää</h2>
          <ul className="space-y-3">
            {undated.map((post) => (
              <PostCard key={post.id} store={store} post={post} onEdit={() => onEdit(post)} />
            ))}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section className="mb-6">
          <button className={`${ghostButton} -ml-3`} onClick={() => setShowPosted((v) => !v)} aria-expanded={showPosted}>
            {showPosted ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            Julkaistu kaikkialle ({done.length})
          </button>
          {showPosted && (
            <ul className="mt-2 space-y-3">
              {done.map((post) => (
                <PostCard key={post.id} store={store} post={post} onEdit={() => onEdit(post)} />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function PostCard({ store, post, onEdit }: { store: SomeStore; post: SocialPost; onEdit: () => void }) {
  const { data, today } = store;
  const [filesOpen, setFilesOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const resource = data.resources.find((r) => r.id === post.resource_id);
  const files = data.files.filter((f) => f.resource_id === post.resource_id);
  const platformOf = (id: string) => data.platforms.find((p) => p.id === id);
  const targets = data.targets
    .filter((t) => t.post_id === post.id)
    .sort((a, b) => (platformOf(a.platform_id)?.position ?? 0) - (platformOf(b.platform_id)?.position ?? 0));
  const state = postState(post, targets, today);
  // Show first the size the first unposted channel needs.
  const preferred: Variant | undefined =
    targets.map((t) => (!t.posted_on ? platformOf(t.platform_id)?.variant : null)).find(Boolean) ?? undefined;

  async function toggle(target: (typeof targets)[number]) {
    const platform = platformOf(target.platform_id)?.name ?? "kanava";
    if (target.posted_on) {
      if (!window.confirm(`Poistetaanko merkintä "julkaistu ${platform}"?`)) return;
      await store.setPosted(target, null);
    } else {
      await store.setPosted(target, today);
    }
  }

  async function copyCaption() {
    await navigator.clipboard.writeText(post.caption);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <li className="rounded-2xl border border-[#e5e5ec] bg-white p-4">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-16">
          <p className="text-sm font-semibold">{post.planned_on ? dayLabel(post.planned_on) : "Ei päivää"}</p>
          <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATE_STYLE[state]}`}>
            {POST_STATE_LABEL[state]}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{resource?.title ?? "Poistettu materiaali"}</p>
          {resource?.note && <p className="text-sm text-[#55536a]">{resource.note}</p>}
          {resource && (
            <p className="text-xs text-[#8b8998]">
              {kindLabel(resource.kind, slideCount(files))} · {resource.slug}
            </p>
          )}
        </div>
        <button className={`${ghostButton} -mr-2`} onClick={onEdit} aria-label="Muokkaa julkaisua">
          <Pencil size={15} /> Muokkaa
        </button>
      </div>

      {targets.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Kanavat">
          {targets.map((t) => {
            const s = targetState(t, post.planned_on, today);
            const name = platformOf(t.platform_id)?.name ?? "?";
            return (
              <li key={t.id}>
                <button
                  onClick={() => void toggle(t)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold ${TARGET_STYLE[s]}`}
                  aria-pressed={!!t.posted_on}
                  title={t.posted_on ? "Poista julkaistu-merkintä" : "Merkitse julkaistuksi tänään"}
                >
                  {t.posted_on ? <Check size={15} /> : <span className="size-3 rounded-full border-2 border-current" />}
                  {name}
                  <span className="font-normal">
                    {t.posted_on ? `· julkaistu ${dayLabel(t.posted_on)}` : `· ${TARGET_STATE_LABEL[s].toLowerCase()}`}
                  </span>
                </button>
                {t.url && (
                  <a href={t.url} target="_blank" rel="noreferrer" className="ml-1 text-xs text-[#6c63ff] underline">
                    linkki
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {post.caption && (
        <div className="mt-3 rounded-xl bg-[#f7f7fb] p-3">
          <p className="line-clamp-4 whitespace-pre-wrap text-sm">{post.caption}</p>
          <button className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#6c63ff]" onClick={() => void copyCaption()}>
            {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Kopioitu" : "Kopioi saate"}
          </button>
        </div>
      )}

      {resource && (
        <div className="mt-3">
          <button
            className="inline-flex items-center gap-1 text-sm font-semibold text-[#55536a]"
            onClick={() => setFilesOpen((v) => !v)}
            aria-expanded={filesOpen}
          >
            {filesOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Tiedostot ({files.length})
          </button>
          {filesOpen && (
            <div className="mt-2">
              <ResourceFiles resource={resource} files={files} preferred={preferred} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}
