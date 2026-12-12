import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { chunkDocument, HybridRetriever, type SearchIndex, type SourceDocument } from "../core/index.js";
import type { Embedder } from "./embeddings.js";

export async function buildIndex(docs: SourceDocument[], embedder?: Embedder, glossary?: string[][]): Promise<SearchIndex> {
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
    glossary,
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
    this.retriever = new HybridRetriever(index.chunks, { glossary: index.glossary });
  }
  replace(index: SearchIndex, docs: SourceDocument[]) {
    this.index = index;
    this.docs = docs;
    this.retriever = new HybridRetriever(index.chunks, { glossary: index.glossary });
  }
}

/** Loads the optional synonym glossary (a JSON array of string arrays). */
export async function loadGlossary(path: string): Promise<string[][] | undefined> {
  try {
    const data = JSON.parse(await readFile(path, "utf8")) as unknown;
    if (Array.isArray(data) && data.every((g) => Array.isArray(g) && g.every((v) => typeof v === "string"))) {
      return data as string[][];
    }
    throw new Error(`${path} must be an array of string arrays`);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}
