import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { chunkDocument, HybridRetriever } from "../src/core";
import { loadBuffer, slug } from "../src/server/loaders";

describe("document loaders", () => {
  it("makes stable, URL-safe ids from German file names", () => {
    expect(slug("Reisekosten Übersicht 2026.pdf")).toBe("reisekosten-uebersicht-2026");
  });

  it("uses the Markdown H1 as title", async () => {
    const doc = await loadBuffer("x.md", new TextEncoder().encode("# Kantinenordnung\r\n\r\nText"));
    expect(doc.title).toBe("Kantinenordnung");
    expect(doc.text).not.toContain("\r");
  });

  it("extracts PDF text with page numbers for citations", async () => {
    const doc = await loadBuffer("fahrzeugrichtlinie.pdf", await readFile("test/fixtures/fahrzeugrichtlinie.pdf"));
    expect(doc.pageStarts).toHaveLength(2);
    const [hit] = new HybridRetriever(chunkDocument(doc)).search("Womit wird getankt? Tankkarte");
    expect(hit!.chunk.text).toContain("Tankkarte");
    expect(hit!.chunk.page).toBe(2);
  });

  it("rejects unsupported file types", async () => {
    await expect(loadBuffer("bild.png", new Uint8Array())).rejects.toThrow(/Unsupported/);
  });
});
