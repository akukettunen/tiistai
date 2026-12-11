import { describe, expect, it } from "vitest";
import {
  MAX_TICKET_IMAGE_BYTES,
  docWithImages,
  ticketImagePath,
  ticketImageProblem,
  ticketImagePaths,
} from "./ticket-images";

const file = (type: string, size = 1000, name = "shot.png") => ({ type, size, name });

describe("ticketImageProblem", () => {
  it("accepts screenshots and photos", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) {
      expect(ticketImageProblem(file(type))).toBeNull();
    }
  });

  it("rejects files that are not images the browser can show", () => {
    expect(ticketImageProblem(file("application/pdf"))).toMatch(/kuva/i);
    expect(ticketImageProblem(file("image/heic"))).toMatch(/kuva/i);
    expect(ticketImageProblem(file("image/svg+xml"))).toMatch(/kuva/i);
  });

  it("rejects images over the size limit", () => {
    expect(ticketImageProblem(file("image/png", MAX_TICKET_IMAGE_BYTES))).toBeNull();
    expect(ticketImageProblem(file("image/png", MAX_TICKET_IMAGE_BYTES + 1))).toMatch(/10 Mt/);
  });
});

describe("ticketImagePath", () => {
  it("puts the image in the owner's folder with an extension from its type", () => {
    expect(ticketImagePath("owner-1", "abc", "image/png")).toBe("owner-1/abc.png");
    expect(ticketImagePath("owner-1", "abc", "image/jpeg")).toBe("owner-1/abc.jpg");
  });
});

describe("docWithImages", () => {
  const image = (path: string) => ({ type: "ticketImage", attrs: { path, alt: "" } });

  it("appends images after the notes", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hei" }] }] };
    expect(docWithImages(doc, ["o/a.png", "o/b.png"]).content).toEqual([
      doc.content[0],
      image("o/a.png"),
      image("o/b.png"),
    ]);
  });

  it("leaves no empty paragraph before the images when there are no notes", () => {
    expect(docWithImages({ type: "doc", content: [{ type: "paragraph" }] }, ["o/a.png"]).content).toEqual([
      image("o/a.png"),
    ]);
  });

  it("returns the document unchanged without images", () => {
    const doc = { type: "doc", content: [{ type: "paragraph" }] };
    expect(docWithImages(doc, [])).toBe(doc);
  });
});

describe("ticketImagePaths", () => {
  it("finds every image in a document, nested ones too", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "ticketImage", attrs: { path: "o/a.png" } },
        { type: "blockquote", content: [{ type: "ticketImage", attrs: { path: "o/b.png" } }] },
        { type: "paragraph" },
      ],
    };
    expect(ticketImagePaths(doc)).toEqual(["o/a.png", "o/b.png"]);
  });

  it("copes with a missing or malformed document", () => {
    expect(ticketImagePaths(null)).toEqual([]);
    expect(ticketImagePaths({ type: "doc" })).toEqual([]);
  });
});
