"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, ExternalLink } from "lucide-react";
import {
  CLAUDE_MODELS,
  CLAUDE_STATE_LABELS,
  allowedRequests,
  appliedMigrations,
  isClaudeBusy,
  latestReport,
  parseRunnerSettings,
  previewOpenUrl,
  usagePill,
  type ClaudeModel,
  repoUnits,
  WAITING_FOR,
  previewStarting,
  type ClaudeRequest,
  type ClaudeState,
} from "@/lib/claude";
import type { Project, Ticket } from "@/lib/projects";
import { ClaudeReportView, ClaudeThread } from "./claude-thread";
import { useProject } from "./project-workspace";
import { useClaudeThread } from "./use-claude-thread";
import { Hint, dangerButton, ghostButton, inputClass, primaryButton, selectClass } from "./ui";

const STATE_COLOR: Record<ClaudeState, string> = {
  queued: "#8b8998",
  running: "#6c63ff",
  needs_input: "#e8a317",
  review: "#2f80ed",
  merging: "#6c63ff",
  merged: "#1f9d55",
  failed: "#c62f3a",
  cancelled: "#a8a6b5",
};

/** A small state label for ticket cards; nothing when Claude has not touched the ticket. */
export function ClaudeBadge({ ticket }: { ticket: Pick<Ticket, "claude_state"> }) {
  if (!ticket.claude_state || ticket.claude_state === "merged" || ticket.claude_state === "cancelled") return null;
  const color = STATE_COLOR[ticket.claude_state];
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color }}>
      <Bot size={12} aria-hidden />
      {CLAUDE_STATE_LABELS[ticket.claude_state]}
    </span>
  );
}

function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" });
}

function useElapsed(since: string | undefined, running: boolean): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!since) return "";
  const minutes = Math.max(0, Math.round((now - new Date(since).getTime()) / 60000));
  return `${minutes} min`;
}

export type RequestClaude = (
  ticketId: string,
  kind: ClaudeRequest,
  opts?: { body?: string; model?: ClaudeModel; costCap?: number },
) => Promise<boolean>;

/** Hand the ticket to Claude, follow its work, review and finish it (on its project page). */
export function ClaudeSection({ ticket }: { ticket: Ticket }) {
  const { project, requestClaude } = useProject();
  return <ClaudePanel ticket={ticket} project={project} requestClaude={requestClaude} />;
}

