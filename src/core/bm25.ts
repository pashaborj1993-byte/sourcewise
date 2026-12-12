/** Minimal Okapi BM25 over pre-tokenised documents. */
export class BM25 {
  private readonly df = new Map<string, number>();
  private readonly tf: Array<Map<string, number>>;
  private readonly lengths: number[];
  private readonly avgLength: number;

  constructor(
    docs: string[][],
    private readonly k1 = 1.2,
    private readonly b = 0.75,
  ) {
    this.tf = docs.map((tokens) => {
      const m = new Map<string, number>();
      for (const t of tokens) m.set(t, (m.get(t) ?? 0) + 1);
      for (const t of m.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return m;
    });
    this.lengths = docs.map((d) => d.length);
    this.avgLength = this.lengths.reduce((a, b) => a + b, 0) / Math.max(1, docs.length);
  }

  get size(): number {
    return this.tf.length;
  }

  idf(term: string): number {
    const n = this.df.get(term) ?? 0;
    return Math.log(1 + (this.size - n + 0.5) / (n + 0.5));
  }

  score(query: string[], doc: number): number {
    const tf = this.tf[doc]!;
    const len = this.lengths[doc]!;
    let s = 0;
    for (const term of new Set(query)) {
      const f = tf.get(term);
      if (!f) continue;
      s += this.idf(term) * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * len) / (this.avgLength || 1))));
    }
    return s;
  }

  /** Indices of matching documents, best first. */
  search(query: string[], k = 10): Array<{ index: number; score: number }> {
    const out: Array<{ index: number; score: number }> = [];
    for (let i = 0; i < this.size; i++) {
      const score = this.score(query, i);
      if (score > 0) out.push({ index: i, score });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, k);
  }
}
