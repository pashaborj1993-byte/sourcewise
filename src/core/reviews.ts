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

  constructor(
    private readonly storage: ReviewStorage,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => globalThis.crypto.randomUUID(),
  ) {
    this.drafts = storage.load();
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
    if (editedText !== undefined && editedText.trim() && editedText.trim() !== original) {
      d.history.push({ at, actor: reviewer, action: "edited" });
      d.finalText = editedText.trim();
    } else {
      d.finalText = original;
    }
    d.status = "approved";
    d.history.push({ at, actor: reviewer, action: "approved" });
    this.persist();
    return d;
  }

  reject(id: string, reviewer: string, reason: string): Draft {
    const d = this.pending(id);
    requireReviewer(reviewer);
    if (!reason.trim()) throw new ReviewError("A rejection needs a reason", "invalid_input");
    d.status = "rejected";
    d.history.push({ at: this.now().toISOString(), actor: reviewer, action: "rejected", note: reason.trim() });
    this.persist();
    return d;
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
