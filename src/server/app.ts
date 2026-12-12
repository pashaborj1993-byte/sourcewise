import { timingSafeEqual } from "node:crypto";
import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import {
  ask,
  extractiveGenerator,
  redactPII,
  ReviewError,
  ReviewQueue,
  type AnswerGenerator,
} from "../core/index.js";
import { sha256, type AuditLog } from "./audit.js";
import type { Embedder } from "./embeddings.js";
import { buildIndex, type KnowledgeBase } from "./knowledge.js";
import { loadBuffer, SUPPORTED } from "./loaders.js";

export interface AppDeps {
  kb: KnowledgeBase;
  reviews: ReviewQueue;
  generator?: AnswerGenerator;
  embedder?: Embedder;
  /** Shown in /api/health so the UI can label the mode. */
  mode: "claude" | "extractive";
  model?: string;
  redact?: boolean;
  allowUploads?: boolean;
  /** Persists an uploaded file (e.g. into the documents folder) so it survives restarts. */
  saveUpload?: (fileName: string, data: Uint8Array) => Promise<void>;
  /** Tamper-evident audit log. Every review transition and admin action is recorded in it. */
  audit?: AuditLog;
  /** Bearer token for the audit and privacy endpoints. */
  adminToken?: string;
  /** Allow those endpoints without a token (local development only). */
  allowAdminWithoutToken?: boolean;
  /** Shown in /api/health. */
  compliance?: { residency: string; provider: string; region?: string; retentionDays: number };
}

const AskBody = z.object({ question: z.string().trim().min(3).max(1000) });
const ApproveBody = z.object({ reviewer: z.string().trim().min(1).max(80), text: z.string().max(8000).optional() });
const RejectBody = z.object({ reviewer: z.string().trim().min(1).max(80), reason: z.string().trim().min(1).max(1000) });
const EraseBody = z
  .object({
    actor: z.string().trim().min(1).max(80),
    /** Ticket or request number of the data-subject request. Don't put personal data here. */
    reference: z.string().trim().min(1).max(120),
    ids: z.array(z.string().min(1)).max(1000).optional(),
    q: z.string().trim().min(2).max(200).optional(),
  })
  .refine((b) => Boolean(b.ids?.length) !== Boolean(b.q), { message: "Give either ids or q" });
const IsoDate = z.string().datetime({ offset: true }).optional();

