/** Retrieval evaluation: hit@k and MRR on eval/questions.json. Usage: npm run eval */
import { readFile } from "node:fs/promises";
import { chunkDocument, extractiveAnswer, HybridRetriever, shouldAbstain } from "../core/index.js";
import { loadDirectory } from "../server/loaders.js";
import { loadGlossary } from "../server/knowledge.js";

export interface EvalCase {
  question: string;
  /** Expected document id, or null when the corpus does not answer it (system should abstain). */
  doc: string | null;
  /** A phrase that must appear in a retrieved passage. */
  expect?: string;
}

export async function runEval(docsDir = "data/docs", casesPath = "eval/questions.json", k = 3, glossaryPath = "data/glossary.json") {
  const docs = await loadDirectory(docsDir);
  const glossary = glossaryPath ? await loadGlossary(glossaryPath) : undefined;
  const retriever = new HybridRetriever(docs.flatMap((d) => chunkDocument(d)), { glossary });
  const cases = JSON.parse(await readFile(casesPath, "utf8")) as EvalCase[];
  let hits = 0, rr = 0, answerable = 0, abstainOk = 0, unanswerable = 0, falseAbstain = 0;
  let e2eAbstainOk = 0, e2eFalseAbstain = 0;
  const failures: string[] = [];
  for (const c of cases) {
    const results = retriever.search(c.question, { k });
    const abstained = shouldAbstain(results);
    // End to end in offline mode: the retrieval gate, then the extractive answerer's own check.
    const offlineAbstained =
      abstained || extractiveAnswer(c.question, results, { language: retriever.language, glossary }).mode === "abstained";
    if (c.doc === null) {
      unanswerable++;
      if (abstained) abstainOk++;
      if (offlineAbstained) e2eAbstainOk++;
      else failures.push(`answered but should decline: ${c.question}`);
      continue;
    }
    answerable++;
    if (abstained) falseAbstain++;
    if (offlineAbstained) {
      e2eFalseAbstain++;
      failures.push(`declined but answerable: ${c.question}`);
    }
    const rank = results.findIndex(
      (r) => r.chunk.docId === c.doc && (!c.expect || r.chunk.text.toLowerCase().includes(c.expect.toLowerCase())),
    );
    if (rank >= 0) {
      hits++;
      rr += 1 / (rank + 1);
    } else failures.push(`miss: ${c.question}`);
  }
  return {
    k,
    cases: cases.length,
    hitAtK: hits / answerable,
    mrr: rr / answerable,
    abstainRecall: unanswerable ? abstainOk / unanswerable : 1,
    falseAbstainRate: falseAbstain / answerable,
    offlineAbstainRecall: unanswerable ? e2eAbstainOk / unanswerable : 1,
    offlineFalseAbstainRate: e2eFalseAbstain / answerable,
    failures,
  };
}

if (process.argv[1]?.endsWith("eval.ts")) {
  const noGlossary = process.argv.includes("--no-glossary");
  const r = await runEval("data/docs", "eval/questions.json", 3, noGlossary ? "" : "data/glossary.json");
  if (noGlossary) console.log("(glossary disabled)");
  console.log(`Retrieval eval on ${r.cases} questions`);
  console.log(`  hit@${r.k}:            ${(r.hitAtK * 100).toFixed(1)}%`);
  console.log(`  MRR:               ${r.mrr.toFixed(3)}`);
  console.log(`  retrieval gate:    declines ${(r.abstainRecall * 100).toFixed(1)}% of unanswerable, ${(r.falseAbstainRate * 100).toFixed(1)}% of answerable`);
  console.log(`  offline answers:   declines ${(r.offlineAbstainRecall * 100).toFixed(1)}% of unanswerable, ${(r.offlineFalseAbstainRate * 100).toFixed(1)}% of answerable`);
  if (r.failures.length) console.log("\n" + r.failures.map((f) => "  - " + f).join("\n"));
}
