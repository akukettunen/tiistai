/**
 * Which build this page runs, and whether a newer one is live. The version is
 * the commit Amplify built (amplify.yml writes it to .env.production); "dev"
 * locally, where nothing is ever outdated.
 */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "dev";

const DEV = "dev";

export function isOutdated(own: string, server: string | null): boolean {
  if (!server || own === DEV || server === DEV) return false;
  return own !== server;
}

// The page's latest answer, shared by the notice bar and the save guards.
let outdated = false;
const listeners = new Set<() => void>();

export function pageIsOutdated(): boolean {
  return outdated;
}

export function setPageOutdated(value: boolean) {
  if (value === outdated) return;
  outdated = value;
  for (const listener of listeners) listener();
}

export function subscribeOutdated(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const OUTDATED_TEXT = "Sovelluksesta on julkaistu uusi versio. Lataa sivu uudelleen ennen kuin tallennat.";
