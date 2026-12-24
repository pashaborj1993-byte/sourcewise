import { describe, expect, it } from "vitest";
import { memoryStorage, redactPII, ReviewQueue } from "../src/core";
import { usersFromEnv } from "../src/server/access";
import { createApp } from "../src/server/app";
import { buildIndex, KnowledgeBase } from "../src/server/knowledge";
import { loadDirectory } from "../src/server/loaders";

async function setup(askLimit?: number) {
  const docs = await loadDirectory("data/docs");
  const kb = new KnowledgeBase(await buildIndex(docs), docs);
  const users = usersFromEnv("ben:b-pass:employee,cem:c-pass:employee,rita:r-pass:reviewer");
  const app = createApp({ kb, reviews: new ReviewQueue(memoryStorage()), mode: "extractive", allowUploads: true, users, askLimit });
  const send = (user: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Basic ${btoa(user)}`,
        ...(body instanceof FormData ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    });
  return { app, send };
}
const BEN = "ben:b-pass", CEM = "cem:c-pass", RITA = "rita:r-pass";
const file = (name: string) => {
  const f = new FormData();
  f.append("file", new File(["# Canteen\n\nThe canteen opens at 11:30."], name));
  return f;
};

describe("access control", () => {
  it("asks for a login and refuses a wrong password", async () => {
    const { app, send } = await setup();
    expect((await app.request("/api/drafts")).status).toBe(401);
    expect((await send("ben:wrong", "/api/drafts")).status).toBe(401);
    expect((await send("nobody:b-pass", "/api/drafts")).status).toBe(401);
  });

  it("lets only reviewers approve, under their login name", async () => {
    const { send } = await setup();
    const draft = await (await send(BEN, "/api/ask", { question: "How much is the late payment fee?" })).json();
    expect((await send(BEN, `/api/drafts/${draft.id}/approve`, { reviewer: "Rita" })).status).toBe(403);
    expect((await send(BEN, `/api/drafts/${draft.id}/reject`, { reviewer: "Rita", reason: "x" })).status).toBe(403);
    const approved = await (await send(RITA, `/api/drafts/${draft.id}/approve`, { reviewer: "Someone else" })).json();
    expect(approved.history.at(-1)).toMatchObject({ action: "approved", actor: "rita" });
  });

  it("shows employees only their own questions", async () => {
    const { send } = await setup();
    const draft = await (await send(BEN, "/api/ask", { question: "How do I report sick leave?" })).json();
    expect(await (await send(CEM, "/api/drafts")).json()).toHaveLength(0);
    expect((await send(CEM, `/api/drafts/${draft.id}`)).status).toBe(404);
    expect(await (await send(BEN, "/api/drafts")).json()).toHaveLength(1);
    expect(await (await send(RITA, "/api/drafts")).json()).toHaveLength(1);
  });

  it("lets only reviewers upload, and never over an existing document", async () => {
    const { send } = await setup();
    expect((await send(BEN, "/api/documents", file("canteen.md"))).status).toBe(403);
    expect((await send(RITA, "/api/documents", file("canteen.md"))).status).toBe(201);
    expect((await send(RITA, "/api/documents", file("travel-and-expenses-policy.md"))).status).toBe(409);
  });

  it("refuses requests sent by another website", async () => {
    const { send } = await setup();
    expect((await send(RITA, "/api/documents", file("a.md"), { origin: "https://attacker.example" })).status).toBe(403);
    expect((await send(RITA, "/api/documents", file("a.md"), { origin: "null" })).status).toBe(403);
    expect((await send(RITA, "/api/documents", file("a.md"), { origin: "http://localhost" })).status).toBe(201);
  });

  it("limits questions per person", async () => {
    const { send } = await setup(2);
    const ask = async (user: string) => (await send(user, "/api/ask", { question: "How do I report sick leave?" })).status;
    expect([await ask(BEN), await ask(BEN), await ask(BEN), await ask(CEM)]).toEqual([201, 201, 429, 201]);
  });

  it("rejects a malformed USERS value", () => {
    expect(() => usersFromEnv("ben:b-pass")).toThrow();
    expect(usersFromEnv("")).toBeUndefined();
  });

  it("masks IBANs in lower case and with dashes", () => {
    expect(redactPII("de89 3704 0044 0532 0130 00 or DE89-3704-0044-0532-0130-00").text).toBe("[IBAN] or [IBAN]");
  });
});
