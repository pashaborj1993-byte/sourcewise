import { answerToText } from "./extractive.js";
import type { Draft, GeneratedAnswer, RetrievalHit } from "./types.js";

export class ReviewError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "invalid_state" | "invalid_input",
  ) {
    super(message);
  }
}

export interface ReviewStorage {
  load(): Draft[];
  save(drafts: Draft[]): void;
}

/** A review-queue transition, emitted to listeners such as the server's tamper-evident audit log. */
export interface ReviewEvent {
  at: string;
  actor: string;
  action: "created" | "edited" | "approved" | "rejected" | "purged" | "erased";
  draft: Draft;
  note?: string;
}

export type ReviewListener = (event: ReviewEvent) => void;

export const memoryStorage = (): ReviewStorage => {
  let data: Draft[] = [];
  return { load: () => data, save: (d) => (data = d) };
};

/**
 * Human-in-the-loop review queue. Every AI answer starts as a pending draft; only a person can
 * approve (optionally after editing) or reject it. All transitions are recorded in an audit trail.
 */
export class ReviewQueue {
  private drafts: Draft[];
  private readonly listeners: ReviewListener[] = [];

  constructor(
    private readonly storage: ReviewStorage,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => globalThis.crypto.randomUUID(),
  ) {
    this.drafts = storage.load();
  }

  /** Registers a listener for every transition (create, edit, approve, reject, purge, erase). */
  on(listener: ReviewListener): () => void {
    this.listeners.push(listener);
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  list(status?: Draft["status"]): Draft[] {
    return this.drafts.filter((d) => !status || d.status === status).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): Draft {
    const d = this.drafts.find((x) => x.id === id);
    if (!d) throw new ReviewError(`Draft ${id} not found`, "not_found");
    return d;
  }

  create(question: string, answer: GeneratedAnswer, hits: RetrievalHit[], actor = "system"): Draft {
    const at = this.now().toISOString();
    const draft: Draft = {
      ...answer,
      id: this.newId(),
      question,
      createdAt: at,
      status: "pending",
      retrieval: hits.map((h) => ({ chunkId: h.chunk.id, score: round(h.score), coverage: round(h.coverage) })),
      history: [{ at, actor, action: "created", note: answer.mode }],
    };
    this.drafts.push(draft);
    this.persist();
    this.emit({ at, actor, action: "created", draft, note: answer.mode });
    return draft;
  }

  approve(id: string, reviewer: string, editedText?: string): Draft {
    const d = this.pending(id);
    requireReviewer(reviewer);
    const at = this.now().toISOString();
    if (d.mode === "abstained" && !editedText?.trim()) {
      throw new ReviewError("An abstained draft needs a written answer before it can be approved", "invalid_input");
    }
    const original = answerToText(d);
    const edited = editedText !== undefined && Boolean(editedText.trim()) && editedText.trim() !== original;
    if (edited) {
      d.history.push({ at, actor: reviewer, action: "edited" });
      d.finalText = editedText!.trim();
    } else {
      d.finalText = original;
    }
    d.status = "approved";
    d.history.push({ at, actor: reviewer, action: "approved" });
    this.persist();
    if (edited) this.emit({ at, actor: reviewer, action: "edited", draft: d });
    this.emit({ at, actor: reviewer, action: "approved", draft: d });
    return d;
  }

  reject(id: string, reviewer: string, reason: string): Draft {
    const d = this.pending(id);
    requireReviewer(reviewer);
    if (!reason.trim()) throw new ReviewError("A rejection needs a reason", "invalid_input");
    const at = this.now().toISOString();
    d.status = "rejected";
    d.history.push({ at, actor: reviewer, action: "rejected", note: reason.trim() });
    this.persist();
    this.emit({ at, actor: reviewer, action: "rejected", draft: d, note: reason.trim() });
    return d;
  }

  /**
   * Retention: permanently deletes every draft created before `cutoff`, whatever its status.
   * Returns the deleted drafts so the caller can record what was removed.
   */
  purge(cutoff: Date, actor = "retention"): Draft[] {
    const limit = cutoff.toISOString();
    const removed = this.drafts.filter((d) => d.createdAt < limit);
    if (!removed.length) return [];
    this.drafts = this.drafts.filter((d) => d.createdAt >= limit);
    this.persist();
    const at = this.now().toISOString();
    for (const draft of removed) this.emit({ at, actor, action: "purged", draft });
    return removed;
  }

  /**
   * Data-subject search (GDPR Art. 15): drafts whose question, answer or reviewer notes contain
   * `term`, case-insensitive. Use it to answer access requests and to find drafts to erase.
   */
  search(term: string): Draft[] {
    const t = term.trim().toLowerCase();
    if (t.length < 2) throw new ReviewError("Search term must be at least 2 characters", "invalid_input");
    return this.list().filter((d) =>
      [d.question, d.finalText ?? "", ...d.segments.map((s) => s.text), ...d.history.map((h) => `${h.actor} ${h.note ?? ""}`)]
        .some((text) => text.toLowerCase().includes(t)),
    );
  }

  /** Erasure (GDPR Art. 17): permanently deletes the given drafts. Unknown ids are an error. */
  erase(ids: string[], actor: string, reference: string): Draft[] {
    requireReviewer(actor);
    if (!reference.trim()) throw new ReviewError("An erasure needs a request reference", "invalid_input");
    const removed = [...new Set(ids)].map((id) => this.get(id));
    if (!removed.length) return [];
    const gone = new Set(removed.map((d) => d.id));
    this.drafts = this.drafts.filter((d) => !gone.has(d.id));
    this.persist();
    const at = this.now().toISOString();
    for (const draft of removed) this.emit({ at, actor, action: "erased", draft, note: reference.trim() });
    return removed;
  }

  private emit(event: ReviewEvent) {
    for (const l of this.listeners) l(event);
  }

  private pending(id: string): Draft {
    const d = this.get(id);
    if (d.status !== "pending") throw new ReviewError(`Draft ${id} is already ${d.status}`, "invalid_state");
    return d;
  }

  private persist() {
    this.storage.save(this.drafts);
  }
}

function requireReviewer(name: string) {
  if (!name.trim()) throw new ReviewError("Reviewer name is required", "invalid_input");
}

const round = (n: number) => Math.round(n * 1000) / 1000;
