"use client";

import { useState } from "react";
import { isFeatureFinished, openMilestones } from "@/lib/projects";
import { useProject } from "./project-workspace";
import { Dialog, ghostButton, primaryButton, selectClass } from "./ui";

/**
 * Confirms shipping a milestone. Says plainly what is not finished and asks
 * where it goes: the shipped milestone keeps only finished work.
 */
export function ShipDialog({ milestoneId, onClose }: { milestoneId: string; onClose: () => void }) {
  const { milestones, features, tickets, shipMilestone, openMilestone } = useProject();
  const milestone = milestones.find((m) => m.id === milestoneId);
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);

  if (!milestone) return null;

  const own = features.filter((f) => f.milestone_id === milestone.id);
  const finished = own.filter((f) => isFeatureFinished(f, tickets));
  const unfinished = own.filter((f) => !isFeatureFinished(f, tickets));
  const openLoose = tickets.filter(
    (t) => t.feature_id === null && t.milestone_id === milestone.id && t.status !== "done" && t.status !== "cancelled",
  );
  const unchecked = milestone.checklist.filter((item) => !item.done);
  const targets = openMilestones(milestones).filter((m) => m.id !== milestone.id);
  const moves = unfinished.length > 0 || openLoose.length > 0;

  async function ship() {
    setSaving(true);
    const ok = await shipMilestone(milestone!.id, target || null);
    setSaving(false);
    if (ok) {
      onClose();
      openMilestone(null);
    }
  }

  return (
    <Dialog title={`Julkaise ${milestone.name}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p>
          Valmiita featureita: <strong>{finished.length}</strong>. Ne merkitään julkaistuiksi ja jäävät tähän
          milestoneen.
        </p>

        {unchecked.length > 0 && (
          <div className="rounded-xl border border-[#f5d9a8] bg-[#fffaf0] px-3 py-2">
            <p className="font-semibold text-[#92400e]">Checklistissä on {unchecked.length} tekemätöntä kohtaa:</p>
            <ul className="mt-1 list-disc pl-5 text-[#92400e]">
              {unchecked.map((item, index) => (
                <li key={index}>{item.text}</li>
              ))}
            </ul>
          </div>
        )}

        {moves && (
          <div className="rounded-xl border border-[#f5d9a8] bg-[#fffaf0] px-3 py-2">
            <p className="font-semibold text-[#92400e]">Kesken jäävä työ siirtyy pois tästä milestonesta:</p>
            <ul className="mt-1 list-disc pl-5 text-[#92400e]">
              {unfinished.map((feature) => (
                <li key={feature.id}>{feature.title}</li>
              ))}
              {openLoose.length > 0 && <li>{openLoose.length} irrallista avointa tikettiä</li>}
            </ul>
            <label className="mt-3 flex items-center gap-2 text-xs font-semibold text-[#6e6c7d]">
              Siirrä
              <select
                className={`${selectClass} min-w-0 flex-1`}
                aria-label="Minne kesken jäävä työ siirretään"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              >
                <option value="">Myöhemmin (ei milestonea)</option>
                {targets.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={ghostButton} onClick={onClose}>
            Peruuta
          </button>
          <button type="button" className={primaryButton} disabled={saving} onClick={() => void ship()}>
            Julkaise
          </button>
        </div>
      </div>
    </Dialog>
  );
}
