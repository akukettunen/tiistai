"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowLeft, Settings, X } from "lucide-react";
import { AppTopBar } from "@/components/app-top-bar";
import {
  PHASES,
  labelOf,
  mergeSaved,
  mirrorsBuilding,
  nextPosition,
  parseTicketKey,
  restoreRow,
  revertPatch,
  shouldOfferShip,
  ticketKey,
  type Feature,
  type Project,
  type ProjectTab,
  type Tag,
  type Ticket,
  type TicketStatus,
  type TicketType,
} from "@/lib/projects";
import { createClient } from "@/lib/supabase/client";
import { FeaturePanel } from "./feature-panel";
import { FeaturesTab } from "./features-tab";
import { ProjectSettings } from "./project-settings";
import { TicketPanel } from "./ticket-panel";
import { TicketsTab } from "./tickets-tab";

export type TicketView = "board" | "list";
export type ToastAction = { label: string; run: () => void };

export type ProjectContextValue = {
  project: Project;
  features: Feature[];
  tickets: Ticket[];
  tags: Tag[];
  today: string;
  updateProject(patch: Partial<Project>): Promise<boolean>;
  createFeature(title: string): Promise<Feature | null>;
  updateFeature(id: string, patch: Partial<Feature>): Promise<void>;
  deleteFeature(id: string): Promise<void>;
  createTicket(input: {
    title: string;
    status?: TicketStatus;
    type?: TicketType;
    feature_id?: string | null;
  }): Promise<Ticket | null>;
  updateTicket(id: string, patch: Partial<Omit<Ticket, "tag_ids">>): Promise<void>;
  deleteTicket(id: string): Promise<void>;
  setTicketTags(id: string, tagIds: string[]): Promise<void>;
  createTag(name: string, color?: string): Promise<Tag | null>;
  updateTag(id: string, patch: Partial<Pick<Tag, "name" | "color">>): Promise<boolean>;
  deleteTag(id: string): Promise<void>;
  openTicket(id: string | null): void;
  openFeature(id: string | null): void;
  notify(message: string, action?: ToastAction): void;
};

const ProjectContext = createContext<ProjectContextValue | null>(null);

export function useProject(): ProjectContextValue {
  const value = useContext(ProjectContext);
  if (!value) throw new Error("useProject must be used inside ProjectWorkspace");
  return value;
}

/** Rewrites one query parameter without a navigation. */
function setQueryParam(name: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value === null) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  window.history.replaceState(null, "", url);
}

const TABS: { id: ProjectTab; label: string }[] = [
  { id: "features", label: "Featuret" },
  { id: "tickets", label: "Tiketit" },
];

