"use client";

import { useCallback, useSyncExternalStore } from "react";

// Same-tab writes do not fire the browser's "storage" event, so the hook keeps
// its own listeners too.
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage blocked: behave as if nothing was saved
  }
}

const noop = () => () => {};

/** False on the server and during hydration, true afterwards. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}

/**
 * A string in localStorage that re-renders its readers when it changes.
 * It is null on the server and until hydration, so gate first-visit UI on
 * useHydrated() to avoid a flash.
 */
export function useLocalStorage(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const write = useCallback(
    (next: string | null) => {
      try {
        if (next === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, next);
      } catch {
        // storage blocked or full: the choice just is not remembered
      }
      for (const listener of listeners) listener();
    },
    [key],
  );
  return [value, write];
}
