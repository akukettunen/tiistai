import { describe, expect, it } from "vitest";
import { isOutdated } from "./app-version";

describe("isOutdated", () => {
  it("a page is outdated when the server runs another build", () => {
    expect(isOutdated("bce5518", "c0ffee1")).toBe(true);
    expect(isOutdated("bce5518", "bce5518")).toBe(false);
  });
  it("never in local development, and not when the server could not be asked", () => {
    expect(isOutdated("dev", "c0ffee1")).toBe(false);
    expect(isOutdated("bce5518", "dev")).toBe(false);
    expect(isOutdated("bce5518", null)).toBe(false);
    expect(isOutdated("bce5518", "")).toBe(false);
  });
});
