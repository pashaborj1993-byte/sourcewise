import {
  ask,
  extractiveGenerator,
  HybridRetriever,
  ReviewQueue,
  type Draft,
  type ReviewStorage,
  type SearchIndex,
} from "../../src/core/index";

export interface Health {
  mode: "claude" | "extractive";
  model?: string;
  embeddings: string | null;
  documents: number;
  chunks: number;
  uploads: boolean;
  staticDemo?: boolean;
}

export interface DocumentInfo {
  id: string;
  title: string;
  source: string;
  chunks: number;
}

export interface Backend {
  health(): Promise<Health>;
  documents(): Promise<DocumentInfo[]>;
  ask(question: string): Promise<Draft>;
  drafts(): Promise<Draft[]>;
  approve(id: string, reviewer: string, text?: string): Promise<Draft>;
  reject(id: string, reviewer: string, reason: string): Promise<Draft>;
  upload?(file: File): Promise<void>;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body instanceof FormData ? undefined : { "content-type": "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

export const httpBackend: Backend = {
  health: () => call("/api/health"),
  documents: () => call("/api/documents"),
  ask: (question) => call("/api/ask", { method: "POST", body: JSON.stringify({ question }) }),
  drafts: () => call("/api/drafts"),
  approve: (id, reviewer, text) =>
    call(`/api/drafts/${id}/approve`, { method: "POST", body: JSON.stringify({ reviewer, text }) }),
  reject: (id, reviewer, reason) =>
    call(`/api/drafts/${id}/reject`, { method: "POST", body: JSON.stringify({ reviewer, reason }) }),
  upload: async (file) => {
    const form = new FormData();
    form.append("file", file);
    await call("/api/documents", { method: "POST", body: form });
  },
};

/** Runs the whole pipeline in the browser on a prebuilt index (GitHub Pages demo, no server, no API key). */
export function staticBackend(indexUrl: string): Backend {
  let loaded: Promise<{ index: SearchIndex; retriever: HybridRetriever }> | undefined;
  const load = () =>
    (loaded ??= fetch(indexUrl)
      .then((r) => r.json() as Promise<SearchIndex>)
      .then((index) => ({ index, retriever: new HybridRetriever(index.chunks, { glossary: index.glossary }) })));
  const storage: ReviewStorage = {
    load: () => JSON.parse(localStorage.getItem("sourcewise.drafts") ?? "[]") as Draft[],
    save: (d) => localStorage.setItem("sourcewise.drafts", JSON.stringify(d)),
  };
  const queue = new ReviewQueue(storage);
  return {
    async health() {
      const { index } = await load();
      return { mode: "extractive", embeddings: null, documents: index.documents.length, chunks: index.chunks.length, uploads: false, staticDemo: true };
    },
    async documents() {
      const { index } = await load();
      return index.documents.map((d) => ({ ...d, chunks: index.chunks.filter((c) => c.docId === d.id).length }));
    },
    async ask(question) {
      const { retriever } = await load();
      const { answer, hits } = await ask(retriever, extractiveGenerator, question);
      return queue.create(question, answer, hits);
    },
    drafts: async () => queue.list(),
    approve: async (id, reviewer, text) => queue.approve(id, reviewer, text),
    reject: async (id, reviewer, reason) => queue.reject(id, reviewer, reason),
  };
}

export const backend: Backend = import.meta.env.VITE_STATIC_DEMO
  ? staticBackend(`${import.meta.env.BASE_URL}demo-index.json`)
  : httpBackend;
