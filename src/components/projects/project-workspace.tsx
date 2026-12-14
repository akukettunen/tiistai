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
  countdown,
  countdownLabel,
  errorText,
  fetchAllRows,
  labelOf,
  mergeSaved,
  mirrorsBuilding,
  nextPosition,
  nowSummary,
  parseTicketKey,
  restoreRow,
  revertPatch,
  shortDateFi,
  shouldOfferShip,
  ticketKey,
  type Feature,
  type Milestone,
  type Project,
  type ProjectTab,
  type RichText,
  type Tag,
  type TagKind,
  type Ticket,
  type TicketStatus,
  type TicketType,
} from "@/lib/projects";
import { DEFAULT_AREAS, PHASE_TONE, TONES, milestoneDateTone } from "@/lib/project-colors";
import { createClient } from "@/lib/supabase/client";
import {
  CLAUDE_TICKET_FIELDS,
  isClaudeBusy,
  mergeClaudeFields,
  type ClaudeModel,
  type ClaudeRequest,
} from "@/lib/claude";
import { FeaturePanel } from "./feature-panel";
import { GuideButton, useGuide } from "./guide-card";
import { MilestonePanel } from "./milestone-panel";
import { NewTicketDialog } from "./new-ticket-dialog";
import { NotesTab } from "./notes-tab";
import { PlanTab } from "./plan-tab";
import { ProjectSettings } from "./project-settings";
import { TicketPanel } from "./ticket-panel";
import { TicketsTab } from "./tickets-tab";
import { ProjectLogo, ToneChip } from "./ui";

export type TicketView = "board" | "list";
export type ToastAction = { label: string; run: () => void };

export type ProjectContextValue = {
  project: Project;
  features: Feature[];
  tickets: Ticket[];
  tags: Tag[];
  milestones: Milestone[];
  today: string;
  updateProject(patch: Partial<Project>): Promise<boolean>;
  createFeature(
    title: string,
    options?: { milestone_id?: string | null; stage?: "idea" | "shaped"; area_ids?: string[] },
  ): Promise<Feature | null>;
  /** Several features at once, in the given order. Returns how many were created, or null on failure. */
  createFeatures(
    titles: string[],
    options?: { milestone_id?: string | null; stage?: "idea" | "shaped"; area_ids?: string[] },
  ): Promise<number | null>;
  updateFeature(id: string, patch: Partial<Feature>): Promise<void>;
  deleteFeature(id: string): Promise<void>;
  createTicket(input: {
    title: string;
    status?: TicketStatus;
    type?: TicketType;
    feature_id?: string | null;
    milestone_id?: string | null;
    description?: RichText;
    tag_ids?: string[];
  }): Promise<Ticket | null>;
  /** Opens the new-ticket dialog, preset to where it was opened from. */
  newTicket(preset: NewTicketPreset): void;
  updateTicket(id: string, patch: Partial<Omit<Ticket, "tag_ids">>): Promise<void>;
  /** Asks the runner to do something with the ticket (request_claude); false when refused. */
  requestClaude(
    ticketId: string,
    kind: ClaudeRequest,
    opts?: { body?: string; model?: ClaudeModel; costCap?: number },
  ): Promise<boolean>;
  /** Re-reads the fields the runner writes. */
  syncClaude(): Promise<void>;
  deleteTicket(id: string): Promise<void>;
  setTicketTags(id: string, tagIds: string[]): Promise<void>;
  createTag(name: string, options?: { color?: string; kind?: TagKind }): Promise<Tag | null>;
  updateTag(id: string, patch: Partial<Pick<Tag, "name" | "color" | "kind">>): Promise<boolean>;
  /** Adds the default areas the project does not have yet. */
  addDefaultAreas(): Promise<void>;
  deleteTag(id: string): Promise<void>;
  createMilestone(input: { name: string; target_date: string | null }): Promise<Milestone | null>;
  updateMilestone(
    id: string,
    patch: Partial<Pick<Milestone, "name" | "description" | "target_date" | "started_at" | "checklist">>,
  ): Promise<void>;
  /** Features go to Myöhemmin and loose tickets lose the milestone; nothing else is deleted. */
  deleteMilestone(id: string): Promise<void>;
  /** Unfinished work moves to `moveTo`, or to Myöhemmin when it is null. */
  shipMilestone(id: string, moveTo: string | null): Promise<boolean>;
  unshipMilestone(id: string): Promise<void>;
  openMilestone(id: string | null): void;
  openTicket(id: string | null): void;
  openFeature(id: string | null): void;
  selectTab(tab: ProjectTab): void;
  notify(message: string, action?: ToastAction): void;
};

