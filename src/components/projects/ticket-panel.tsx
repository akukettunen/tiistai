"use client";

import type { JSONContent } from "@tiptap/react";
import { useState, type ReactNode } from "react";
import { Ban, ExternalLink, Trash2 } from "lucide-react";
import { DocEditor } from "@/components/doc-editor";
import { GUIDE, TICKET_DIALOG_GUIDE } from "@/lib/project-guide";
import { STATUS_TONE } from "@/lib/project-colors";
import {
  ALL_STATUSES,
  PRIORITIES,
  TICKET_TYPES,
  featureOptionGroups,
  isEmptyDoc,
  labelOf,
  openMilestones,
  ticketKey,
  type RichText,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from "@/lib/projects";
import { ticketPlan, ticketPlanPatch } from "@/lib/front-tickets";
import { weekStart } from "@/lib/planning";
import { Breadcrumb, type Crumb } from "./breadcrumb";
import { Checklist, ChecklistCount } from "./checklist";
import { ClaudeHandoff } from "./claude-handoff";
import { DependencyPicker } from "./dependency-picker";
import { useProject } from "./project-workspace";
import { TagPicker } from "./tag-picker";
import {
  EditableTitle,
  Hint,
  SidePanel,
  ToneDot,
  dangerButton,
  editorFrame,
  ghostButton,
  inputClass,
  selectClass,
  useDebouncedSave,
} from "./ui";

export function TicketPanel({ ticketId }: { ticketId: string }) {
  const {
    project,
    features,
    tickets,
    milestones,
    today,
    updateTicket,
    deleteTicket,
    setTicketTags,
    openTicket,
    openFeature,
    openMilestone,
    notify,
  } = useProject();
  const ticket = tickets.find((t) => t.id === ticketId);
  const saveDescription = useDebouncedSave<JSONContent>((content) =>
    void updateTicket(ticketId, { description: content as RichText }),
  );

  if (!ticket) return null;
  const key = ticketKey(project, ticket);
  const plan = ticketPlan(ticket, today);
  const feature = features.find((f) => f.id === ticket.feature_id);
  const featureMilestone = milestones.find((m) => m.id === feature?.milestone_id);
  // A shipped milestone takes nothing new; it is listed only when it is the current value.
  const milestoneOptions = [
    ...milestones.filter((m) => m.id === ticket.milestone_id && m.shipped_at !== null),
    ...openMilestones(milestones),
  ];

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(key);
      notify(`Kopioitu: ${key}`);
    } catch {
      notify("Kopiointi epäonnistui.");
    }
  }

  // The path to this ticket, leaving out the levels it does not have.
  const milestone = featureMilestone ?? (feature ? undefined : milestones.find((m) => m.id === ticket.milestone_id));
  const crumbs: Crumb[] = [];
  if (milestone) {
    crumbs.push({
      key: "milestone",
      label: milestone.name,
      onOpen: () => {
        openTicket(null);
        openFeature(null);
        openMilestone(milestone.id);
      },
    });
  }
  if (feature) {
    crumbs.push({
      key: "feature",
      label: feature.title,
      onOpen: () => {
        openTicket(null);
        openFeature(feature.id);
      },
    });
  }
  crumbs.push({
    key: "ticket",
    label: <span className="font-mono">{key}</span>,
    title: "Kopioi avain",
    onOpen: () => void copyKey(),
  });

  function remove() {
    if (window.confirm(`Poistetaanko tiketti ${key} pysyvästi? Tätä ei voi perua.`)) {
      void deleteTicket(ticket!.id);
    }
  }

  return (
    <SidePanel
      label={`Tiketti ${key}`}
      onClose={() => openTicket(null)}
      header={<Breadcrumb crumbs={crumbs} />}
    >
      <div className="px-3 pt-3">
        <EditableTitle value={ticket.title} onSave={(title) => void updateTicket(ticket.id, { title })} />
        {/* The same advice as in the new-ticket dialog, where the title is first written. */}
        <Hint className="px-2 pt-1">
          {TICKET_DIALOG_GUIDE.title} Esim. &quot;{TICKET_DIALOG_GUIDE.examples[0].good}&quot;, ei &quot;
          {TICKET_DIALOG_GUIDE.examples[0].bad}&quot;.
        </Hint>
      </div>

      <dl className="divide-y divide-[#f0f0f5] px-5 py-2">
        <Row label="Status">
          <span className="flex items-center gap-2">
            <ToneDot tone={STATUS_TONE[ticket.status]} label={labelOf(ALL_STATUSES, ticket.status)} />
          <select
            className={selectClass}
            aria-label="Status"
            value={ticket.status}
            onChange={(event) =>
              void updateTicket(ticket.id, { status: event.target.value as TicketStatus })
            }
          >
            {ALL_STATUSES.map((status) => (
              <option key={status.id} value={status.id}>
                {status.label}
              </option>
            ))}
          </select>
          </span>
        </Row>
        <Row label="Tyyppi">
          <select
            className={selectClass}
            aria-label="Tyyppi"
            value={ticket.type}
            onChange={(event) => void updateTicket(ticket.id, { type: event.target.value as TicketType })}
          >
            {TICKET_TYPES.map((type) => (
              <option key={type.id} value={type.id}>
                {type.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Prioriteetti">
          <select
            className={selectClass}
            aria-label="Prioriteetti"
            value={ticket.priority}
            onChange={(event) =>
              void updateTicket(ticket.id, { priority: event.target.value as TicketPriority })
            }
          >
            {PRIORITIES.map((priority) => (
              <option key={priority.id} value={priority.id}>
                {priority.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Feature">
          <select
            className={`${selectClass} max-w-full`}
            aria-label="Feature"
            value={ticket.feature_id ?? ""}
            onChange={(event) => void updateTicket(ticket.id, { feature_id: event.target.value || null })}
          >
            <option value="">Ei featurea</option>
            {/* Grouped like the outline, this ticket's milestone first: the list is every feature, not only that milestone's. */}
            {featureOptionGroups(
              features,
              milestones,
              ticket.feature_id,
              featureMilestone?.id ?? ticket.milestone_id,
            ).map((group) => (
              <optgroup key={group.key} label={group.label}>
                {group.features.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Row>
        <Row label="Milestone">
          {feature ? (
            <span className="text-sm text-[#6e6c7d]">
              {featureMilestone ? `${featureMilestone.name} (featuren kautta)` : "Featurella ei ole milestonea"}
            </span>
          ) : (
            <select
              className={`${selectClass} max-w-full`}
              aria-label="Milestone"
              value={ticket.milestone_id ?? ""}
              onChange={(event) => void updateTicket(ticket.id, { milestone_id: event.target.value || null })}
            >
              <option value="">Ei milestonea</option>
              {milestoneOptions.map((milestone) => (
                <option key={milestone.id} value={milestone.id}>
                  {milestone.name}
                </option>
              ))}
            </select>
          )}
        </Row>
        <Row label="Suunnitelma">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-grid grid-cols-3 gap-1 rounded-lg bg-[#f2f2f7] p-0.5">
              {(
                [
                  ["all", "none", "Ei"],
                  ["week", "week", "Tämä viikko"],
                  ["today", "today", "Tänään"],
                ] as const
              ).map(([column, value, text]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={plan === value}
                  onClick={() => {
                    if (plan !== value) void updateTicket(ticket.id, ticketPlanPatch(column, today));
                  }}
                  className={`h-7 rounded-md px-2.5 text-xs font-semibold ${
                    plan === value ? "bg-white text-[#29283a] shadow-sm" : "text-[#6e6c7d] hover:text-[#29283a]"
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
            <input
              type="date"
              aria-label="Suunniteltu päivä"
              className={`${inputClass} w-auto`}
              value={ticket.planned_day ?? ""}
              onChange={(event) => {
                const day = event.target.value;
                void updateTicket(
                  ticket.id,
                  day ? { planned_day: day, planned_week: weekStart(day) } : { planned_day: null },
                );
              }}
            />
          </div>
        </Row>
        <Row label="Alue">
          <TagPicker kind="area" selected={ticket.tag_ids} onChange={(ids) => void setTicketTags(ticket.id, ids)} />
        </Row>
        <Row label="Tagit">
          <TagPicker kind="label" selected={ticket.tag_ids} onChange={(ids) => void setTicketTags(ticket.id, ids)} />
        </Row>
        <Row label="Riippuu">
          <DependencyPicker ticketId={ticket.id} notify={notify} />
        </Row>
        <Row label="Branch">
          <TextField
            key={ticket.branch}
            label="Branch"
            value={ticket.branch}
            mono
            onSave={(branch) => void updateTicket(ticket.id, { branch })}
          />
        </Row>
        <Row label="PR">
          <div className="flex items-center gap-1">
            <TextField
              key={ticket.pr_url}
              label="PR URL"
              value={ticket.pr_url}
              placeholder="https://…"
              onSave={(pr_url) => void updateTicket(ticket.id, { pr_url })}
            />
            {/^https?:\/\//.test(ticket.pr_url) && (
              <a
                href={ticket.pr_url}
                target="_blank"
                rel="noreferrer"
                aria-label="Avaa PR"
                className="rounded-lg p-1.5 text-[#6c63ff] hover:bg-[#f3f2ff]"
              >
                <ExternalLink size={15} />
              </a>
            )}
          </div>
        </Row>
      </dl>

      <ClaudeHandoff ticket={ticket} />

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold text-[#6e6c7d]">
          Tehtävät <ChecklistCount items={ticket.checklist} />
        </h3>
        <Checklist items={ticket.checklist} onChange={(checklist) => void updateTicket(ticket.id, { checklist })} />
      </section>

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">Kuvaus</h3>
        {isEmptyDoc(ticket.description) && <Hint className="mb-2">{GUIDE.ticket.good}</Hint>}
        <div className={editorFrame}>
          <DocEditor
            content={ticket.description as JSONContent}
            onChange={saveDescription}
            images
            onImageError={notify}
          />
        </div>
        <Hint className="mt-1.5">Kuvan voi raahata tai liittää (⌘V) kuvaukseen.</Hint>
      </section>

      <div className="flex items-center gap-2 border-t border-[#f0f0f5] px-5 py-3">
        {ticket.status !== "cancelled" && (
          <button className={ghostButton} onClick={() => void updateTicket(ticket.id, { status: "cancelled" })}>
            <Ban size={15} /> Peru tiketti
          </button>
        )}
        <button className={`${dangerButton} ml-auto`} onClick={remove}>
          <Trash2 size={15} /> Poista
        </button>
      </div>
    </SidePanel>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] items-center gap-2 py-2">
      <dt className="text-xs font-semibold text-[#6e6c7d]">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** Text input that saves on blur or Enter. Remount (key) to reset from outside. */
function TextField({
  label,
  value,
  placeholder,
  mono = false,
  onSave,
}: {
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  function commit() {
    const next = draft.trim();
    if (next !== value) onSave(next);
  }

  return (
    <input
      className={`${inputClass} ${mono ? "font-mono text-[13px]" : ""}`}
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}
