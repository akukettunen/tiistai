"use client";

import { useState } from "react";
import { Plus, Settings2, Trash2 } from "lucide-react";
import { AppTopBar } from "@/components/app-top-bar";
import { Dialog, dangerButton, ghostButton, inputClass, primaryButton, selectClass } from "@/components/projects/ui";
import { VARIANTS, type SocialPost, type SocialResource, type Variant } from "@/lib/social";
import { LibraryView, NewResourceDialog, ResourceDialog } from "./library-view";
import { PlanView } from "./plan-view";
import { PostDialog } from "./post-dialog";
import { useSomeData, type SomeData, type SomeStore } from "./use-some-data";

type Tab = "plan" | "library";
type Open =
  | { kind: "post"; post?: SocialPost; resourceId?: string }
  | { kind: "resource"; resource: SocialResource }
  | { kind: "new-resource" }
  | { kind: "platforms" }
  | null;

export function SomeWorkspace({
  ownerId,
  initial,
  today,
  loadError,
}: {
  ownerId: string;
  initial: SomeData;
  today: string;
  loadError: string | null;
}) {
  const store = useSomeData(ownerId, initial, today);
  const [tab, setTab] = useState<Tab>("plan");
  const [open, setOpen] = useState<Open>(null);
  const error = store.error ?? loadError;
  const close = () => setOpen(null);

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f7fb] text-[#29283a]">
      <AppTopBar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 md:px-7">
        <header className="mb-4 flex flex-wrap items-center gap-2">
          <h1 className="mr-2 text-2xl font-semibold">Some</h1>
          <div className="inline-flex rounded-lg bg-[#ebebf2] p-0.5" role="tablist" aria-label="Näkymä">
            {(
              [
                ["plan", "Suunnitelma"],
                ["library", "Materiaalit"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`h-8 rounded-md px-3 text-sm font-semibold ${tab === id ? "bg-white shadow-sm" : "text-[#6e6c7d]"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="ml-auto" />
          <button className={`${ghostButton} px-2`} onClick={() => setOpen({ kind: "platforms" })} aria-label="Kanavat">
            <Settings2 size={16} /> <span className="hidden sm:inline">Kanavat</span>
          </button>
          {tab === "plan" ? (
            <button className={primaryButton} onClick={() => setOpen({ kind: "post" })}>
              <Plus size={16} /> Suunnittele
            </button>
          ) : (
            <button className={primaryButton} onClick={() => setOpen({ kind: "new-resource" })}>
              <Plus size={16} /> Uusi materiaali
            </button>
          )}
        </header>

        {error && (
          <p role="alert" className="mb-4 rounded-lg bg-[#fdecee] px-3 py-2 text-sm text-[#c62f3a]">
            {error}
            <button className="ml-2 underline" onClick={() => store.setError(null)}>
              Sulje
            </button>
          </p>
        )}
        {store.busy && !open && (
          <p className="mb-4 rounded-lg bg-[#eef0ff] px-3 py-2 text-sm text-[#4b44c8]">{store.busy}</p>
        )}

        {tab === "plan" ? (
          <PlanView store={store} onEdit={(post) => setOpen({ kind: "post", post })} />
        ) : (
          <LibraryView
            store={store}
            onPlan={(resource) => setOpen({ kind: "post", resourceId: resource.id })}
            onEdit={(resource) => setOpen({ kind: "resource", resource })}
          />
        )}
      </main>

      {open?.kind === "post" && <PostDialog store={store} post={open.post} resourceId={open.resourceId} onClose={close} />}
      {open?.kind === "resource" && <ResourceDialog store={store} resource={open.resource} onClose={close} />}
      {open?.kind === "new-resource" && <NewResourceDialog store={store} onClose={close} />}
      {open?.kind === "platforms" && <PlatformsDialog store={store} onClose={close} />}
    </div>
  );
}

function PlatformsDialog({ store, onClose }: { store: SomeStore; onClose: () => void }) {
  const [name, setName] = useState("");
  const [variant, setVariant] = useState<Variant | "">("");
  const variantSelect = (value: Variant | null, onChange: (v: Variant | null) => void) => (
    <select className={selectClass} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as Variant | null)} aria-label="Koko">
      <option value="">Mikä tahansa koko</option>
      {(Object.keys(VARIANTS) as Variant[]).map((v) => (
        <option key={v} value={v}>
          {VARIANTS[v].label}
        </option>
      ))}
    </select>
  );

  return (
    <Dialog title="Kanavat" onClose={onClose}>
      <p className="mb-3 text-sm text-[#6e6c7d]">
        Paikat, joihin julkaiset. Koko kertoo, mikä tiedosto kanavalle näytetään ensin.
      </p>
      <ul className="mb-4 space-y-2">
        {store.data.platforms.map((p) => (
          <li key={p.id} className="flex items-center gap-2">
            <input
              className={inputClass}
              defaultValue={p.name}
              aria-label="Nimi"
              onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== p.name && void store.updatePlatform(p.id, { name: e.target.value.trim() })}
            />
            {variantSelect(p.variant, (v) => void store.updatePlatform(p.id, { variant: v }))}
            <button
              className={`${dangerButton} px-2`}
              aria-label={`Poista ${p.name}`}
              onClick={() =>
                window.confirm(`Poistetaanko kanava ${p.name}? Sen julkaistu-merkinnät poistuvat kaikista julkaisuista.`) &&
                void store.removePlatform(p.id)
              }
            >
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          void store.addPlatform(name, variant || null);
          setName("");
        }}
      >
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Uusi kanava, esim. Facebook" />
        {variantSelect(variant || null, (v) => setVariant(v ?? ""))}
        <button className={primaryButton} disabled={!name.trim()}>
          Lisää
        </button>
      </form>
    </Dialog>
  );
}
