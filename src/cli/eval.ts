/** Retrieval evaluation: hit@k and MRR on eval/questions.json. Usage: npm run eval */
import { readFile } from "node:fs/promises";
import { HybridRetriever, shouldAbstain, chunkDocument } from "../core/index.js";
import { loadDirectory } from "../server/loaders.js";

export interface EvalCase {
  question: string;
  /** Expected document id, or null when the corpus does not answer it (system should abstain). */
  doc: string | null;
  /** A phrase that must appear in a retrieved passage. */
  expect?: string;
}

export async function runEval(docsDir = "data/docs", casesPath = "eval/questions.json", k = 3) {
  const docs = await loadDirectory(docsDir);
  const retriever = new HybridRetriever(docs.flatMap((d) => chunkDocument(d)));
  const cases = JSON.parse(await readFile(casesPath, "utf8")) as EvalCase[];
  let hits = 0, rr = 0, answerable = 0, abstainOk = 0, unanswerable = 0, falseAbstain = 0;
  const failures: string[] = [];
  for (const c of cases) {
    const results = retriever.search(c.question, { k });
    const abstained = shouldAbstain(results);
    if (c.doc === null) {
      unanswerable++;
      if (abstained) abstainOk++;
      else failures.push(`should abstain: ${c.question}`);
      continue;
    }
    answerable++;
    if (abstained) falseAbstain++;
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
    failures,
  };
}

if (process.argv[1]?.endsWith("eval.ts")) {
  const r = await runEval();
  console.log(`Retrieval eval on ${r.cases} questions`);
  console.log(`  hit@${r.k}:            ${(r.hitAtK * 100).toFixed(1)}%`);
  console.log(`  MRR:               ${r.mrr.toFixed(3)}`);
  console.log(`  abstain recall:    ${(r.abstainRecall * 100).toFixed(1)}%  (unanswerable questions correctly declined)`);
  console.log(`  false abstentions: ${(r.falseAbstainRate * 100).toFixed(1)}%`);
  if (r.failures.length) console.log("\n" + r.failures.map((f) => "  - " + f).join("\n"));
}
