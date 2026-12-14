"use client";

import { useState, type ReactNode } from "react";
import { CLAUDE_MODELS, type ClaudeModel, type RunnerSettings } from "@/lib/claude";
import { FolderPicker } from "./folder-picker";
import { Field, Hint, ghostButton, inputClass, selectClass } from "./ui";

/** Lines of a textarea as a list, blank lines dropped. */
function lines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * The project's settings for the Claude runner on the Mac. Only the folder is
 * required; every other capability is off while its field is empty.
 */
export function RunnerSettingsFields({
  value,
  onChange,
}: {
  value: RunnerSettings;
  onChange: (next: RunnerSettings) => void;
}) {
  const [picking, setPicking] = useState(false);

  function set<K extends keyof RunnerSettings>(key: K, next: RunnerSettings[K]) {
    onChange({ ...value, [key]: next });
  }

  function text(key: keyof RunnerSettings, label: string, placeholder: string, hint?: ReactNode) {
    return (
      <Field label={label}>
        <input
          className={`${inputClass} font-mono text-[13px]`}
          value={value[key] as string}
          placeholder={placeholder}
          onChange={(event) => set(key, event.target.value as never)}
        />
        {hint && <Hint className="mt-1">{hint}</Hint>}
      </Field>
    );
  }

  return (
    <details className="rounded-lg border border-[#e4e3eb] px-3 py-2" open={Boolean(value.local_folder)}>
      <summary className="cursor-pointer text-sm font-semibold text-[#29283a]">Claude</summary>
      <div className="mt-3 space-y-3">
        <div>
          <Field label="Kansio Macilla">
            <div className="flex gap-2">
              <input
                className={`${inputClass} font-mono text-[13px]`}
                value={value.local_folder}
                placeholder="/Users/…/koodi/sovellus"
                onChange={(event) => set("local_folder", event.target.value)}
              />
              <button
                type="button"
                className={`${ghostButton} shrink-0 border border-[#e4e3eb]`}
                aria-expanded={picking}
                onClick={() => setPicking((open) => !open)}
              >
                Valitse…
              </button>
            </div>
          </Field>
          {picking && (
            <FolderPicker
              initial={value.local_folder}
              onPick={(path) => {
                set("local_folder", path);
                setPicking(false);
              }}
              onClose={() => setPicking(false)}
            />
          )}
          <Hint className="mt-1">Ilman kansiota tikettejä ei voi antaa Claudelle.</Hint>
        </div>
        {text("base_branch", "Pohjahaara", "main")}
        {text("install_command", "Asennuskomento", "npm ci")}
        <Field label="Tarkistukset (yksi per rivi)">
          <textarea
            className={`${inputClass} h-24 py-2 font-mono text-[13px]`}
            value={value.check_commands.join("\n")}
            placeholder={"npm test\nnpm run lint\nnpx tsc --noEmit\nnpm run build"}
            onChange={(event) => set("check_commands", lines(event.target.value))}
          />
        </Field>
        {text("preview_command", "Esikatselukomento", "npm run dev -- -H 127.0.0.1 -p {port}", "Tyhjä = ei esikatselua eikä kuvakaappauksia.")}
        {text("preview_path", "Esikatselun polku", "/")}
        {text("migrations_folder", "Migraatiokansio", "supabase/migrations", "Tyhjä = ei migraatioiden hyväksyntää.")}
        {text("migration_apply_command", "Migraation ajokomento", 'psql -v ON_ERROR_STOP=1 --single-transaction "$DATABASE_URL" -f {file}')}
        <Field label="Kirjautuminen esikatseluun">
          <select
            className={`${selectClass} w-full`}
            value={value.preview_sign_in}
            onChange={(event) => set("preview_sign_in", event.target.value as RunnerSettings["preview_sign_in"])}
          >
            <option value="off">Pois (kirjaudut itse)</option>
            <option value="supabase">Supabase (Next.js-kehitysreitti)</option>
          </select>
        </Field>
        {text("secrets_file", "Salaisuustiedosto", ".env.local", "Annetaan vain esikatselulle, ei Claudelle.")}
        <Field label="Salaiset muuttujat (yksi per rivi)">
          <textarea
            className={`${inputClass} h-20 py-2 font-mono text-[13px]`}
            value={value.secret_vars.join("\n")}
            placeholder={"SUPABASE_SECRET_KEY\nDATABASE_URL"}
            onChange={(event) => set("secret_vars", lines(event.target.value))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Oletusmalli">
            <select
              className={`${selectClass} w-full`}
              value={value.default_model}
              onChange={(event) => set("default_model", event.target.value as ClaudeModel)}
            >
              {CLAUDE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Kustannusraja ($, arvio)">
            <input
              className={inputClass}
              type="number"
              min={1}
              step={1}
              value={value.default_cost_cap}
              onChange={(event) => set("default_cost_cap", Number(event.target.value) || 0)}
            />
          </Field>
        </div>
      </div>
    </details>
  );
}
