import { createHash, createHmac } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { Draft, ReviewEvent } from "../core/index.js";

/**
 * Tamper-evident audit log.
 *
 * Every entry stores the hash of the entry before it, and its own hash covers all of its fields
 * plus that link. Changing, inserting, deleting or reordering any entry breaks every hash after it,
 * which `verifyChain` detects. With `AUDIT_HMAC_KEY` set, the hashes are HMAC-SHA256, so even
 * someone who can rewrite the whole file cannot forge a valid chain without the key.
 *
 * The log holds no question or answer text: only ids, counts, actors and SHA-256 fingerprints of
 * content. That keeps it outside GDPR erasure (drafts can be deleted without breaking the chain)
 * while still proving which exact text was approved, if an archived copy is produced later.
 */

export type AuditValue = string | number | boolean | null | string[];

export interface AuditRecord {
  /** 1-based position in the log. */
  seq: number;
  at: string;
  actor: string;
  /** e.g. "draft.approved", "privacy.erased", "system.started". */
  action: string;
  /** The object acted on, usually a draft id. */
  target?: string;
  data?: Record<string, AuditValue>;
  /** Hash of the previous entry (64 zeros for the first). */
  prev: string;
  hash: string;
  /** "sha256" or "hmac-sha256". */
  alg: "sha256" | "hmac-sha256";
}

export type AuditInput = Pick<AuditRecord, "actor" | "action" | "target" | "data"> & { at?: string };

export const GENESIS = "0".repeat(64);

export interface VerifyResult {
  ok: boolean;
  entries: number;
  /** Hash of the last valid entry: publish or archive it to anchor the log. */
  head: string;
  /** seq of the first entry that failed, if any. */
  brokenAt?: number;
  error?: string;
}

/** JSON with sorted keys and no whitespace, so the same record always hashes the same way. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function hashRecord(record: Omit<AuditRecord, "hash">, key?: string): string {
  const body = canonicalJson(record);
  return key ? createHmac("sha256", key).update(body).digest("hex") : createHash("sha256").update(body).digest("hex");
}

export const sha256 = (data: string | Uint8Array) =>
  (typeof data === "string" ? createHash("sha256").update(data, "utf8") : createHash("sha256").update(data)).digest("hex");

/**
 * Checks that every entry's hash is correct and that each one links to the one before it.
 * A partial export (a date range) verifies too: it starts from its first entry's `prev`.
 */
export function verifyChain(records: AuditRecord[], key?: string): VerifyResult {
  let prev = records[0]?.prev ?? GENESIS;
  let expectedSeq = records[0]?.seq ?? 1;
  for (const r of records) {
    const { hash, ...rest } = r;
    const fail = (error: string): VerifyResult => ({ ok: false, entries: records.length, head: prev, brokenAt: r.seq, error });
    if (r.seq !== expectedSeq) return fail(`expected seq ${expectedSeq}, found ${r.seq}`);
    if (r.prev !== prev) return fail("link to previous entry does not match");
    if (r.alg === "hmac-sha256" && !key) return fail("entry is HMAC-signed: the key is needed to verify it");
    if (hashRecord(rest, r.alg === "hmac-sha256" ? key : undefined) !== hash) return fail("hash does not match contents");
    prev = hash;
    expectedSeq++;
  }
  return { ok: true, entries: records.length, head: prev };
}

export function parseJsonl(text: string): AuditRecord[] {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as AuditRecord);
}

export interface AuditSink {
  append(line: string): void;
  readAll(): string;
}

export const memoryAuditSink = (): AuditSink => {
  let data = "";
  return { append: (line) => (data += line), readAll: () => data };
};

/** Append-only file sink. Each write is flushed to disk before the call returns. */
export function fileAuditSink(path: string): AuditSink {
  return {
    append(line) {
      mkdirSync(dirname(path), { recursive: true });
      const fd = openSync(path, "a");
      try {
        writeSync(fd, line);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    },
    readAll: () => (existsSync(path) ? readFileSync(path, "utf8") : ""),
  };
}

export class AuditLog {
  private records: AuditRecord[];
  private readonly key?: string;
  /** Result of verifying the log as it was on disk at start-up. */
  readonly startup: VerifyResult;

  constructor(
    private readonly sink: AuditSink,
    opts: { key?: string; now?: () => Date } = {},
  ) {
    this.key = opts.key || undefined;
    this.now = opts.now ?? (() => new Date());
    this.records = parseJsonl(sink.readAll());
    this.startup = verifyChain(this.records, this.key);
  }

  private readonly now: () => Date;

  get head(): string {
    return this.records.at(-1)?.hash ?? GENESIS;
  }

  get size(): number {
    return this.records.length;
  }

  append(input: AuditInput): AuditRecord {
    const base: Omit<AuditRecord, "hash"> = {
      seq: this.records.length + 1,
      at: input.at ?? this.now().toISOString(),
      actor: input.actor,
      action: input.action,
      ...(input.target !== undefined ? { target: input.target } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
      prev: this.head,
      alg: this.key ? "hmac-sha256" : "sha256",
    };
    const record: AuditRecord = { ...base, hash: hashRecord(base, this.key) };
    this.sink.append(JSON.stringify(record) + "\n");
    this.records.push(record);
    return record;
  }

  /** Entries with `from <= at < to` (ISO timestamps; either bound optional). */
  range(from?: string, to?: string): AuditRecord[] {
    return this.records.filter((r) => (!from || r.at >= from) && (!to || r.at < to));
  }

  verify(): VerifyResult {
    return verifyChain(this.records, this.key);
  }

  /** Records review-queue transitions without copying any question or answer text. */
  recordReview(event: ReviewEvent): AuditRecord {
    return this.append({ at: event.at, actor: event.actor, action: `draft.${event.action}`, target: event.draft.id, data: reviewData(event) });
  }
}

function reviewData(event: ReviewEvent): Record<string, AuditValue> {
  const d: Draft = event.draft;
  switch (event.action) {
    case "created":
      return {
        mode: d.mode,
        model: d.model ?? null,
        questionSha256: sha256(d.question),
        citedChunks: [...new Set(d.citations.map((c) => c.chunkId))],
        retrievedChunks: d.retrieval.map((r) => r.chunkId),
      };
    case "edited":
    case "approved":
      return { finalTextSha256: sha256(d.finalText ?? "") };
    case "rejected":
      return { reasonSha256: sha256(event.note ?? "") };
    case "purged":
      return { status: d.status, createdAt: d.createdAt };
    case "erased":
      return { status: d.status, createdAt: d.createdAt, reference: event.note ?? "" };
  }
}
