/**
 * The runner's own settings, from ~/.tiistai-runner/config.env (written by
 * install.sh from Tiistai's .env.local, mode 600).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnvFile } from "./env-file";

export type RunnerConfig = {
  supabaseUrl: string;
  secretKey: string;
  ownerId: string;
  /** ~/.tiistai-runner */
  home: string;
  runLimit: number;
  previewLimit: number;
  portRange: [number, number];
  /** CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token` (subscription, not an API key). */
  oauthToken?: string;
};

export const RUNNER_HOME = join(homedir(), ".tiistai-runner");

export function configFromVars(vars: Record<string, string>, home = RUNNER_HOME): RunnerConfig {
  const need = (key: string) => {
    const value = vars[key];
    if (!value) throw new Error(`${key} puuttuu tiedostosta ${join(home, "config.env")}`);
    return value;
  };
  const num = (key: string, fallback: number) => {
    const n = Number(vars[key]);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    supabaseUrl: need("SUPABASE_URL"),
    secretKey: need("SUPABASE_SECRET_KEY"),
    ownerId: need("OWNER_ID"),
    home,
    runLimit: num("RUN_LIMIT", 6),
    previewLimit: num("PREVIEW_LIMIT", 4),
    portRange: [num("PORT_FROM", 3100), num("PORT_TO", 3199)],
    oauthToken: vars.CLAUDE_CODE_OAUTH_TOKEN || undefined,
  };
}

export function loadConfig(home = RUNNER_HOME): RunnerConfig {
  return configFromVars(parseEnvFile(readFileSync(join(home, "config.env"), "utf8")), home);
}