/** The ticket's Claude controls; also used on the Claude review page. */
export function ClaudePanel({
  ticket,
  project,
  requestClaude,
}: {
  ticket: Ticket;
  project: Pick<Project, "runner">;
  requestClaude: RequestClaude;
}) {
  const settings = parseRunnerSettings(project.runner);
  const busy = isClaudeBusy(ticket);
  const { runs, messages, totals, refresh } = useClaudeThread(ticket.id, busy);
  const [model, setModel] = useState<ClaudeModel>(ticket.claude_model ?? settings.default_model);
  const [cap, setCap] = useState(ticket.claude_cost_cap ?? settings.default_cost_cap);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  // A stopped preview is started by the runner; the button turns into the link once it has a port.
  const waitingPreview = previewStarting(ticket);
  const canPreview = repoUnits(settings).some((u) => u.preview_command);
  const allowed = allowedRequests(ticket);
  const report = latestReport(messages);
  const state = ticket.claude_state;

  // The report lands when the state changes; read the thread again then.
  const lastState = useRef(ticket.claude_state);
  useEffect(() => {
    if (lastState.current !== ticket.claude_state) {
      lastState.current = ticket.claude_state;
      refresh();
    }
  }, [ticket.claude_state, refresh]);

  const activeRun = runs.findLast((r) => r.state === "running");
  const elapsed = useElapsed(activeRun?.started_at, state === "running");
  const hasRun = runs.length > 0;

  async function send(kind: Parameters<typeof requestClaude>[1], opts?: Parameters<typeof requestClaude>[2]) {
    setSending(true);
    const ok = await requestClaude(ticket.id, kind, opts);
    setSending(false);
    if (ok) refresh();
    return ok;
  }

  async function sendReply() {
    const body = reply.trim();
    if (!body) return;
    if (await send("run", { body, model, costCap: cap })) setReply("");
  }

  function reject() {
    const applied = appliedMigrations(messages);
    const question = applied.length
      ? `Migraatio (${applied.join(", ")}) jää tietokantaan. Hylätäänkö silti? Voit myös pyytää Claudelta peruutusmigraation.`
      : "Hylätäänkö Clauden työ? Haara ja työkopio poistetaan.";
    if (window.confirm(question)) void send("reject");
  }

  // Running previews, one per app (repo "" in a single-repo project).
  const previews = Object.entries(ticket.preview_ports ?? {}).sort(([a], [b]) => a.localeCompare(b));
  if (previews.length === 0 && ticket.preview_port) previews.push(["", ticket.preview_port]);

  function openPreview(repo: string, port: number) {
    const unit = repoUnits(settings).find((u) => u.name === repo);
    // The report's path is for the app Claude previewed first; the others open at their own path.
    const path = previews[0]?.[0] === repo && report?.preview_path ? report.preview_path : (unit?.preview_path ?? settings.preview_path);
    window.open(previewOpenUrl(port, path, settings.preview_sign_in), "_blank");
  }

  const modelPicker = (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Malli"
        className={selectClass}
        value={model}
        onChange={(event) => setModel(event.target.value as ClaudeModel)}
      >
        {CLAUDE_MODELS.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1 text-xs text-[#6e6c7d]">
        Kattoraja $
        <input
          type="number"
          min={1}
          className={`${inputClass} h-9 w-20`}
          value={cap}
          onChange={(event) => setCap(Number(event.target.value) || 0)}
        />
      </label>
    </div>
  );

  return (
    <section aria-label="Claude" className="mx-5 my-3 space-y-3 rounded-xl border border-[#e4e3eb] p-3">
      <header className="flex items-center gap-2">
        <Bot size={16} className="text-[#6c63ff]" aria-hidden />
        <h3 className="text-sm font-semibold text-[#29283a]">Claude</h3>
        {state && (
          <span className="text-xs font-medium" style={{ color: STATE_COLOR[state] }}>
            {CLAUDE_STATE_LABELS[state]}
          </span>
        )}
        {hasRun && (
          <span className="ml-auto flex gap-1.5">
            <span className="rounded-full bg-[#f2f2f6] px-2 py-0.5 text-[11px] text-[#4a4858]">{usagePill(totals)}</span>
            <span className="rounded-full bg-[#f2f2f6] px-2 py-0.5 text-[11px] text-[#4a4858]">{totals.runs} ajoa</span>
          </span>
        )}
      </header>

      {(state === null || state === "cancelled") && (
        <div className="space-y-2">
          {modelPicker}
          <button
            type="button"
            className={primaryButton}
            disabled={!settings.local_folder || sending}
            onClick={() => void send("run", { model, costCap: cap })}
          >
            Valmis Claudelle
          </button>
          {!settings.local_folder && <Hint>Ilman kansiota tikettejä ei voi antaa Claudelle. Lisää se projektin asetuksiin.</Hint>}
        </div>
      )}

      {(state === "queued" || state === "running") && (
        <div className="flex items-center gap-3 text-sm text-[#29283a]">
          {ticket.claude_paused_until && new Date(ticket.claude_paused_until) > new Date() ? (
            <span>Odottaa käyttörajaa, jatkuu klo {hhmm(ticket.claude_paused_until)}</span>
          ) : state === "running" ? (
            <span>
              <span className="mr-1 inline-block h-2 w-2 animate-pulse rounded-full bg-[#6c63ff]" />
              Työskentelee… {elapsed}
            </span>
          ) : ticket.claude_error.startsWith(WAITING_FOR) ? (
            <span title="Claude aloittaa, kun nämä tiketit ovat valmiita ja julkaistu.">{ticket.claude_error}</span>
          ) : (
            <span>Jonossa</span>
          )}
          {allowed.includes("cancel") && ticket.claude_request !== "cancel" && (
            <button type="button" className={`${ghostButton} ml-auto`} onClick={() => void send("cancel")}>
              Peru
            </button>
          )}
        </div>
      )}

      {state === "merging" && <p className="text-sm text-[#29283a]">Yhdistetään mainiin…</p>}

      {state === "needs_input" && ticket.claude_input_kind === "migration" && report?.migration_sql && (
        <div className="space-y-2 rounded-lg bg-[#fff8e6] p-3">
          <p className="text-sm text-[#29283a]">Claude kirjoitti migraation. Se ajetaan tuotannon tietokantaan vasta, kun hyväksyt.</p>
          {report.destructive.map((line) => (
            <p key={line} className="text-sm font-semibold text-[#c62f3a]">
              ⚠ {line}
            </p>
          ))}
          <details>
            <summary className="cursor-pointer text-xs text-[#6e6c7d]">Näytä SQL</summary>
            <pre className="mt-1 max-h-64 overflow-auto rounded bg-white p-2 text-[11px]">{report.migration_sql}</pre>
          </details>
          <button type="button" className={primaryButton} disabled={sending} onClick={() => void send("apply_migration")}>
            Hyväksy ja aja migraatio
          </button>
        </div>
      )}

      {state === "needs_input" && ticket.claude_input_kind === "question" && report?.question && (
        <p className="rounded-lg bg-[#fff8e6] p-3 text-sm text-[#29283a]">{report.question}</p>
      )}

      {state === "needs_input" && (ticket.claude_input_kind === "merge_conflict" || ticket.claude_input_kind === "checks_failed") && (
        <p className="rounded-lg bg-[#fdecee] p-3 text-sm text-[#29283a]">
          {ticket.claude_input_kind === "merge_conflict"
            ? "Yhdistäminen mainiin törmäsi ristiriitaan. Mitään ei pushattu. Pyydä Claudea korjaamaan se."
            : "Tarkistukset eivät menneet läpi ennen yhdistämistä. Mitään ei pushattu."}
          {ticket.claude_error && <span className="mt-1 block font-mono text-xs">{ticket.claude_error}</span>}
        </p>
      )}

      {state === "failed" && (
        <p className="rounded-lg bg-[#fdecee] p-3 text-sm text-[#29283a]">
          Epäonnistui{ticket.claude_error ? `: ${ticket.claude_error}` : "."}
        </p>
      )}

      {state === "review" && report && <ClaudeReportView report={report} />}

      {state === "review" && (
        <div className="flex flex-wrap items-center gap-2">
          {!canPreview ? (
            <span className="text-xs text-[#8b8998]">Ei esikatselua: lisää esikatselukomento projektin asetuksiin.</span>
          ) : previews.length === 0 ? (
            <button type="button" className={ghostButton} onClick={() => void send("preview")} disabled={waitingPreview}>
              <ExternalLink size={14} />
              {waitingPreview ? "Käynnistetään… (build voi kestää pari minuuttia)" : "Avaa esikatselu"}
            </button>
          ) : (
            previews.map(([repo, port]) => (
              <button
                key={repo || "app"}
                type="button"
                className={ghostButton}
                onClick={() => openPreview(repo, port)}
                title={`localhost:${port}`}
              >
                <ExternalLink size={14} />
                {repo ? `Avaa ${repo}` : "Avaa esikatselu"}
              </button>
            ))
          )}
          <span className="ml-auto flex gap-2">
            <button type="button" className={dangerButton} onClick={reject} disabled={sending}>
              Hylkää
            </button>
            <button type="button" className={primaryButton} onClick={() => void send("merge")} disabled={sending}>
              {settings.repos.length > 0 ? "Valmis → julkaisu" : "Valmis → main"}
            </button>
          </span>
        </div>
      )}

      {(state === "needs_input" || state === "failed") && allowed.includes("reject") && (
        <button type="button" className={dangerButton} onClick={reject} disabled={sending}>
          Hylkää
        </button>
      )}

      {hasRun && allowed.includes("run") && state !== "cancelled" && (
        <div className="space-y-2">
          <textarea
            className={`${inputClass} h-20 py-2`}
            placeholder="Vastaa Claudelle…"
            value={reply}
            onChange={(event) => setReply(event.target.value)}
          />
          <div className="flex items-center gap-2">
            {state === "failed" && modelPicker}
            <button
              type="button"
              className={`${primaryButton} ml-auto`}
              disabled={!reply.trim() || sending}
              onClick={() => void sendReply()}
            >
              Lähetä
            </button>
          </div>
        </div>
      )}

      {messages.length > 0 && (
        <details className="border-t border-[#f0f0f5] pt-2">
          <summary className="cursor-pointer text-xs font-semibold text-[#6e6c7d]">Keskustelu ({messages.length})</summary>
          <div className="mt-2">
            <ClaudeThread messages={messages} />
          </div>
        </details>
      )}
    </section>
  );
}
