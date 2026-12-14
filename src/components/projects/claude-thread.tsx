"use client";

import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import type { ClaudeReport, TicketMessage } from "@/lib/claude";
import { ticketImageUrl } from "@/components/ticket-image";

function Screenshot({ path, caption }: { path: string; caption: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void ticketImageUrl(path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path]);
  return (
    <figure className="w-40 shrink-0">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed URL from private storage */}
          <img src={url} alt={caption} className="h-24 w-40 rounded-lg border border-[#e4e3eb] object-cover object-top" />
        </a>
      ) : (
        <div className="h-24 w-40 rounded-lg bg-[#f2f2f6]" />
      )}
      {caption && <figcaption className="mt-1 text-[11px] leading-4 text-[#6e6c7d]">{caption}</figcaption>}
    </figure>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="mb-1 text-xs font-semibold text-[#6e6c7d]">{title}</h4>
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-[#29283a]">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** One Claude report: brief, problems, how to test, screenshots, check results. */
export function ClaudeReportView({ report }: { report: ClaudeReport }) {
  return (
    <div className="space-y-3">
      {report.brief && (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-[#6e6c7d]">Yhteenveto</h4>
          <p className="whitespace-pre-wrap text-sm text-[#29283a]">{report.brief}</p>
        </div>
      )}
      {report.changed_repos && (
        <p className="text-xs text-[#4a4858]">
          <span className="font-semibold text-[#6e6c7d]">Muutetut repot: </span>
          {report.changed_repos.length > 0
            ? report.changed_repos.map((r) => `${r.name} → ${r.base_branch}`).join(", ")
            : "ei muutoksia"}
        </p>
      )}
      <List title="Mahdolliset ongelmat" items={report.problems} />
      <List title="Testattavaksi" items={report.how_to_test} />
      {report.screenshots.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {report.screenshots.map((s) => (
            <Screenshot key={s.path} path={s.path} caption={s.caption} />
          ))}
        </div>
      )}
      {report.checks.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {report.checks.map((c) => (
            <span
              key={`${c.repo ?? ""}:${c.command}`}
              title={c.ok ? c.command : `${c.command}\n\n${c.output_tail}`}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] ${
                c.ok ? "bg-[#e7f6ec] text-[#1f7a3d]" : "bg-[#fdecee] text-[#c62f3a]"
              }`}
            >
              {c.ok ? <Check size={12} /> : <X size={12} />}
              {c.repo && <span className="font-sans font-semibold">{c.repo}:</span>}
              {c.command}
            </span>
          ))}
        </div>
      )}
      {report.checks.some((c) => !c.ok) && (
        <details className="text-xs">
          <summary className="cursor-pointer text-[#c62f3a]">Epäonnistuneiden tarkistusten tuloste</summary>
          {report.checks
            .filter((c) => !c.ok)
            .map((c) => (
              <pre
                key={`${c.repo ?? ""}:${c.command}`}
                className="mt-1 max-h-48 overflow-auto rounded bg-[#f7f7fb] p-2 text-[11px]"
              >
                {`${c.repo ? `${c.repo}/ ` : ""}$ ${c.command}\n${c.output_tail}`}
              </pre>
            ))}
        </details>
      )}
    </div>
  );
}

function when(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("fi-FI", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The ticket's conversation with Claude, oldest first. */
export function ClaudeThread({ messages }: { messages: TicketMessage[] }) {
  if (messages.length === 0) return null;
  return (
    <ol className="space-y-3">
      {messages.map((m) => (
        <li key={m.id}>
          {m.author === "runner" ? (
            <p className="text-xs text-[#8b8998]">
              {when(m.created_at)} · {m.body}
            </p>
          ) : (
            <div
              className={`rounded-lg px-3 py-2 ${m.author === "developer" ? "bg-[#f2f1ff]" : "border border-[#e4e3eb]"}`}
            >
              <div className="mb-1 text-[11px] font-semibold text-[#6e6c7d]">
                {m.author === "developer" ? "Sinä" : "Claude"} · {when(m.created_at)}
              </div>
              {m.body && <p className="whitespace-pre-wrap text-sm text-[#29283a]">{m.body}</p>}
              {m.report && <ClaudeReportView report={m.report} />}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
