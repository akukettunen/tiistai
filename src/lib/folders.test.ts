import { describe, expect, it } from "vitest";
import { breadcrumb, startPath } from "./folders";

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
