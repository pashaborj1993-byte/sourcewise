/** A source document after loading (Markdown, text or PDF). */
export interface SourceDocument {
  id: string;
  title: string;
  /** File name or URL the document came from. */
  source: string;
  text: string;
  /** Character offsets where each PDF page starts (page 1 = index 0). */
  pageStarts?: number[];
}

/** A retrievable passage of a document. Offsets point into `SourceDocument.text`. */
export interface Chunk {
  id: string;
  docId: string;
  docTitle: string;
  source: string;
  /** Heading path, e.g. "Reisekosten › Übernachtung". */
  section: string;
  text: string;
  start: number;
  end: number;
  page?: number;
  /** Optional dense embedding (filled by the ingest step when an embedder is configured). */
  vector?: number[];
}

export interface SearchIndex {
  version: 1;
  createdAt: string;
  embeddingModel?: string;
  /** Synonym groups used for query and document expansion. */
  glossary?: string[][];
  documents: Array<Pick<SourceDocument, "id" | "title" | "source">>;
  chunks: Chunk[];
}

export interface RetrievalHit {
  chunk: Chunk;
  /** Fused reciprocal-rank score (relative, only meaningful within one query). */
  score: number;
  /** Share of the query's content words found in this chunk (0..1). */
  coverage: number;
  /** Cosine similarity to the query, when vectors are available. */
  similarity?: number;
}

export interface Citation {
  /** 1-based number shown in the answer, e.g. [1]. */
  n: number;
  chunkId: string;
  docId: string;
  docTitle: string;
  section: string;
  source: string;
  page?: number;
  /** The exact passage the answer relies on. */
  quote: string;
  /** The full retrieved chunk, so reviewers can read the quote in context. */
  passage: string;
}

export interface AnswerSegment {
  text: string;
  /** Citation numbers supporting this segment. */
  citations: number[];
}

export type AnswerMode = "claude" | "extractive" | "abstained";

export interface GeneratedAnswer {
  mode: AnswerMode;
  segments: AnswerSegment[];
  citations: Citation[];
  model?: string;
  /** Why the system declined to answer, if it did. */
  reason?: string;
}

export type DraftStatus = "pending" | "approved" | "rejected";

export interface AuditEvent {
  at: string;
  actor: string;
  action: "created" | "edited" | "approved" | "rejected";
  note?: string;
}

/** An AI answer waiting for (or past) human review. */
export interface Draft extends GeneratedAnswer {
  id: string;
  question: string;
  createdAt: string;
  status: DraftStatus;
  retrieval: Array<{ chunkId: string; score: number; coverage: number }>;
  /** Text a reviewer approved (possibly edited). Only set once approved. */
  finalText?: string;
  history: AuditEvent[];
}
