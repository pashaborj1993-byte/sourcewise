import { BM25 } from "./bm25.js";
import { applyGlossary, charNgrams, coverage, detectLanguage, tokenize, type Glossary, type Language } from "./text.js";
import type { Chunk, RetrievalHit } from "./types.js";
import { cosine, reciprocalRankFusion } from "./vector.js";

export interface SearchOptions {
  k?: number;
  /** Query embedding; enables the dense signal when chunks carry vectors. */
  queryVector?: number[];
}

export interface AbstainPolicy {
  /** Minimum share of query words that must appear in the best passage. */
  minCoverage: number;
  /** With embeddings: minimum cosine similarity that also counts as "relevant enough". */
  minSimilarity: number;
}

export const DEFAULT_ABSTAIN: AbstainPolicy = { minCoverage: 0.15, minSimilarity: 0.45 };

/**
 * Hybrid retriever: BM25 on stemmed words + BM25 on character n-grams (compound-friendly)
 * + optional dense vectors, fused with Reciprocal Rank Fusion.
 */
export class HybridRetriever {
  private readonly wordTokens: string[][];
  private readonly words: BM25;
  private readonly grams: BM25;
  private readonly hasVectors: boolean;

  readonly language: Language;

  constructor(
    readonly chunks: Chunk[],
    readonly opts: { language?: Language; glossary?: Glossary } = {},
  ) {
    // Index the heading path and document title too: they carry a lot of meaning.
    const fields = chunks.map((c) => applyGlossary(`${c.docTitle} ${c.section} ${c.text}`, opts.glossary));
    this.language = opts.language ?? detectLanguage(fields.join("\n"));
    this.wordTokens = fields.map((f) => tokenize(f, this.language));
    this.words = new BM25(this.wordTokens);
    this.grams = new BM25(fields.map((f) => charNgrams(f)));
    this.hasVectors = chunks.length > 0 && chunks.every((c) => Array.isArray(c.vector));
  }

  /** IDF of a query token; words that never occur in the corpus get the maximum weight. */
  termWeight(token: string): number {
    const known = this.words.idf(token);
    const df0 = Math.log(1 + (this.chunks.length + 0.5) / 0.5);
    return Math.min(known, df0);
  }

  search(query: string, opts: SearchOptions = {}): RetrievalHit[] {
    const k = opts.k ?? 5;
    const pool = Math.max(k * 4, 20);
    const expanded = applyGlossary(query, this.opts.glossary);
    const qTokens = tokenize(expanded, this.language);
    const rankings: string[][] = [
      this.words.search(qTokens, pool).map((r) => this.chunks[r.index]!.id),
      this.grams.search(charNgrams(expanded), pool).map((r) => this.chunks[r.index]!.id),
    ];
    const weights = [1, 0.7];
    const sims = new Map<string, number>();
    if (this.hasVectors && opts.queryVector) {
      const scored = this.chunks
        .map((c) => ({ id: c.id, s: cosine(opts.queryVector!, c.vector!) }))
        .sort((a, b) => b.s - a.s);
      scored.forEach((x) => sims.set(x.id, x.s));
      rankings.push(scored.slice(0, pool).map((x) => x.id));
      weights.push(1);
    }
    const fused = reciprocalRankFusion(rankings, 60, weights);
    const byId = new Map(this.chunks.map((c, i) => [c.id, i]));
    return [...fused.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, k)
      .map(([id, score]) => {
        const i = byId.get(id)!;
        return {
          chunk: this.chunks[i]!,
          score,
          coverage: coverage(qTokens, this.wordTokens[i]!, (t) => this.termWeight(t)),
          similarity: sims.get(id),
        };
      });
  }
}

/** Decide whether the retrieved passages are good enough to answer from. */
export function shouldAbstain(hits: RetrievalHit[], policy: AbstainPolicy = DEFAULT_ABSTAIN): boolean {
  if (hits.length === 0) return true;
  const bestCoverage = Math.max(...hits.map((h) => h.coverage));
  const bestSim = Math.max(...hits.map((h) => h.similarity ?? -1));
  return bestCoverage < policy.minCoverage && bestSim < policy.minSimilarity;
}
