import { describe, expect, it } from "vitest";
import { runEval } from "../src/cli/eval";
import { chunkDocument, HybridRetriever, shouldAbstain } from "../src/core";
import { loadGlossary } from "../src/server/knowledge";
import { loadDirectory } from "../src/server/loaders";

async function retriever() {
  const docs = await loadDirectory("data/docs");
  return new HybridRetriever(docs.flatMap((d) => chunkDocument(d)), { glossary: await loadGlossary("data/glossary.json") });
}

describe("hybrid retrieval on the sample corpus", () => {
  it("meets the quality bar (regression guard)", async () => {
    const r = await runEval("data/docs", "eval/questions.json", 3);
    expect(r.hitAtK).toBeGreaterThanOrEqual(0.95);
    expect(r.mrr).toBeGreaterThanOrEqual(0.85);
    expect(r.falseAbstainRate).toBeLessThanOrEqual(0.05);
    expect(r.offlineAbstainRecall).toBeGreaterThanOrEqual(0.75);
    expect(r.offlineFalseAbstainRate).toBeLessThanOrEqual(0.1);
  });

  it("detects English and finds inflected forms", async () => {
    const r = await retriever();
    expect(r.language).toBe("en");
    const [top] = r.search("Who approves trips abroad?");
    expect(top!.chunk.section).toBe("Approval");
  });

  it("uses the glossary for synonyms the documents never mention", async () => {
    const [top] = (await retriever()).search("Is 2FA required for email?");
    expect(top!.chunk.section).toBe("Multi-factor authentication");
  });

  it("abstains when nothing in the corpus is related", async () => {
    expect(shouldAbstain((await retriever()).search("zebra saxophone volcano"))).toBe(true);
  });

  it("uses dense vectors when chunks and query carry them", () => {
    const base = { docId: "d", docTitle: "D", source: "d.md", section: "", start: 0, end: 1 };
    const r = new HybridRetriever([
      { ...base, id: "a", text: "Alpha", vector: [1, 0] },
      { ...base, id: "b", text: "Beta", vector: [0, 1] },
    ]);
    const hits = r.search("unknown", { queryVector: [0, 1] });
    expect(hits[0]!.chunk.id).toBe("b");
    expect(hits[0]!.similarity).toBeCloseTo(1);
  });
});
