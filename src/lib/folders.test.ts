import { describe, expect, it } from "vitest";
import { NO_RUNNER, breadcrumb, fallsBackToHome, startPath } from "./folders";

describe("fallsBackToHome", () => {
  it("only the folder the picker opened at falls back to home when it cannot be listed", () => {
    expect(fallsBackToHome({ path: "/Users/x/gone", fromStart: true, error: "Kansiota ei löydy" })).toBe(true);
  });

  it("navigation errors are shown, not hidden by a jump home", () => {
    expect(fallsBackToHome({ path: "/Users/x/a", fromStart: false, error: "Kansiota ei löydy" })).toBe(false);
  });

  it("no fallback at home itself or when the runner does not answer", () => {
    expect(fallsBackToHome({ path: "", fromStart: true, error: "Kansiota ei löydy" })).toBe(false);
    expect(fallsBackToHome({ path: "/a", fromStart: true, error: NO_RUNNER })).toBe(false);
  });
});

describe("breadcrumb", () => {
  it("starts at ~ and adds each folder below home", () => {
    const listing = { home: "/Users/x", path: "/Users/x/Desktop/t", parent: "/Users/x/Desktop", folders: [] };
    expect(breadcrumb(listing)).toEqual([
      { label: "~", path: "/Users/x" },
      { label: "Desktop", path: "/Users/x/Desktop" },
      { label: "t", path: "/Users/x/Desktop/t" },
    ]);
  });

  it("is just ~ at home", () => {
    expect(breadcrumb({ home: "/Users/x", path: "/Users/x", parent: null, folders: [] })).toEqual([
      { label: "~", path: "/Users/x" },
    ]);
  });
});

describe("startPath", () => {
  it("uses an absolute folder and trims it", () => {
    expect(startPath(" /a ")).toBe("/a");
  });

  it("falls back to home for empty or relative values", () => {
    expect(startPath("")).toBe("");
    expect(startPath("relative")).toBe("");
  });
});
