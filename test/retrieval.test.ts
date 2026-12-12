import { describe, expect, it } from "vitest";
import { runEval } from "../src/cli/eval";
import { chunkDocument, HybridRetriever, shouldAbstain } from "../src/core";
import { loadDirectory } from "../src/server/loaders";

describe("hybrid retrieval on the sample corpus", () => {
  it("meets the retrieval quality bar (regression guard)", async () => {
    const r = await runEval("data/docs", "eval/questions.json", 3);
    expect(r.hitAtK).toBeGreaterThanOrEqual(0.95);
    expect(r.mrr).toBeGreaterThanOrEqual(0.8);
    expect(r.falseAbstainRate).toBeLessThanOrEqual(0.05);
  });

  it("finds compound words from their parts", async () => {
    const docs = await loadDirectory("data/docs");
    const retriever = new HybridRetriever(docs.flatMap((d) => chunkDocument(d)));
    const [top] = retriever.search("Wie lange gilt die Gewährleistung?");
    expect(top!.chunk.section).toBe("Gewährleistung");
  });

  it("abstains when nothing in the corpus is related", async () => {
    const docs = await loadDirectory("data/docs");
    const retriever = new HybridRetriever(docs.flatMap((d) => chunkDocument(d)));
    expect(shouldAbstain(retriever.search("Welche Firmenwagen-Modelle stehen zur Auswahl?"))).toBe(true);
  });

  it("uses dense vectors when chunks and query carry them", () => {
    const base = { docId: "d", docTitle: "D", source: "d.md", section: "", start: 0, end: 1 };
    const retriever = new HybridRetriever([
      { ...base, id: "a", text: "Alpha", vector: [1, 0] },
      { ...base, id: "b", text: "Beta", vector: [0, 1] },
    ]);
    const hits = retriever.search("unbekannt", { queryVector: [0, 1] });
    expect(hits[0]!.chunk.id).toBe("b");
    expect(hits[0]!.similarity).toBeCloseTo(1);
  });
});
