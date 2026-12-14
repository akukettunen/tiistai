/**
 * dotenv files: read a project's secrets file, drop the variables Claude must
 * not see, and write the rest into the ticket's worktree.
 */

export type EnvVars = Record<string, string>;

export function parseEnvFile(text: string): EnvVars {
  const vars: EnvVars = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rest] = match;
    let value = rest;
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.lastIndexOf(quote) > 0) {
      value = value.slice(1, value.lastIndexOf(quote));
      if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    vars[key] = value;
  }
  return vars;
}

/** The variables without the listed secret names. */
export function filterEnv(vars: EnvVars, secretNames: string[]): EnvVars {
  const secret = new Set(secretNames);
  return Object.fromEntries(Object.entries(vars).filter(([key]) => !secret.has(key)));
}

export function formatEnvFile(vars: EnvVars): string {
  return (
    Object.entries(vars)
      .map(([key, value]) => `${key}="${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`)
      .join("\n") + "\n"
  );
}
