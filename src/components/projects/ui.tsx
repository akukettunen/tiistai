"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { TONES, type Tone } from "@/lib/project-colors";
import { LOGO_SIZE, cropSquare, isValidLogo } from "@/lib/projects";

export const inputClass =
  "h-9 w-full rounded-lg border border-[#e4e3eb] bg-white px-3 text-sm outline-none focus:border-[#6c63ff]";
export const selectClass =
  "h-9 rounded-lg border border-[#e4e3eb] bg-white px-2 text-sm outline-none focus:border-[#6c63ff]";
export const primaryButton =
  "inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#6c63ff] px-3.5 text-sm font-semibold text-white hover:bg-[#5b52e6] disabled:opacity-50";
export const ghostButton =
  "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-[#6e6c7d] hover:bg-[#f2f2f6] hover:text-[#29283a]";
export const dangerButton =
  "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-[#c62f3a] hover:bg-[#fdecee]";

/** Frame for a DocEditor inside a panel: a compact editor instead of a full page. */
export const editorFrame =
  "rounded-xl border border-[#e4e3eb] [&_.doc-editor]:min-h-32 [&_.doc-editor]:text-[0.95rem]";

export const PROJECT_COLORS = [
  "#6c63ff",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#e5484d",
  "#d946ef",
  "#64748b",
];

// Open dialogs and panels, oldest first. Esc closes only the topmost one.
const escapeStack: { close: () => void }[] = [];

function onEscapeKey(event: KeyboardEvent) {
  // A field inside may already have handled Esc (cancel an edit, close a popover).
  if (event.key !== "Escape" || event.defaultPrevented) return;
  escapeStack[escapeStack.length - 1]?.close();
}

/** Closes on Esc when this is the topmost open dialog or panel. */
function useEscape(onClose: () => void) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const entry = { close: () => closeRef.current() };
    if (escapeStack.length === 0) window.addEventListener("keydown", onEscapeKey);
    escapeStack.push(entry);
    return () => {
      escapeStack.splice(escapeStack.indexOf(entry), 1);
      if (escapeStack.length === 0) window.removeEventListener("keydown", onEscapeKey);
    };
  }, []);
}

/** Centered modal dialog. */
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEscape(onClose);
  return (
    <div
      className="fixed inset-0 z-70 grid place-items-center bg-[#29283a]/30 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`max-h-[calc(100vh-2rem)] w-full overflow-y-auto rounded-2xl bg-white shadow-2xl ${
          wide ? "max-w-3xl" : "max-w-md"
        }`}
      >
        <div className="flex items-center border-b border-[#f0f0f5] px-5 py-3.5">
          <h2 className="text-base font-semibold text-[#29283a]">{title}</h2>
          <button
            className="ml-auto rounded-lg p-1.5 text-[#6e6c7d] hover:bg-[#f2f2f6]"
            onClick={onClose}
            aria-label="Sulje"
          >
            <X size={18} />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

/** Right-side panel for one feature or ticket. */
export function SidePanel({
  label,
  onClose,
  header,
  children,
}: {
  label: string;
  onClose: () => void;
  header: ReactNode;
  children: ReactNode;
}) {
  useEscape(onClose);
  return (
    <div
      className="fixed inset-0 z-60 flex justify-end bg-[#29283a]/20"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b border-[#f0f0f5] px-5 py-3">
          {header}
          <button
            className="ml-auto rounded-lg p-1.5 text-[#6e6c7d] hover:bg-[#f2f2f6]"
            onClick={onClose}
            aria-label="Sulje"
          >
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </aside>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">{label}</span>
      {children}
    </label>
  );
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Väri">
      {PROJECT_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          onClick={() => onChange(color)}
          className={`size-7 rounded-full ring-offset-2 ${value === color ? "ring-2 ring-[#29283a]" : ""}`}
          style={{ backgroundColor: color }}
        />
      ))}
    </div>
  );
}

/**
 * Returns a function that saves the latest value `delay` ms after the last
 * call. A pending save is flushed when the component unmounts, so closing a
 * panel right after typing does not lose the edit.
 */
export function useDebouncedSave<T>(save: (value: T) => void, delay = 600): (value: T) => void {
  const saveRef = useRef(save);
  const pending = useRef<{ value: T } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    saveRef.current = save;
  });

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (pending.current) saveRef.current(pending.current.value);
    },
    [],
  );

  return useCallback(
    (value: T) => {
      pending.current = { value };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const next = pending.current;
        pending.current = null;
        if (next) saveRef.current(next.value);
      }, delay);
    },
    [delay],
  );
}

/** A heading that turns into an input on click; saves on Enter or blur. */
export function EditableTitle({
  value,
  onSave,
  className = "text-xl font-semibold leading-7",
}: {
  value: string;
  onSave: (value: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  function commit() {
    const next = draft?.trim();
    setDraft(null);
    if (next && next !== value) onSave(next);
  }

  if (draft === null) {
    return (
      <h2
        className={`${className} cursor-text rounded-lg px-2 py-1 hover:bg-[#f7f7fb]`}
        onClick={() => setDraft(value)}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "Enter") setDraft(value);
        }}
      >
        {value}
      </h2>
    );
  }
  return (
    <input
      className={`${className} w-full rounded-lg border border-[#6c63ff] px-2 py-1 outline-none`}
      value={draft}
      maxLength={240}
      autoFocus
      aria-label="Otsikko"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape") {
          event.preventDefault();
          setDraft(null);
        }
      }}
    />
  );
}