/** Where a new ticket is being added from: a kanban column, a feature, or a milestone's loose tickets. */
export type NewTicketPreset = {
  status?: TicketStatus;
  feature_id?: string | null;
  milestone_id?: string | null;
  /** Called with the ticket once it exists, e.g. to say a filter is hiding it. */
  onCreated?: (ticket: Ticket) => void;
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
  { id: "plan", label: "Suunnitelma" },
  { id: "tickets", label: "Tiketit" },
  { id: "notes", label: "Muistio" },
];

export function ProjectWorkspace({
  userId,
  today,
  project: initialProject,
  features: initialFeatures,
  tickets: initialTickets,
  tags: initialTags,
  milestones: initialMilestones,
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
  milestones: Milestone[];
  initialTab: ProjectTab;
  initialView: TicketView;
  initialTicketKey: string | null;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [project, setProject] = useState(initialProject);
  const [features, setFeatures] = useState(initialFeatures);
  const [tickets, setTickets] = useState(initialTickets);
  const [tags, setTags] = useState(initialTags);
  const [milestones, setMilestones] = useState(initialMilestones);
  const [openMilestoneId, setOpenMilestoneId] = useState<string | null>(null);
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
  const [newTicketPreset, setNewTicketPreset] = useState<NewTicketPreset | null>(null);
  const [toast, setToast] = useState<{ message: string; action?: ToastAction } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  // Latest state for mutations, so their callbacks stay stable.
  const state = useRef({ project, features, tickets, tags, milestones, openTicketId });
  useEffect(() => {
    state.current = { project, features, tickets, tags, milestones, openTicketId };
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
  const openMilestone = useCallback((id: string | null) => setOpenMilestoneId(id), []);

  function selectTab(next: ProjectTab) {
    setTab(next);
    setQueryParam("tab", next);
  }

  function selectView(next: TicketView) {
    setView(next);
    setQueryParam("view", next === "list" ? "list" : null);
  }

  const actions = useMemo(() => {
    /**
     * Re-reads the two stamps only the database sets: when each ticket came
     * under its milestone, and when each milestone started. Only those fields
     * are merged, so edits in flight are not undone.
     */
    async function syncDerived() {
      const projectId = state.current.project.id;
      try {
        const [stamps, starts] = await Promise.all([
          fetchAllRows<Pick<Ticket, "id" | "milestone_added_at">>((from, to) =>
            supabase
              .from("tickets")
              .select("id, milestone_added_at")
              .eq("project_id", projectId)
              .order("id")
              .range(from, to),
          ),
          fetchAllRows<Pick<Milestone, "id" | "started_at">>((from, to) =>
            supabase
              .from("milestones")
              .select("id, started_at")
              .eq("project_id", projectId)
              .order("id")
              .range(from, to),
          ),
        ]);
        const addedAt = new Map(stamps.map((row) => [row.id, row.milestone_added_at]));
        const startedAt = new Map(starts.map((row) => [row.id, row.started_at]));
        setTickets((list) =>
          list.map((t) => (addedAt.has(t.id) ? { ...t, milestone_added_at: addedAt.get(t.id) ?? null } : t)),
        );
        setMilestones((list) =>
          list.map((m) => (startedAt.has(m.id) ? { ...m, started_at: startedAt.get(m.id) ?? null } : m)),
        );
      } catch {
        // The counts catch up on the next load; nothing the user did was lost.
      }
    }

    /** Re-reads features, tickets and milestones after a change the database made across many rows. */
    async function reload() {
      const projectId = state.current.project.id;
      try {
        const [featureRows, ticketRows, milestoneRows] = await Promise.all([
          fetchAllRows<Feature>((from, to) =>
            supabase
              .from("project_features")
              .select("*")
              .eq("project_id", projectId)
              .order("position")
              .order("created_at")
              .range(from, to),
          ),
          fetchAllRows<Omit<Ticket, "tag_ids">>((from, to) =>
            supabase.from("tickets").select("*").eq("project_id", projectId).order("number").range(from, to),
          ),
          fetchAllRows<Milestone>((from, to) =>
            supabase
              .from("milestones")
              .select("*")
              .eq("project_id", projectId)
              .order("created_at")
              .order("id")
              .range(from, to),
          ),
        ]);
        const tagIds = new Map(state.current.tickets.map((t) => [t.id, t.tag_ids]));
        setFeatures(featureRows);
        setTickets(ticketRows.map((row) => ({ ...row, tag_ids: tagIds.get(row.id) ?? [] })));
        setMilestones(milestoneRows);
      } catch {
        notify("Päivitys epäonnistui. Lataa sivu uudelleen.");
      }
    }

    async function updateProject(patch: Partial<Project>) {
      const previous = state.current.project;
      setProject({ ...previous, ...patch });
      const { error } = await supabase.from("projects").update(patch).eq("id", previous.id);
      if (error) {
        setProject(previous);
        notify(errorText(error.message));
        return false;
      }
      return true;
    }

    async function createFeature(
      title: string,
      options: { milestone_id?: string | null; stage?: "idea" | "shaped"; area_ids?: string[] } = {},
    ) {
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
          ...(options.milestone_id ? { milestone_id: options.milestone_id } : {}),
          ...(options.stage ? { stage: options.stage } : {}),
          ...(options.area_ids?.length ? { area_ids: options.area_ids } : {}),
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

    async function createFeatures(
      titles: string[],
      options: { milestone_id?: string | null; stage?: "idea" | "shaped"; area_ids?: string[] } = {},
    ) {
      const clean = titles.map((title) => title.trim()).filter(Boolean);
      if (clean.length === 0) return 0;
      const { project, features } = state.current;
      const first = nextPosition(features);
      // One insert, so the list is created whole or not at all.
      const { data, error } = await supabase
        .from("project_features")
        .insert(
          clean.map((title, index) => ({
            owner_id: userId,
            project_id: project.id,
            title,
            position: first + index,
            ...(options.milestone_id ? { milestone_id: options.milestone_id } : {}),
            ...(options.stage ? { stage: options.stage } : {}),
            ...(options.area_ids?.length ? { area_ids: options.area_ids } : {}),
          })),
        )
        .select()
        .returns<Feature[]>();
      if (error || !data) {
        notify(error?.message ?? "Featureiden luonti epäonnistui.");
        return null;
      }
      const created = [...data].sort((a, b) => a.position - b.position);
      setFeatures((list) => [...list, ...created]);
      return created.length;
    }

    async function updateFeature(id: string, patch: Partial<Feature>) {
      const previous = state.current.features.find((f) => f.id === id);
      if (!previous || deleting.current.has(id)) return;
      const moved = "milestone_id" in patch && (patch.milestone_id ?? null) !== previous.milestone_id;
      // The database moves the stage with the milestone (planned <-> shaped); mirror that here.
      let local = patch;
      if (moved && patch.stage === undefined) {
        if (patch.milestone_id && previous.milestone_id === null && ["idea", "shaped"].includes(previous.stage)) {
          local = { ...patch, stage: "planned" };
        } else if (!patch.milestone_id && previous.stage === "planned") {
          local = { ...patch, stage: "shaped" };
        }
      }
      setFeatures((list) => list.map((f) => (f.id === id ? { ...f, ...local } : f)));
      const { error } = await supabase.from("project_features").update(patch).eq("id", id);
      if (error) {
        setFeatures((list) => list.map((f) => (f.id === id ? revertPatch(f, previous, local) : f)));
        notify(errorText(error.message));
        return;
      }
      if (moved) await syncDerived();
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
      milestone_id?: string | null;
      description?: RichText;
      tag_ids?: string[];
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
          ...(input.milestone_id && !input.feature_id ? { milestone_id: input.milestone_id } : {}),
          ...(input.description ? { description: input.description } : {}),
        })
        .select()
        .single<Omit<Ticket, "tag_ids">>();
      if (error || !data) {
        notify(error ? errorText(error.message) : "Tiketin luonti epäonnistui.");
        return null;
      }
      let tagIds = input.tag_ids ?? [];
      if (tagIds.length > 0) {
        const { error: tagError } = await supabase
          .from("ticket_tags")
          .insert(tagIds.map((tag_id) => ({ ticket_id: data.id, tag_id, owner_id: userId })));
        if (tagError) {
          // The ticket exists; only its areas are missing, and they can be set in its panel.
          tagIds = [];
          notify("Tiketti luotiin, mutta alueiden tallennus epäonnistui.");
        }
      }
      const ticket: Ticket = { ...data, tag_ids: tagIds };
      setTickets((list) => [...list, ticket]);
      return ticket;
    }

    async function updateTicket(id: string, patch: Partial<Omit<Ticket, "tag_ids">>) {
      const previous = state.current.tickets.find((t) => t.id === id);
      if (!previous || deleting.current.has(id)) return;
      // A ticket under a feature takes the feature's milestone; the database clears its own.
      const local = patch.feature_id ? { ...patch, milestone_id: null } : patch;
      setTickets((list) => list.map((t) => (t.id === id ? { ...t, ...local } : t)));
      const { data, error } = await supabase
        .from("tickets")
        .update(patch)
        .eq("id", id)
        .select()
        .maybeSingle<Omit<Ticket, "tag_ids">>();
      // Deleted while the save was in flight: nothing to save or report.
      if (deleting.current.has(id)) return;
      if (error || !data) {
        setTickets((list) => list.map((t) => (t.id === id ? revertPatch<Ticket>(t, previous, local) : t)));
        notify(error ? errorText(error.message) : "Tallennus epäonnistui.");
        return;
      }
      // Take trigger-set fields (completed_at, planned_week, milestone_added_at) from the saved row.
      setTickets((list) => list.map((t) => (t.id === id ? mergeSaved(t, data) : t)));
      // The first ticket in progress starts its milestone in the database.
      if (data.status === "in_progress" && state.current.milestones.some((m) => m.started_at === null)) {
        void syncDerived();
      }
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

    async function createTag(name: string, options: { color?: string; kind?: TagKind } = {}) {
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
          ...(options.color ? { color: options.color } : {}),
          ...(options.kind ? { kind: options.kind } : {}),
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

    async function addDefaultAreas() {
      const have = new Set(state.current.tags.map((t) => t.name.toLowerCase()));
      const missing = DEFAULT_AREAS.filter((area) => !have.has(area.name.toLowerCase()));
      if (missing.length === 0) return;
      const { data, error } = await supabase
        .from("project_tags")
        .insert(
          missing.map((area) => ({
            owner_id: userId,
            project_id: state.current.project.id,
            name: area.name,
            color: area.color,
            kind: "area",
          })),
        )
        .select()
        .returns<Tag[]>();
      if (error || !data) {
        notify(error?.message ?? "Alueiden lisäys epäonnistui.");
        return;
      }
      setTags((list) => [...list, ...data].sort((a, b) => a.name.localeCompare(b.name, "fi")));
    }

    async function updateTag(id: string, patch: Partial<Pick<Tag, "name" | "color" | "kind">>) {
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

    async function createMilestone(input: { name: string; target_date: string | null }) {
      const name = input.name.trim().slice(0, 80);
      if (!name) return null;
      const { data, error } = await supabase
        .from("milestones")
        .insert({
          owner_id: userId,
          project_id: state.current.project.id,
          name,
          target_date: input.target_date,
        })
        .select()
        .single<Milestone>();
      if (error || !data) {
        notify(error?.message ?? "Milestonen luonti epäonnistui.");
        return null;
      }
      setMilestones((list) => [...list, data]);
      return data;
    }

    async function updateMilestone(
      id: string,
      patch: Partial<Pick<Milestone, "name" | "description" | "target_date" | "started_at" | "checklist" | "shipped_at">>,
    ) {
      const previous = state.current.milestones.find((m) => m.id === id);
      if (!previous || deleting.current.has(id)) return;
      setMilestones((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
      const { error } = await supabase.from("milestones").update(patch).eq("id", id);
      if (error) {
        setMilestones((list) => list.map((m) => (m.id === id ? revertPatch<Milestone>(m, previous, patch) : m)));
        notify(errorText(error.message));
      }
    }

    async function deleteMilestone(id: string) {
      const removed = state.current.milestones.find((m) => m.id === id);
      if (!removed) return;
      // What the database does on delete, remembered so a failure can put it back.
      const movedFeatures = state.current.features
        .filter((f) => f.milestone_id === id)
        .map((f) => ({ id: f.id, stage: f.stage }));
      const featureIds = new Set(movedFeatures.map((f) => f.id));
      const touchedTickets = state.current.tickets
        .filter((t) => t.milestone_id === id || (t.feature_id !== null && featureIds.has(t.feature_id)))
        .map((t) => ({ id: t.id, milestone_id: t.milestone_id, milestone_added_at: t.milestone_added_at }));
      const ticketIds = new Set(touchedTickets.map((t) => t.id));

      deleting.current.add(id);
      setOpenMilestoneId((open) => (open === id ? null : open));
      setMilestones((list) => list.filter((m) => m.id !== id));
      setFeatures((list) =>
        list.map((f) =>
          featureIds.has(f.id)
            ? { ...f, milestone_id: null, stage: f.stage === "planned" ? "shaped" : f.stage }
            : f,
        ),
      );
      setTickets((list) =>
        list.map((t) => (ticketIds.has(t.id) ? { ...t, milestone_id: null, milestone_added_at: null } : t)),
      );
      const { error } = await supabase.from("milestones").delete().eq("id", id);
      if (error) {
        deleting.current.delete(id);
        setMilestones((list) => restoreRow(list, removed));
        setFeatures((list) =>
          list.map((f) => {
            const before = movedFeatures.find((row) => row.id === f.id);
            return before ? { ...f, milestone_id: id, stage: before.stage } : f;
          }),
        );
        setTickets((list) =>
          list.map((t) => {
            const before = touchedTickets.find((row) => row.id === t.id);
            return before ? { ...t, ...before } : t;
          }),
        );
        notify(error.message);
      }
    }

    async function shipMilestone(id: string, moveTo: string | null) {
      const { error } = await supabase.rpc("ship_milestone", { p_milestone: id, p_move_to: moveTo });
      if (error) {
        notify(errorText(error.message));
        return false;
      }
      await reload();
      return true;
    }

    async function unshipMilestone(id: string) {
      await updateMilestone(id, { shipped_at: null });
    }

    /** Re-reads what the runner writes (claude_*, status, branch) and merges only those fields. */
    async function syncClaude() {
      const projectId = state.current.project.id;
      try {
        type Row = Pick<Ticket, "id" | (typeof CLAUDE_TICKET_FIELDS)[number]>;
        const rows = await fetchAllRows<Row>((from, to) =>
          supabase
            .from("tickets")
            .select(["id", ...CLAUDE_TICKET_FIELDS].join(", "))
            .eq("project_id", projectId)
            .order("id")
            .range(from, to)
            .returns<Row[]>(),
        );
        setTickets((list) => mergeClaudeFields(list, rows));
      } catch {
        // The next poll tries again.
      }
    }

    async function requestClaude(
      ticketId: string,
      kind: ClaudeRequest,
      opts: { body?: string; model?: ClaudeModel; costCap?: number } = {},
    ) {
      const { error } = await supabase.rpc("request_claude", {
        p_ticket: ticketId,
        p_kind: kind,
        p_body: opts.body ?? null,
        p_model: opts.model ?? null,
        p_cost_cap: opts.costCap ?? null,
      });
      if (error) {
        notify(errorText(error.message));
        return false;
      }
      await syncClaude();
      return true;
    }

    return {
      syncClaude,
      requestClaude,
      createMilestone,
      updateMilestone,
      deleteMilestone,
      shipMilestone,
      unshipMilestone,
      updateProject,
      createFeature,
      createFeatures,
      updateFeature,
      deleteFeature,
      createTicket,
      updateTicket,
      deleteTicket,
      setTicketTags,
      createTag,
      updateTag,
      deleteTag,
      addDefaultAreas,
    };
  }, [supabase, userId, notify]);

  // While Claude works on a ticket, re-read its state every few seconds; otherwise now and then.
  const claudeBusy = tickets.some(isClaudeBusy);
  const { syncClaude } = actions;
  useEffect(() => {
    const ms = claudeBusy ? 4000 : 30000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void syncClaude();
    }, ms);
    return () => window.clearInterval(timer);
  }, [claudeBusy, syncClaude]);

  const value: ProjectContextValue = {
    project,
    features,
    tickets,
    tags,
    milestones,
    today,
    ...actions,
    openTicket,
    openFeature,
    openMilestone,
    selectTab,
    newTicket: setNewTicketPreset,
    notify,
  };
  // Each tab shows its own guide card; this is the button that brings it back.
  const guide = useGuide(tab === "plan" ? "plan" : "tickets");
  const now = nowSummary(milestones, features, tickets);
  const nowLeft = now.milestone ? countdown(now.milestone, today) : null;
  const nowDateTone = nowLeft ? milestoneDateTone(nowLeft) : null;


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
            <ProjectLogo project={project} size={28} />
            <h1 className="text-xl font-semibold">{project.name}</h1>
            <span className="rounded bg-[#f2f2f7] px-1.5 py-px font-mono text-[11px] font-semibold text-[#6e6c7d]">
              {project.key}
            </span>
            <ToneChip tone={PHASE_TONE[project.phase]}>{labelOf(PHASES, project.phase)}</ToneChip>
            <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-1 text-xs text-[#6e6c7d]">
              <span className="font-semibold text-[#8b8998]">Nyt:</span>
              {now.milestone && now.progress ? (
                <button
                  type="button"
                  onClick={() => openMilestone(now.milestone!.id)}
                  className="rounded px-1 py-0.5 text-left hover:bg-[#f2f2f6]"
                >
                  <span className="font-semibold text-[#29283a]">{now.milestone.name}</span>
                  {now.milestone.target_date && (
                    <span
                      className={nowDateTone ? "font-semibold" : ""}
                      style={nowDateTone ? { color: TONES[nowDateTone].text } : undefined}
                    >
                      {" · "}
                      {[shortDateFi(now.milestone.target_date), nowLeft ? countdownLabel(nowLeft) : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                  <span className="tabular-nums">
                    {" · "}Must {now.progress.must.done}/{now.progress.must.total}
                  </span>
                </button>
              ) : (
                <span>Ei milestonea</span>
              )}
              {now.inProgress > 0 && (
                <button
                  type="button"
                  onClick={() => selectTab("tickets")}
                  className="rounded px-1 py-0.5 font-semibold tabular-nums hover:bg-[#f2f2f6]"
                  style={{ color: TONES.violet.text }}
                >
                  {now.inProgress} työn alla
                </button>
              )}
              {now.triage > 0 && (
                <button
                  type="button"
                  onClick={() => selectTab("tickets")}
                  className="rounded px-1 py-0.5 font-semibold tabular-nums hover:bg-[#f2f2f6]"
                  style={{ color: TONES.amber.text }}
                >
                  {now.triage} triagessa
                </button>
              )}
            </p>
            <span className="ml-auto">
              {tab !== "notes" && <GuideButton open={guide.open} onToggle={guide.toggle} />}
            </span>
            <button
              className="rounded-lg p-1.5 text-[#6e6c7d] hover:bg-[#f2f2f6]"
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
          {tab === "plan" && <PlanTab />}
          {tab === "tickets" && <TicketsTab view={view} onViewChange={selectView} />}
          {tab === "notes" && <NotesTab />}
        </main>

        {/* Panels stack in this order: a feature opened from a milestone sits on top of it. */}
        {openMilestoneId && milestones.some((m) => m.id === openMilestoneId) && (
          <MilestonePanel key={openMilestoneId} milestoneId={openMilestoneId} />
        )}

        {openFeatureId && features.some((f) => f.id === openFeatureId) && (
          <FeaturePanel key={openFeatureId} featureId={openFeatureId} />
        )}

        {/* Rendered after the feature panel so a ticket opened from a feature sits on top. */}
        {openTicketId && tickets.some((t) => t.id === openTicketId) && (
          <TicketPanel key={openTicketId} ticketId={openTicketId} />
        )}

        {settingsOpen && <ProjectSettings onClose={() => setSettingsOpen(false)} />}

        {/* After the panels, so the dialog sits on top of the one it was opened from. */}
        {newTicketPreset && (
          <NewTicketDialog preset={newTicketPreset} onClose={() => setNewTicketPreset(null)} />
        )}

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
