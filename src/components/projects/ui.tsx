"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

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
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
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
        className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl bg-white shadow-2xl"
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

/** Single-line "add" input: Enter submits a non-empty value and clears. */
export function AddInput({
  placeholder,
  onAdd,
  className = "",
}: {
  placeholder: string;
  onAdd: (value: string) => void;
  className?: string;
}) {
  const [value, setValue] = useState("");
  return (
    <input
      className={`${inputClass} ${className}`}
      placeholder={placeholder}
      aria-label={placeholder}
      value={value}
      maxLength={240}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        const clean = value.trim();
        if (!clean) return;
        onAdd(clean);
        setValue("");
      }}
    />
  );
}
