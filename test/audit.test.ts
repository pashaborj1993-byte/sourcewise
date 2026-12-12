import { describe, expect, it } from "vitest";
import { memoryStorage, ReviewQueue } from "../src/core";
import type { GeneratedAnswer } from "../src/core";
import { AuditLog, type AuditRecord, canonicalJson, GENESIS, memoryAuditSink, parseJsonl, verifyChain } from "../src/server/audit";

const clock = () => new Date("2026-12-01T10:00:00Z");

describe("AuditLog", () => {
  it("chains entries and verifies them", () => {
    const log = new AuditLog(memoryAuditSink(), { now: clock });
    const a = log.append({ actor: "system", action: "system.started" });
    const b = log.append({ actor: "Petra", action: "draft.approved", target: "d1" });
    expect(a.prev).toBe(GENESIS);
    expect(b.prev).toBe(a.hash);
    expect(b.seq).toBe(2);
    expect(log.verify()).toEqual({ ok: true, entries: 2, head: b.hash });
  });

  it("detects edits, deletions and reordering", () => {
    const sink = memoryAuditSink();
    const log = new AuditLog(sink, { now: clock });
    for (const actor of ["a", "b", "c"]) log.append({ actor, action: "draft.approved" });
    const [r1, r2, r3] = parseJsonl(sink.readAll()) as [AuditRecord, AuditRecord, AuditRecord];

    const edited = structuredClone([r1, r2, r3]);
    edited[1]!.actor = "mallory";
    expect(verifyChain(edited)).toMatchObject({ ok: false, brokenAt: 2, error: "hash does not match contents" });

    expect(verifyChain([r1, r3])).toMatchObject({ ok: false, brokenAt: 3 });
    expect(verifyChain([r1, r3, r2])).toMatchObject({ ok: false });
  });

  it("verifies a partial export on its own", () => {
    const log = new AuditLog(memoryAuditSink(), { now: clock });
    for (let i = 0; i < 5; i++) log.append({ actor: "x", action: "draft.created", at: `2026-12-0${i + 1}T00:00:00.000Z` });
    const slice = log.range("2026-12-02T00:00:00.000Z", "2026-12-04T00:00:00.000Z");
    expect(slice.map((r) => r.seq)).toEqual([2, 3]);
    expect(verifyChain(slice).ok).toBe(true);
  });

  it("with a key, a rewritten chain without the key does not verify", () => {
    const sink = memoryAuditSink();
    const log = new AuditLog(sink, { key: "secret", now: clock });
    log.append({ actor: "a", action: "draft.approved" });
    const records = parseJsonl(sink.readAll());
    expect(records[0]?.alg).toBe("hmac-sha256");
    expect(verifyChain(records, "secret").ok).toBe(true);
    expect(verifyChain(records, "wrong").ok).toBe(false);
    expect(verifyChain(records).error).toMatch(/key is needed/);
  });

  it("re-verifies the existing log on start-up", () => {
    const sink = memoryAuditSink();
    new AuditLog(sink, { now: clock }).append({ actor: "a", action: "x" });
    expect(new AuditLog(sink).startup.ok).toBe(true);
    const tampered = memoryAuditSink();
    tampered.append(sink.readAll().replace('"actor":"a"', '"actor":"b"'));
    expect(new AuditLog(tampered).startup).toMatchObject({ ok: false, brokenAt: 1 });
  });

  it("canonical JSON does not depend on key order", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, "x"], c: null } })).toBe(canonicalJson({ a: { c: null, d: [1, "x"] }, b: 1 }));
  });

  it("records review transitions without question or answer text", () => {
    let i = 0;
    const q = new ReviewQueue(memoryStorage(), clock, () => `d${++i}`);
    const sink = memoryAuditSink();
    const log = new AuditLog(sink, { now: clock });
    q.on((e) => log.recordReview(e));
    const answer: GeneratedAnswer = { mode: "extractive", segments: [{ text: "30 days of leave.", citations: [] }], citations: [] };
    const d = q.create("How much leave does anna@example.com get?", answer, []);
    q.approve(d.id, "Petra", "Thirty days.");
    expect(log.range().map((r) => r.action)).toEqual(["draft.created", "draft.edited", "draft.approved"]);
    expect(sink.readAll()).not.toContain("anna@example.com");
    expect(sink.readAll()).not.toContain("Thirty days");
    expect(log.range()[0]?.data?.questionSha256).toHaveLength(64);
  });
});
