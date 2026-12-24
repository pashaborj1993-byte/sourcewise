import { Hono, type Context, type MiddlewareHandler } from "hono";
import { z } from "zod";
import {
  ask,
  extractiveGenerator,
  redactPII,
  ReviewError,
  ReviewQueue,
  type AnswerGenerator,
  type Draft,
} from "../core/index.js";
import { login, perMinute, sameOrigin, type AppEnv, type Users } from "./access.js";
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
  /** Who may log in. Without it there are no logins: everyone can do everything (local use only). */
  users?: Users;
  /** Other origins the UI is served from, if any. */
  allowedOrigins?: string[];
  /** Questions per person per minute (default 30). */
  askLimit?: number;
  /** Persists an uploaded file (e.g. into the documents folder) so it survives restarts. */
  saveUpload?: (fileName: string, data: Uint8Array) => Promise<void>;
}

const AskBody = z.object({ question: z.string().trim().min(3).max(1000) });
const ApproveBody = z.object({ reviewer: z.string().trim().min(1).max(80), text: z.string().max(8000).optional() });
const RejectBody = z.object({ reviewer: z.string().trim().min(1).max(80), reason: z.string().trim().min(1).max(1000) });

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  const generator = deps.generator ?? extractiveGenerator;
  /** With logins on, only reviewers may approve, reject, upload, or see other people's questions. */
  const isReviewer = (c: Context<AppEnv>) => !deps.users || c.get("user")?.role === "reviewer";
  const mayRead = (c: Context<AppEnv>, d: Draft) => isReviewer(c) || d.history[0]?.actor === c.get("user")?.name;
  const reviewersOnly: MiddlewareHandler<AppEnv> = async (c, next) =>
    isReviewer(c) ? next() : c.json({ error: "Only reviewers can do this" }, 403);

  app.use("/api/*", sameOrigin(deps.allowedOrigins), login(deps.users));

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

  app.post("/api/documents", reviewersOnly, async (c) => {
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
    const existing = deps.kb.docs.find((d) => d.id === doc.id);
    if (existing) return c.json({ error: `"${existing.title}" already exists. Remove it from the documents folder first.` }, 409);
    await deps.saveUpload?.(file.name, data);
    const docs = [...deps.kb.docs, doc];
    deps.kb.replace(await buildIndex(docs, deps.embedder, deps.kb.index.glossary), docs);
    return c.json({ id: doc.id, title: doc.title }, 201);
  });

  app.post("/api/ask", perMinute(deps.askLimit ?? 30), async (c) => {
    const { question } = AskBody.parse(await c.req.json());
    const safeQuestion = deps.redact === false ? question : redactPII(question).text;
    const queryVector = deps.embedder && deps.kb.index.embeddingModel
      ? (await deps.embedder.embed([safeQuestion], "query"))[0]
      : undefined;
    const { answer, hits } = await ask(deps.kb.retriever, generator, safeQuestion, { queryVector });
    const draft = deps.reviews.create(safeQuestion, answer, hits, c.get("user")?.name);
    return c.json(draft, 201);
  });

  app.get("/api/drafts", (c) => {
    const status = c.req.query("status");
    const parsed = z.enum(["pending", "approved", "rejected"]).optional().parse(status || undefined);
    return c.json(deps.reviews.list(parsed).filter((d) => mayRead(c, d)));
  });

  app.get("/api/drafts/:id", (c) => {
    const draft = deps.reviews.get(c.req.param("id"));
    // Same answer as for an unknown id, so ids cannot be probed.
    return mayRead(c, draft) ? c.json(draft) : c.json({ error: `Draft ${draft.id} not found` }, 404);
  });

  app.post("/api/drafts/:id/approve", reviewersOnly, async (c) => {
    const body = ApproveBody.parse(await c.req.json());
    return c.json(deps.reviews.approve(c.req.param("id"), c.get("user")?.name ?? body.reviewer, body.text));
  });

  app.post("/api/drafts/:id/reject", reviewersOnly, async (c) => {
    const body = RejectBody.parse(await c.req.json());
    return c.json(deps.reviews.reject(c.req.param("id"), c.get("user")?.name ?? body.reviewer, body.reason));
  });

  return app;
}
