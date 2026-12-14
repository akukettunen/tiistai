import { describe, expect, it } from "vitest";
import { filterEnv, formatEnvFile, parseEnvFile } from "./env-file";

describe("parseEnvFile", () => {
  it("reads comments, quotes and export prefixes", () => {
    const text = [
      "# comment",
      "",
      "A=1",
      'B="two words"',
      "C='single # not comment'",
      "export D=4",
      "E=five # trailing",
      "URL=postgres://u:p@h:5432/db?x=1",
    ].join("\n");
    expect(parseEnvFile(text)).toEqual({
      A: "1",
      B: "two words",
      C: "single # not comment",
      D: "4",
      E: "five",
      URL: "postgres://u:p@h:5432/db?x=1",
    });
  });
});

describe("filterEnv", () => {
  it("drops listed secrets and keeps public ones", () => {
    const vars = { NEXT_PUBLIC_SUPABASE_URL: "u", SUPABASE_SECRET_KEY: "s", MCP_TOKEN: "t", OTHER: "o" };
    expect(filterEnv(vars, ["SUPABASE_SECRET_KEY", "MCP_TOKEN"])).toEqual({ NEXT_PUBLIC_SUPABASE_URL: "u", OTHER: "o" });
  });
});

describe("formatEnvFile", () => {
  it("round-trips through parseEnvFile", () => {
    const vars = { A: "1", B: "two words", C: 'has "quotes"' };
    expect(parseEnvFile(formatEnvFile(vars))).toEqual(vars);
  });
});
