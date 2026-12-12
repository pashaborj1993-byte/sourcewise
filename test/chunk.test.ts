import { describe, expect, it } from "vitest";
import { chunkDocument, pageAt } from "../src/core/chunk";
import type { SourceDocument } from "../src/core/types";

const doc: SourceDocument = {
  id: "richtlinie",
  title: "Richtlinie",
  source: "richtlinie.md",
  text: [
    "# Richtlinie",
    "Einleitung zum Dokument.",
    "## Urlaub",
    "Absatz eins über Urlaub.",
    "Absatz zwei über Urlaub.",
    "### Resturlaub",
    "Resturlaub verfällt am 31. März.",
    "## Reisen",
    "Bahn zweite Klasse.",
  ].join("\n\n"),
};

describe("chunkDocument", () => {
  const chunks = chunkDocument(doc);

  it("keeps exact character offsets into the source", () => {
    for (const c of chunks) expect(doc.text.slice(c.start, c.end).trim()).toBe(c.text);
  });

  it("records the heading path and never mixes top-level sections", () => {
    const reisen = chunks.find((c) => c.text.includes("Bahn"))!;
    expect(reisen.section).toBe("Reisen");
    expect(reisen.text).not.toContain("Urlaub");
    expect(chunks.some((c) => c.section === "Urlaub › Resturlaub" || c.section === "Urlaub")).toBe(true);
  });

  it("splits very long paragraphs by sentence", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Satz Nummer ${i + 1} enthält etwas Text zur Regelung.`).join(" ");
    const parts = chunkDocument({ ...doc, text: `# T\n\n${long}` }, { maxSize: 400 });
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.text.length <= 450)).toBe(true);
  });

  it("maps offsets to PDF pages", () => {
    expect(pageAt([0, 100, 200], 150)).toBe(2);
    expect(pageAt(undefined, 150)).toBeUndefined();
  });
});
