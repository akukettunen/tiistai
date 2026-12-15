import { describe, expect, it } from "vitest";
import { parseTicketKey } from "./dependencies";

describe("parseTicketKey", () => {
  it("reads a ticket key, any case and spacing", () => {
    expect(parseTicketKey("SUP-3")).toEqual({ projectKey: "SUP", number: 3 });
    expect(parseTicketKey(" sup-12 ")).toEqual({ projectKey: "SUP", number: 12 });
  });
  it("anything else is a title search", () => {
    expect(parseTicketKey("mainokset")).toBeNull();
    expect(parseTicketKey("SUP-")).toBeNull();
    expect(parseTicketKey("SUP 3 x")).toBeNull();
  });
});
