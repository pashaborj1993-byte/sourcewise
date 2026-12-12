import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { chunkDocument, HybridRetriever, type SearchIndex, type SourceDocument } from "../core/index.js";
import type { Embedder } from "./embeddings.js";

export async function buildIndex(docs: SourceDocument[], embedder?: Embedder): Promise<SearchIndex> {
  const chunks = docs.flatMap((d) => chunkDocument(d));
  if (embedder && chunks.length) {
    const vectors = await embedder.embed(
      chunks.map((c) => `${c.docTitle} — ${c.section}\n${c.text}`),
      "document",
    );
    chunks.forEach((c, i) => (c.vector = vectors[i]));
  }
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    embeddingModel: embedder?.model,
    documents: docs.map(({ id, title, source }) => ({ id, title, source })),
    chunks,
  };
}

export async function saveIndex(path: string, index: SearchIndex) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(index));
}

export async function loadIndex(path: string): Promise<SearchIndex> {
  return JSON.parse(await readFile(path, "utf8")) as SearchIndex;
}

/** Holds the live index; can be swapped atomically when documents are added. */
export class KnowledgeBase {
  retriever: HybridRetriever;
  constructor(
    public index: SearchIndex,
    public docs: SourceDocument[],
  ) {
    this.retriever = new HybridRetriever(index.chunks);
  }
  replace(index: SearchIndex, docs: SourceDocument[]) {
    this.index = index;
    this.docs = docs;
    this.retriever = new HybridRetriever(index.chunks);
  }
}