export function ProjectWorkspace({
  userId,
  today,
  project: initialProject,
  features: initialFeatures,
  tickets: initialTickets,
  tags: initialTags,
  initialTab,
  initialView,
  initialTicketKey,
}: {
  userId: string;
  today: string;
  project: Project;
  features: Feature[];
  tickets: Ticket[];
  tags: Tag[];
  initialTab: ProjectTab;
  initialView: TicketView;
  initialTicketKey: string | null;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [project, setProject] = useState(initialProject);
  const [features, setFeatures] = useState(initialFeatures);
  const [tickets, setTickets] = useState(initialTickets);
  const [tags, setTags] = useState(initialTags);
  const [tab, setTab] = useState(initialTab);
  const [view, setView] = useState(initialView);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openFeatureId, setOpenFeatureId] = useState<string | null>(null);
  const [openTicketId, setOpenTicketId] = useState<string | null>(() => {
    // An unknown or foreign key opens nothing.
    const parsed = initialTicketKey ? parseTicketKey(initialTicketKey) : null;
    if (!parsed || parsed.key !== initialProject.key) return null;
    return initialTickets.find((t) => t.number === parsed.number)?.id ?? null;
  });
  const [toast, setToast] = useState<{ message: string; action?: ToastAction } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  // Latest state for mutations, so their callbacks stay stable.
  const state = useRef({ project, features, tickets, tags, openTicketId });
  useEffect(() => {
    state.current = { project, features, tickets, tags, openTicketId };
  });
  // Rows being deleted. A panel's pending description save flushes as the panel
  // unmounts, before the state above reflects the delete; such saves are dropped.
  const deleting = useRef(new Set<string>());

  const notify = useCallback((message: string, action?: ToastAction) => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, action });
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 8000 : 4000);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const openTicket = useCallback((id: string | null) => {
    setOpenTicketId(id);
    const ticket = id ? state.current.tickets.find((t) => t.id === id) : null;
    setQueryParam("ticket", ticket ? ticketKey(state.current.project, ticket) : null);
  }, []);

  const openFeature = useCallback((id: string | null) => setOpenFeatureId(id), []);

  function selectTab(next: ProjectTab) {
    setTab(next);
    setQueryParam("tab", next);
  }

  function selectView(next: TicketView) {
    setView(next);
    setQueryParam("view", next === "list" ? "list" : null);
  }

  const actions = useMemo(() => {
    async function updateProject(patch: Partial<Project>) {
      const previous = state.current.project;
      setProject({ ...previous, ...patch });
      const { error } = await supabase.from("projects").update(patch).eq("id", previous.id);
      if (error) {
        setProject(previous);
        notify(error.message);
        return false;
      }
      return true;
    }

    async function createFeature(title: string) {
      const clean = title.trim();
      if (!clean) return null;
      const { project, features } = state.current;
      const { data, error } = await supabase
        .from("project_features")
        .insert({
          owner_id: userId,
          project_id: project.id,
          title: clean,
          position: nextPosition(features),
        })
        .select()
        .single<Feature>();
      if (error || !data) {
        notify(error?.message ?? "Featuren luonti epäonnistui.");
        return null;
      }
      setFeatures((list) => [...list, data]);
      return data;
    }

    async function updateFeature(id: string, patch: Partial<Feature>) {
      const previous = state.current.features.find((f) => f.id === id);
      if (!previous || deleting.current.has(id)) return;
      setFeatures((list) => list.map((f) => (f.id === id ? { ...f, ...patch } : f)));
      const { error } = await supabase.from("project_features").update(patch).eq("id", id);
      if (error) {
        setFeatures((list) => list.map((f) => (f.id === id ? revertPatch(f, previous, patch) : f)));
        notify(error.message);
      }
    }

    async function deleteFeature(id: string) {
      const removed = state.current.features.find((f) => f.id === id);
      if (!removed) return;
      const detached = state.current.tickets.filter((t) => t.feature_id === id).map((t) => t.id);
      deleting.current.add(id);
      setOpenFeatureId((open) => (open === id ? null : open));
      setFeatures((list) => list.filter((f) => f.id !== id));
      // The database detaches the feature's tickets; mirror that here.
      setTickets((list) => list.map((t) => (t.feature_id === id ? { ...t, feature_id: null } : t)));
      const { error } = await supabase.from("project_features").delete().eq("id", id);
      if (error) {
        // Put back only what this delete removed; later edits and new rows stay.
        deleting.current.delete(id);
        setFeatures((list) => restoreRow(list, removed));
        setTickets((list) => list.map((t) => (detached.includes(t.id) ? { ...t, feature_id: id } : t)));
        notify(error.message);
      }
    }

    async function createTicket(input: {
      title: string;
      status?: TicketStatus;
      type?: TicketType;
      feature_id?: string | null;
    }) {
      const title = input.title.trim();
      if (!title) return null;
      const { project, tickets } = state.current;
      // status is left out when not given: the database picks todo or triage.
      const { data, error } = await supabase
        .from("tickets")
        .insert({
          owner_id: userId,
          project_id: project.id,
          title,
          position: nextPosition(tickets),
          ...(input.status ? { status: input.status } : {}),
          ...(input.type ? { type: input.type } : {}),
          ...(input.feature_id ? { feature_id: input.feature_id } : {}),
        })
        .select()
        .single<Omit<Ticket, "tag_ids">>();
      if (error || !data) {
        notify(error?.message ?? "Tiketin luonti epäonnistui.");
        return null;
      }
      const ticket: Ticket = { ...data, tag_ids: [] };
      setTickets((list) => [...list, ticket]);
      return ticket;
    }

    async function updateTicket(id: string, patch: Partial<Omit<Ticket, "tag_ids">>) {
      const previous = state.current.tickets.find((t) => t.id === id);
      if (!previous || deleting.current.has(id)) return;
      setTickets((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
      const { data, error } = await supabase
        .from("tickets")
        .update(patch)
        .eq("id", id)
        .select()
        .maybeSingle<Omit<Ticket, "tag_ids">>();
      // Deleted while the save was in flight: nothing to save or report.
      if (deleting.current.has(id)) return;
      if (error || !data) {
        setTickets((list) => list.map((t) => (t.id === id ? revertPatch<Ticket>(t, previous, patch) : t)));
        notify(error?.message ?? "Tallennus epäonnistui.");
        return;
      }
      // Take trigger-set fields (completed_at, planned_week) from the saved row.
      setTickets((list) => list.map((t) => (t.id === id ? mergeSaved(t, data) : t)));
      // The database moves the feature to "building"; mirror that here.
      if (mirrorsBuilding(patch, data)) {
        setFeatures((list) =>
          list.map((f) =>
            f.id === data.feature_id && ["idea", "shaped", "planned"].includes(f.stage)
              ? { ...f, stage: "building" }
              : f,
          ),
        );
      }
      // Closing a feature's last open ticket: offer to mark the feature shipped.
      const closed = data.status === "done" || data.status === "cancelled";
      const wasClosed = previous.status === "done" || previous.status === "cancelled";
      const feature = state.current.features.find((f) => f.id === data.feature_id);
      if (closed && !wasClosed && feature) {
        const after = state.current.tickets.map((t) => (t.id === id ? { ...t, status: data.status } : t));
        if (shouldOfferShip(feature, after)) {
          notify(`Kaikki tiketit valmiit: ${feature.title}`, {
            label: "Merkitse julkaistuksi",
            run: () => void updateFeature(feature.id, { stage: "shipped" }),
          });
        }
      }
    }

    async function deleteTicket(id: string) {
      const removed = state.current.tickets.find((t) => t.id === id);
      if (!removed) return;
      deleting.current.add(id);
      if (state.current.openTicketId === id) {
        setOpenTicketId(null);
        setQueryParam("ticket", null);
      }
      setTickets((list) => list.filter((t) => t.id !== id));
      const { error } = await supabase.from("tickets").delete().eq("id", id);
      if (error) {
        deleting.current.delete(id);
        setTickets((list) => restoreRow(list, removed));
        notify(error.message);
      }
    }

    async function setTicketTags(id: string, tagIds: string[]) {
      const previous = state.current.tickets.find((t) => t.id === id);
      if (!previous) return;
      const added = tagIds.filter((tagId) => !previous.tag_ids.includes(tagId));
      const removed = previous.tag_ids.filter((tagId) => !tagIds.includes(tagId));
      setTickets((list) => list.map((t) => (t.id === id ? { ...t, tag_ids: tagIds } : t)));
      const results = await Promise.all([
        added.length
          ? supabase
              .from("ticket_tags")
              .insert(added.map((tag_id) => ({ ticket_id: id, tag_id, owner_id: userId })))
          : null,
        removed.length
          ? supabase.from("ticket_tags").delete().eq("ticket_id", id).in("tag_id", removed)
          : null,
      ]);
      const failed = results.find((result) => result?.error);
      if (failed?.error) {
        setTickets((list) => list.map((t) => (t.id === id ? { ...t, tag_ids: previous.tag_ids } : t)));
        notify(failed.error.message);
      }
    }

    function tagNameTaken(name: string, exceptId?: string) {
      const lower = name.toLowerCase();
      return state.current.tags.some((t) => t.id !== exceptId && t.name.toLowerCase() === lower);
    }

    async function createTag(name: string, color?: string) {
      const clean = name.trim();
      if (!clean) return null;
      if (tagNameTaken(clean)) {
        notify("Tagi on jo olemassa.");
        return null;
      }
      const { data, error } = await supabase
        .from("project_tags")
        .insert({
          owner_id: userId,
          project_id: state.current.project.id,
          name: clean,
          ...(color ? { color } : {}),
        })
        .select()
        .single<Tag>();
      if (error || !data) {
        notify(error?.code === "23505" ? "Tagi on jo olemassa." : (error?.message ?? "Tagin luonti epäonnistui."));
        return null;
      }
      setTags((list) => [...list, data].sort((a, b) => a.name.localeCompare(b.name, "fi")));
      return data;
    }

    async function updateTag(id: string, patch: Partial<Pick<Tag, "name" | "color">>) {
      const previous = state.current.tags.find((t) => t.id === id);
      if (!previous) return false;
      const clean = patch.name === undefined ? patch : { ...patch, name: patch.name.trim() };
      if (clean.name !== undefined) {
        if (!clean.name) return false;
        if (tagNameTaken(clean.name, id)) {
          notify("Tagi on jo olemassa.");
          return false;
        }
      }
      setTags((list) => list.map((t) => (t.id === id ? { ...t, ...clean } : t)));
      const { error } = await supabase.from("project_tags").update(clean).eq("id", id);
      if (error) {
        setTags((list) => list.map((t) => (t.id === id ? previous : t)));
        notify(error.code === "23505" ? "Tagi on jo olemassa." : error.message);
        return false;
      }
      return true;
    }

    async function deleteTag(id: string) {
      const removed = state.current.tags.find((t) => t.id === id);
      if (!removed) return;
      const tagged = state.current.tickets.filter((t) => t.tag_ids.includes(id)).map((t) => t.id);
      setTags((list) => list.filter((t) => t.id !== id));
      setTickets((list) =>
        list.map((t) => (t.tag_ids.includes(id) ? { ...t, tag_ids: t.tag_ids.filter((x) => x !== id) } : t)),
      );
      const { error } = await supabase.from("project_tags").delete().eq("id", id);
      if (error) {
        setTags((list) => restoreRow(list, removed).sort((a, b) => a.name.localeCompare(b.name, "fi")));
        setTickets((list) =>
          list.map((t) =>
            tagged.includes(t.id) && !t.tag_ids.includes(id) ? { ...t, tag_ids: [...t.tag_ids, id] } : t,
          ),
        );
        notify(error.message);
      }
    }

    return {
      updateProject,
      createFeature,
      updateFeature,
      deleteFeature,
      createTicket,
      updateTicket,
      deleteTicket,
      setTicketTags,
      createTag,
      updateTag,
      deleteTag,
    };
  }, [supabase, userId, notify]);

  const value: ProjectContextValue = {
    project,
    features,
    tickets,
    tags,
    today,
    ...actions,
    openTicket,
    openFeature,
    notify,
  };


  return (
    <ProjectContext.Provider value={value}>
      <div className="flex h-screen flex-col bg-[#f7f7fb] text-[#29283a]">
        <AppTopBar
          leading={
            <Link
              href="/projects"
              aria-label="Takaisin projekteihin"
              className="rounded-lg p-1.5 text-[#6e6c7d] hover:bg-[#f2f2f6]"
            >
              <ArrowLeft size={18} />
            </Link>
          }
        />

        <div className="shrink-0 border-b border-[#e5e5ec] bg-white px-4 md:px-7">
          <div className="flex flex-wrap items-center gap-2.5 pt-4">
            <span className="size-3 rounded-full" style={{ backgroundColor: project.color }} />
            <h1 className="text-xl font-semibold">{project.name}</h1>
            <span className="rounded bg-[#f2f2f7] px-1.5 py-px font-mono text-[11px] font-semibold text-[#6e6c7d]">
              {project.key}
            </span>
            <span className="rounded-full bg-[#eeedff] px-2 py-0.5 text-[11px] font-semibold text-[#5b52e6]">
              {labelOf(PHASES, project.phase)}
            </span>
            <button
              className="ml-auto rounded-lg p-1.5 text-[#6e6c7d] hover:bg-[#f2f2f6]"
              onClick={() => setSettingsOpen(true)}
              aria-label="Projektin asetukset"
            >
              <Settings size={18} />
            </button>
          </div>
          <nav className="mt-2 flex gap-1" aria-label="Projektin näkymät">
            {TABS.map((entry) => (
              <button
                key={entry.id}
                onClick={() => selectTab(entry.id)}
                aria-current={tab === entry.id ? "page" : undefined}
                className={`relative px-3 py-2.5 text-sm font-semibold ${
                  tab === entry.id
                    ? "text-[#29283a] after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[#6c63ff]"
                    : "text-[#8b8998] hover:text-[#29283a]"
                }`}
              >
                {entry.label}
              </button>
            ))}
          </nav>
        </div>

        <main className="min-h-0 flex-1 overflow-auto">
          {tab === "features" ? (
            <FeaturesTab />
          ) : (
            <TicketsTab view={view} onViewChange={selectView} />
          )}
        </main>

        {openFeatureId && features.some((f) => f.id === openFeatureId) && (
          <FeaturePanel key={openFeatureId} featureId={openFeatureId} />
        )}

        {/* Rendered after the feature panel so a ticket opened from a feature sits on top. */}
        {openTicketId && tickets.some((t) => t.id === openTicketId) && (
          <TicketPanel key={openTicketId} ticketId={openTicketId} />
        )}

        {settingsOpen && <ProjectSettings onClose={() => setSettingsOpen(false)} />}

        {toast && (
          <div
            role="status"
            className="fixed bottom-5 left-1/2 z-80 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl bg-[#29283a] px-4 py-3 text-sm text-white shadow-xl"
          >
            <span className="min-w-0 flex-1 truncate">{toast.message}</span>
            {toast.action && (
              <button
                onClick={() => {
                  toast.action?.run();
                  setToast(null);
                }}
                className="shrink-0 rounded-md px-2 py-0.5 font-semibold text-[#b9b4ff] hover:bg-white/10"
              >
                {toast.action.label}
              </button>
            )}
            <button
              onClick={() => setToast(null)}
              aria-label="Sulje"
              className="shrink-0 text-white/60 hover:text-white"
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </ProjectContext.Provider>
  );
}