export function createApp(deps: AppDeps) {
  const app = new Hono();
  const generator = deps.generator ?? extractiveGenerator;
  const audit = deps.audit;
  if (audit) deps.reviews.on((event) => audit.recordReview(event));

  const admin: MiddlewareHandler = async (c, next) => {
    const given = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (deps.adminToken) {
      const a = Buffer.from(given);
      const b = Buffer.from(deps.adminToken);
      if (a.length !== b.length || !timingSafeEqual(a, b)) return c.json({ error: "Admin token required" }, 401);
    } else if (!deps.allowAdminWithoutToken) {
      return c.json({ error: "Admin endpoints are disabled (set ADMIN_TOKEN)" }, 403);
    }
    await next();
  };

  app.onError((err, c) => {
    if (err instanceof ReviewError) {
      const status = err.code === "not_found" ? 404 : err.code === "invalid_state" ? 409 : 400;
      return c.json({ error: err.message }, status);
    }
    if (err instanceof z.ZodError) return c.json({ error: "Invalid request", details: err.issues }, 400);
    console.error(err);
    return c.json({ error: "Internal error" }, 500);
  });

  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      mode: deps.mode,
      model: deps.model,
      embeddings: deps.kb.index.embeddingModel ?? null,
      documents: deps.kb.index.documents.length,
      chunks: deps.kb.index.chunks.length,
      uploads: Boolean(deps.allowUploads),
      compliance: deps.compliance ?? null,
      audit: audit ? { entries: audit.size, head: audit.head, intactAtStartup: audit.startup.ok } : null,
    }),
  );

  app.get("/api/documents", (c) =>
    c.json(
      deps.kb.index.documents.map((d) => ({
        ...d,
        chunks: deps.kb.index.chunks.filter((x) => x.docId === d.id).length,
      })),
    ),
  );

  app.get("/api/documents/:id", (c) => {
    const doc = deps.kb.docs.find((d) => d.id === c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    return c.json(doc);
  });

  app.post("/api/documents", async (c) => {
    if (!deps.allowUploads) return c.json({ error: "Uploads are disabled (set ALLOW_UPLOADS=true)" }, 403);
    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return c.json({ error: "Expected a 'file' field" }, 400);
    if (file.size > 10 * 1024 * 1024) return c.json({ error: "File too large (max 10 MB)" }, 413);
    if (!SUPPORTED.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      return c.json({ error: `Supported: ${SUPPORTED.join(", ")}` }, 415);
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await loadBuffer(file.name, data);
    await deps.saveUpload?.(file.name, data);
    audit?.append({
      actor: "uploader",
      action: "document.uploaded",
      target: doc.id,
      data: { fileName: file.name, bytes: file.size, sha256: sha256(data) },
    });
    const docs = [...deps.kb.docs.filter((d) => d.id !== doc.id), doc];
    deps.kb.replace(await buildIndex(docs, deps.embedder, deps.kb.index.glossary), docs);
    return c.json({ id: doc.id, title: doc.title }, 201);
  });

  app.post("/api/ask", async (c) => {
    const { question } = AskBody.parse(await c.req.json());
    const safeQuestion = deps.redact === false ? question : redactPII(question).text;
    const queryVector = deps.embedder && deps.kb.index.embeddingModel
      ? (await deps.embedder.embed([safeQuestion], "query"))[0]
      : undefined;
    const { answer, hits } = await ask(deps.kb.retriever, generator, safeQuestion, { queryVector });
    const draft = deps.reviews.create(safeQuestion, answer, hits);
    return c.json(draft, 201);
  });

  app.get("/api/drafts", (c) => {
    const status = c.req.query("status");
    const parsed = z.enum(["pending", "approved", "rejected"]).optional().parse(status || undefined);
    return c.json(deps.reviews.list(parsed));
  });

  app.get("/api/drafts/:id", (c) => c.json(deps.reviews.get(c.req.param("id"))));

  app.post("/api/drafts/:id/approve", async (c) => {
    const body = ApproveBody.parse(await c.req.json());
    return c.json(deps.reviews.approve(c.req.param("id"), body.reviewer, body.text));
  });

  app.post("/api/drafts/:id/reject", async (c) => {
    const body = RejectBody.parse(await c.req.json());
    return c.json(deps.reviews.reject(c.req.param("id"), body.reviewer, body.reason));
  });

  // ---- Audit trail (admin) ----

  app.get("/api/audit/verify", admin, (c) => c.json(audit ? audit.verify() : { error: "Audit log not configured" }, audit ? 200 : 404));

  /** Exports entries as JSON Lines. Verify offline with `npm run audit:verify -- file.jsonl`. */
  app.get("/api/audit/export", admin, (c) => {
    if (!audit) return c.json({ error: "Audit log not configured" }, 404);
    const from = IsoDate.parse(c.req.query("from") || undefined);
    const to = IsoDate.parse(c.req.query("to") || undefined);
    const records = audit.range(from && new Date(from).toISOString(), to && new Date(to).toISOString());
    const actor = c.req.query("actor")?.slice(0, 80) || "admin";
    const head = records.at(-1)?.hash ?? "";
    // Record the export itself, after taking the snapshot, so the export stays verifiable.
    audit.append({ actor, action: "audit.exported", data: { from: from ?? null, to: to ?? null, entries: records.length, head } });
    const body = records.map((r) => JSON.stringify(r)).join("\n") + (records.length ? "\n" : "");
    return c.body(body, 200, {
      "content-type": "application/x-ndjson; charset=utf-8",
      "content-disposition": `attachment; filename="sourcewise-audit-${new Date().toISOString().slice(0, 10)}.jsonl"`,
      "x-audit-entries": String(records.length),
      "x-audit-head": head,
    });
  });

  // ---- GDPR: access and erasure (admin) ----

  /** Art. 15: every stored draft that mentions the search term. */
  app.get("/api/privacy/drafts", admin, (c) => {
    const q = z.string().trim().min(2).max(200).parse(c.req.query("q") ?? "");
    const drafts = deps.reviews.search(q);
    audit?.append({ actor: c.req.query("actor")?.slice(0, 80) || "admin", action: "privacy.searched", data: { qSha256: sha256(q.toLowerCase()), matches: drafts.length } });
    return c.json(drafts);
  });

  /** Art. 17: permanently deletes the given drafts, or every draft matching `q`. */
  app.post("/api/privacy/erase", admin, async (c) => {
    const body = EraseBody.parse(await c.req.json());
    const ids = body.ids ?? deps.reviews.search(body.q!).map((d) => d.id);
    const erased = deps.reviews.erase(ids, body.actor, body.reference);
    return c.json({ erased: erased.map((d) => d.id), reference: body.reference });
  });

  return app;
}
