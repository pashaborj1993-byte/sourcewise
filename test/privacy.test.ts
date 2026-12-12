import { describe, expect, it } from "vitest";
import { memoryStorage, ReviewQueue } from "../src/core";
import type { GeneratedAnswer } from "../src/core";
import { createApp } from "../src/server/app";
import { AuditLog, memoryAuditSink, parseJsonl, verifyChain } from "../src/server/audit";
import { buildIndex, KnowledgeBase, loadGlossary } from "../src/server/knowledge";
import { loadDirectory } from "../src/server/loaders";

const answer: GeneratedAnswer = { mode: "extractive", segments: [{ text: "Yes.", citations: [] }], citations: [] };

describe("Retention and erasure", () => {
  it("purges drafts older than the cutoff", () => {
    let now = new Date("2026-01-01T00:00:00Z");
    let i = 0;
    const q = new ReviewQueue(memoryStorage(), () => now, () => `d${++i}`);
    q.create("old question", answer, []);
    now = new Date("2026-06-01T00:00:00Z");
    q.create("new question", answer, []);
    const events: string[] = [];
    q.on((e) => events.push(`${e.action}:${e.draft.id}`));
    expect(q.purge(new Date("2026-03-01T00:00:00Z")).map((d) => d.id)).toEqual(["d1"]);
    expect(q.list().map((d) => d.id)).toEqual(["d2"]);
    expect(events).toEqual(["purged:d1"]);
  });

  it("finds and erases a data subject's drafts", () => {
    let i = 0;
    const q = new ReviewQueue(memoryStorage(), () => new Date(), () => `d${++i}`);
    q.create("Can Jonas Weber carry over leave?", answer, []);
    q.create("What is the mileage rate?", answer, []);
    expect(q.search("jonas weber").map((d) => d.id)).toEqual(["d1"]);
    expect(() => q.erase(["d1"], "DPO", "")).toThrow(/reference/);
    expect(q.erase(["d1"], "DPO", "DSR-2026-014").map((d) => d.id)).toEqual(["d1"]);
    expect(q.search("jonas")).toEqual([]);
    expect(() => q.erase(["nope"], "DPO", "x")).toThrow(/not found/);
  });
});

async function setup(opts: { adminToken?: string; allowAdminWithoutToken?: boolean } = {}) {
  const docs = await loadDirectory("data/docs");
  const kb = new KnowledgeBase(await buildIndex(docs, undefined, await loadGlossary("data/glossary.json")), docs);
  const sink = memoryAuditSink();
  const audit = new AuditLog(sink);
  const app = createApp({ kb, reviews: new ReviewQueue(memoryStorage()), mode: "extractive", audit, ...opts });
  return { app, audit, sink };
}

const post = (body: unknown, token?: string) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
});
const auth = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

describe("Audit and privacy API", () => {
  it("locks admin endpoints without a token, and checks the token", async () => {
    const { app } = await setup();
    expect((await app.request("/api/audit/verify")).status).toBe(403);
    const secured = (await setup({ adminToken: "s3cret" })).app;
    expect((await secured.request("/api/audit/verify")).status).toBe(401);
    expect((await secured.request("/api/audit/verify", auth("wrong!"))).status).toBe(401);
    expect((await secured.request("/api/audit/verify", auth("s3cret"))).status).toBe(200);
  });

  it("audits ask → approve, exports a verifiable log, and erases on request", async () => {
    const { app, audit } = await setup({ adminToken: "t" });
    const draft = await (await app.request("/api/ask", post({ question: "How much is the late payment fee for Jonas Weber?" }))).json();
    await app.request(`/api/drafts/${draft.id}/approve`, post({ reviewer: "Priya" }));

    const exported = await app.request("/api/audit/export?actor=auditor", auth("t"));
    expect(exported.headers.get("content-type")).toContain("application/x-ndjson");
    const records = parseJsonl(await exported.text());
    expect(records.map((r) => r.action)).toEqual(["draft.created", "draft.approved"]);
    expect(verifyChain(records).ok).toBe(true);
    expect(exported.headers.get("x-audit-head")).toBe(records[1]?.hash);
    expect(audit.range().at(-1)?.action).toBe("audit.exported");

    const found = await (await app.request("/api/privacy/drafts?q=jonas", auth("t"))).json();
    expect(found).toHaveLength(1);
    const erased = await (await app.request("/api/privacy/erase", post({ actor: "DPO", reference: "DSR-7", q: "jonas" }, "t"))).json();
    expect(erased.erased).toEqual([draft.id]);
    expect((await app.request(`/api/drafts/${draft.id}`)).status).toBe(404);

    const after = await (await app.request("/api/audit/verify", auth("t"))).json();
    expect(after.ok).toBe(true);
    const actions = audit.range().map((r) => r.action);
    expect(actions.slice(-2)).toEqual(["privacy.searched", "draft.erased"]);
    expect(JSON.stringify(audit.range())).not.toMatch(/jonas/i);
  });

  it("rejects an erase request with both or neither of ids and q", async () => {
    const { app } = await setup({ allowAdminWithoutToken: true });
    expect((await app.request("/api/privacy/erase", post({ actor: "DPO", reference: "x" }))).status).toBe(400);
    expect((await app.request("/api/privacy/erase", post({ actor: "DPO", reference: "x", ids: ["a"], q: "ab" }))).status).toBe(400);
  });
});
