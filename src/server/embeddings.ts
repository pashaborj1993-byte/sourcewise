/**
 * Optional dense embeddings via Voyage AI (multilingual, strong on German).
 * Without VOYAGE_API_KEY the system runs on hybrid lexical search only.
 */
export interface Embedder {
  model: string;
  embed(texts: string[], kind: "document" | "query"): Promise<number[][]>;
}

export function embedderFromEnv(env = process.env): Embedder | undefined {
  const key = env.VOYAGE_API_KEY;
  if (!key) return undefined;
  const model = env.VOYAGE_MODEL ?? "voyage-4";
  return {
    model,
    async embed(texts, kind) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 64) {
        const res = await fetch("https://api.voyageai.com/v1/embeddings", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
          body: JSON.stringify({ model, input: texts.slice(i, i + 64), input_type: kind }),
        });
        if (!res.ok) throw new Error(`Voyage embeddings failed: ${res.status} ${await res.text()}`);
        const json = (await res.json()) as { data: Array<{ embedding: number[]; index: number }> };
        json.data.sort((a, b) => a.index - b.index).forEach((d) => out.push(d.embedding));
      }
      return out;
    },
  };
}