/**
 * Single-line "add" input: Enter submits a non-empty value and clears.
 * `hint` says what a good one looks like; it shows only while the input has
 * focus, because these inputs repeat on a page.
 */
export function AddInput({
  placeholder,
  onAdd,
  className = "",
  hint,
}: {
  placeholder: string;
  onAdd: (value: string) => void;
  className?: string;
  hint?: string;
}) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const hintId = useId();
  return (
    <div className={className}>
      <input
        className={inputClass}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-describedby={hint && focused ? hintId : undefined}
        value={value}
        maxLength={240}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          const clean = value.trim();
          if (!clean) return;
          onAdd(clean);
          setValue("");
        }}
      />
      {hint && focused && (
        <p id={hintId} className="mt-1 px-1 text-xs leading-4 text-[#8b8998]">
          {hint}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Colour: one tone per meaning (see src/lib/project-colors.ts)
// ---------------------------------------------------------------------------

/** A small label in a tone. `solid` fills it with the strong colour; `outline` keeps it white. */
export function ToneChip({
  tone,
  children,
  solid = false,
  outline = false,
  title,
}: {
  tone: Tone;
  children: ReactNode;
  solid?: boolean;
  outline?: boolean;
  title?: string;
}) {
  const colors = TONES[tone];
  const style = solid
    ? { backgroundColor: colors.strong, color: "#ffffff" }
    : outline
      ? { color: colors.text, boxShadow: `inset 0 0 0 1px ${colors.strong}55` }
      : { backgroundColor: colors.tint, color: colors.text };
  return (
    <span
      title={title}
      className="inline-flex shrink-0 items-center rounded px-1.5 py-px text-[11px] font-semibold leading-4"
      style={style}
    >
      {children}
    </span>
  );
}

/** A coloured dot that still says what it means to a screen reader. */
export function ToneDot({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ backgroundColor: TONES[tone].strong }}
    />
  );
}

/** Done out of total as a thin bar: green on grey. Nothing when there is nothing to count. */
export function ProgressBar({ done, total, label }: { done: number; total: number; label: string }) {
  if (total === 0) return null;
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className="inline-block h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-[#e4e3eb] align-middle"
    >
      <span
        className="block h-full rounded-full"
        style={{ width: `${Math.round((done / total) * 100)}%`, backgroundColor: TONES.green.strong }}
      />
    </span>
  );
}

/** The "+ Tiketti" button that opens the new-ticket dialog. */
export function AddTicketButton({ onClick, label = "Tiketti" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#6c63ff] hover:bg-[#f3f2ff]"
    >
      <Plus size={14} /> {label}
    </button>
  );
}

/** Small grey guidance text beside an input or above an empty description. */
export function Hint({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`text-xs leading-4 text-[#8b8998] ${className}`}>{children}</p>;
}

// ---------------------------------------------------------------------------
// Project logos
// ---------------------------------------------------------------------------

/**
 * Reads an image file and returns it as a LOGO_SIZE px square PNG data URL,
 * centre-cropped. Throws an Error with a Finnish message for anything that is
 * not a readable image. Drawing through a canvas also flattens SVGs to pixels.
 */
export async function fileToLogo(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Valitse kuvatiedosto (PNG, JPG, SVG tai WebP).");
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Kuvaa ei voitu lukea."));
      element.src = url;
    });
    // An SVG without intrinsic size reports 0; treat it as already square.
    const { sx, sy, size } = cropSquare(image.naturalWidth || LOGO_SIZE, image.naturalHeight || LOGO_SIZE);
    const canvas = document.createElement("canvas");
    canvas.width = LOGO_SIZE;
    canvas.height = LOGO_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Kuvaa ei voitu käsitellä.");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, sx, sy, size, size, 0, 0, LOGO_SIZE, LOGO_SIZE);
    const logo = canvas.toDataURL("image/png");
    if (!isValidLogo(logo)) throw new Error("Kuva on liian suuri.");
    return logo;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The project's logo as a rounded square, or its colour dot when it has none. */
export function ProjectLogo({
  project,
  size = 24,
}: {
  project: { logo: string | null; color: string };
  size?: number;
}) {
  if (project.logo && isValidLogo(project.logo)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a tiny inline data URL; next/image adds nothing
      <img
        src={project.logo}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-md border border-[#e5e5ec] bg-white object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span className="grid shrink-0 place-items-center" style={{ width: size, height: size }} aria-hidden>
      <span className="size-3 rounded-full" style={{ backgroundColor: project.color }} />
    </span>
  );
}

/** Choose, preview and remove a project logo. */
export function LogoPicker({
  value,
  color,
  onChange,
}: {
  value: string | null;
  color: string;
  onChange: (logo: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    try {
      onChange(await fileToLogo(file));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Kuvaa ei voitu lukea.");
    }
  }

  return (
    <div>
      <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">Logo</span>
      <div className="flex items-center gap-3">
        <ProjectLogo project={{ logo: value, color }} size={40} />
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/svg+xml,image/webp"
          className="sr-only"
          aria-label="Logo-tiedosto"
          onChange={(event) => {
            void pick(event.target.files?.[0]);
            // Allow picking the same file again after removing it.
            event.target.value = "";
          }}
        />
        <button type="button" className={ghostButton} onClick={() => input.current?.click()}>
          {value ? "Vaihda" : "Valitse kuva"}
        </button>
        {value && (
          <button type="button" className={dangerButton} onClick={() => onChange(null)}>
            Poista logo
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-1 text-sm text-[#c62f3a]">
          {error}
        </p>
      )}
    </div>
  );
}
