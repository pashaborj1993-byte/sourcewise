import { describe, expect, it } from "vitest";
import { memoryStorage, ReviewQueue } from "../src/core";
import { createApp } from "../src/server/app";
import { buildIndex, KnowledgeBase, loadGlossary } from "../src/server/knowledge";
import { loadDirectory } from "../src/server/loaders";

async function setup(allowUploads = false) {
  const docs = await loadDirectory("data/docs");
  const kb = new KnowledgeBase(await buildIndex(docs, undefined, await loadGlossary("data/glossary.json")), docs);
  return createApp({ kb, reviews: new ReviewQueue(memoryStorage()), mode: "extractive", allowUploads });
}

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("HTTP API", () => {
  it("reports health", async () => {
    const app = await setup();
    const res = await app.request("/api/health");
    expect(await res.json()).toMatchObject({ ok: true, mode: "extractive", documents: 6 });
  });

  it("runs ask → review → approve and redacts personal data in the question", async () => {
    const app = await setup();
    const res = await app.request("/api/ask", json({ question: "How much is the late payment fee? Please reply to anna@customer.com" }));
    expect(res.status).toBe(201);
    const draft = await res.json();
    expect(draft.status).toBe("pending");
    expect(draft.question).not.toContain("anna@customer.com");
    expect(draft.citations[0].docId).toBe("customer-terms");
    expect(draft.citations[0].quote).toContain("5 EUR");

    const approved = await (await app.request(`/api/drafts/${draft.id}/approve`, json({ reviewer: "Priya" }))).json();
    expect(approved.status).toBe("approved");

    const again = await app.request(`/api/drafts/${draft.id}/approve`, json({ reviewer: "Priya" }));
    expect(again.status).toBe(409);

    const list = await (await app.request("/api/drafts?status=approved")).json();
    expect(list).toHaveLength(1);
  });

  it("abstains instead of guessing", async () => {
    const app = await setup();
    const draft = await (await app.request("/api/ask", json({ question: "Which company car models can I choose from?" }))).json();
    expect(draft.mode).toBe("abstained");
    expect(draft.citations).toHaveLength(0);
  });

  it("validates input and returns 404 for unknown drafts", async () => {
    const app = await setup();
    expect((await app.request("/api/ask", json({ question: "" }))).status).toBe(400);
    expect((await app.request("/api/drafts/nope/approve", json({ reviewer: "P" }))).status).toBe(404);
    expect((await app.request("/api/drafts/x/reject", json({ reviewer: "P" }))).status).toBe(400);
  });

  it("only accepts uploads when enabled, and makes them searchable", async () => {
    const locked = await setup(false);
    const form = () => {
      const f = new FormData();
      f.append("file", new File(["# Canteen\n\n## Opening hours\n\nThe canteen opens at 11:30 every weekday."], "canteen.md"));
      return f;
    };
    expect((await locked.request("/api/documents", { method: "POST", body: form() })).status).toBe(403);

    const app = await setup(true);
    expect((await app.request("/api/documents", { method: "POST", body: form() })).status).toBe(201);
    const draft = await (await app.request("/api/ask", json({ question: "When does the canteen open?" }))).json();
    expect(draft.citations[0].docId).toBe("canteen");
  });
});
