"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Dialog, Field, dangerButton, ghostButton, inputClass, primaryButton, selectClass } from "@/components/projects/ui";
import type { SocialPost } from "@/lib/social";
import type { PostDraft, SomeStore } from "./use-some-data";

/** Plan a post or edit one: what goes out, when, where, with which text, and where it is already out. */
export function PostDialog({
  store,
  post,
  resourceId,
  onClose,
}: {
  store: SomeStore;
  post?: SocialPost;
  resourceId?: string;
  onClose: () => void;
}) {
  const { data, today } = store;
  const resources = data.resources.filter((r) => !r.archived_at || r.id === post?.resource_id);
  const resourceOf = (id: string) => data.resources.find((r) => r.id === id);

  const [draft, setDraft] = useState<PostDraft>(() => {
    if (post) {
      const targets: PostDraft["targets"] = {};
      for (const t of data.targets.filter((t) => t.post_id === post.id))
        targets[t.platform_id] = { posted_on: t.posted_on, url: t.url };
      return { id: post.id, resource_id: post.resource_id, planned_on: post.planned_on, caption: post.caption, targets };
    }
    const first = resourceOf(resourceId ?? "") ?? resources[0];
    // A new post goes to the channels that fit its kind: videos to video channels, images to the rest.
    const targets: PostDraft["targets"] = {};
    for (const p of data.platforms) {
      const fits = first?.kind === "video" ? p.variant === "video" || p.variant === "tiktok" : p.variant !== "video";
      if (fits) targets[p.id] = { posted_on: null, url: "" };
    }
    return { resource_id: first?.id ?? "", planned_on: today, caption: "", targets };
  });

  const resource = resourceOf(draft.resource_id);

  async function save() {
    const saved = await store.savePost(draft);
    if (saved) onClose();
  }

  async function remove() {
    if (!post) return;
    if (!window.confirm("Poistetaanko tämä suunniteltu julkaisu? Materiaali jää kirjastoon.")) return;
    await store.deletePost(post.id);
    onClose();
  }

  function toggle(platformId: string, on: boolean) {
    setDraft((d) => {
      const targets = { ...d.targets };
      if (on) targets[platformId] = { posted_on: null, url: "" };
      else delete targets[platformId];
      return { ...d, targets };
    });
  }

  function setTarget(platformId: string, patch: Partial<{ posted_on: string | null; url: string }>) {
    setDraft((d) => ({ ...d, targets: { ...d.targets, [platformId]: { ...d.targets[platformId], ...patch } } }));
  }

  return (
    <Dialog title={post ? "Muokkaa julkaisua" : "Suunnittele julkaisu"} onClose={onClose} wide>
      <div className="space-y-4">
        <Field label="Materiaali">
          <select
            className={`${selectClass} w-full`}
            value={draft.resource_id}
            onChange={(e) => setDraft((d) => ({ ...d, resource_id: e.target.value }))}
          >
            {resources.length === 0 && <option value="">Lisää ensin materiaali</option>}
            {resources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title} — {r.note || r.slug} ({r.kind === "video" ? "video" : "kuva"})
              </option>
            ))}
          </select>
        </Field>
        {resource && <p className="-mt-2 text-xs text-[#6e6c7d]">Tunniste: {resource.slug}</p>}

        <Field label="Päivä (tyhjä = ei vielä päivää)">
          <input
            type="date"
            className={inputClass}
            value={draft.planned_on ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, planned_on: e.target.value || null }))}
          />
        </Field>

        <Field label="Saate (julkaisun teksti)">
          <textarea
            className={`${inputClass} h-32 resize-y py-2`}
            value={draft.caption}
            onChange={(e) => setDraft((d) => ({ ...d, caption: e.target.value }))}
            placeholder="Teksti, jonka kopioit julkaisuun"
          />
        </Field>

        <fieldset>
          <legend className="mb-1 text-xs font-semibold text-[#6e6c7d]">Kanavat ja julkaisupäivä</legend>
          <ul className="divide-y divide-[#f0f0f5] rounded-xl border border-[#e4e3eb]">
            {data.platforms.map((p) => {
              const target = draft.targets[p.id];
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <label className="flex min-w-40 flex-1 items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" checked={!!target} onChange={(e) => toggle(p.id, e.target.checked)} />
                    {p.name}
                  </label>
                  {target && (
                    <>
                      <label className="flex items-center gap-1.5 text-xs text-[#6e6c7d]">
                        Julkaistu
                        <input
                          type="date"
                          className="h-8 rounded-lg border border-[#e4e3eb] px-2 text-sm"
                          value={target.posted_on ?? ""}
                          onChange={(e) => setTarget(p.id, { posted_on: e.target.value || null })}
                        />
                      </label>
                      <input
                        className="h-8 min-w-40 flex-1 rounded-lg border border-[#e4e3eb] px-2 text-sm"
                        placeholder="Linkki julkaisuun (valinnainen)"
                        value={target.url}
                        onChange={(e) => setTarget(p.id, { url: e.target.value })}
                      />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>

        <div className="flex items-center gap-2 pt-1">
          {post && (
            <button className={dangerButton} onClick={() => void remove()}>
              <Trash2 size={15} /> Poista
            </button>
          )}
          <button className={`${ghostButton} ml-auto`} onClick={onClose}>
            Peruuta
          </button>
          <button className={primaryButton} disabled={!draft.resource_id || !!store.busy} onClick={() => void save()}>
            {store.busy ?? "Tallenna"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
