import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { ReviewQueue, type Draft, type ReviewStorage } from "../core/index.js";
import { usersFromEnv } from "./access.js";
import { createApp } from "./app.js";
import { claudeGenerator } from "./claude.js";
import { embedderFromEnv } from "./embeddings.js";
import { buildIndex, KnowledgeBase, loadGlossary, loadIndex, saveIndex } from "./knowledge.js";
import { loadDirectory } from "./loaders.js";

// Load .env if present (Node 20.12+), so `npm start` picks up API keys without extra tooling.
if (existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;
const DOCS_DIR = resolve(env.DOCS_DIR ?? "data/docs");
const INDEX_PATH = resolve(env.INDEX_PATH ?? "data/index.json");
const REVIEWS_PATH = resolve(env.REVIEWS_PATH ?? "data/reviews.json");
const GLOSSARY_PATH = resolve(env.GLOSSARY_PATH ?? "data/glossary.json");
const PORT = Number(env.PORT ?? 8787);

function fileStorage(path: string): ReviewStorage {
  return {
    load: () => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Draft[]) : []),
    save: (drafts) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(drafts, null, 2));
    },
  };
}

const users = usersFromEnv(env.USERS);
if (!users && env.NODE_ENV === "production") {
  console.warn("WARNING: USERS is not set, so anyone who can open this address can read questions and approve answers.");
}

const embedder = embedderFromEnv(env);
const glossary = await loadGlossary(GLOSSARY_PATH);
const docs = await loadDirectory(DOCS_DIR);
let index = existsSync(INDEX_PATH) ? await loadIndex(INDEX_PATH) : undefined;
const fingerprint = (ids: string[]) => [...ids].sort().join("|");
const stale =
  !index ||
  fingerprint(index.documents.map((d) => d.id)) !== fingerprint(docs.map((d) => d.id)) ||
  JSON.stringify(index.glossary ?? null) !== JSON.stringify(glossary ?? null) ||
  (embedder?.model ?? undefined) !== index.embeddingModel;
if (stale) {
  console.log(`Indexing ${docs.length} documents from ${DOCS_DIR}${embedder ? ` with ${embedder.model}` : ""}…`);
  index = await buildIndex(docs, embedder, glossary);
  await saveIndex(INDEX_PATH, index);
}

const hasClaude = Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) && env.ANSWER_MODE !== "extractive";
const model = env.CLAUDE_MODEL ?? "claude-opus-5-5";
const app = createApp({
  kb: new KnowledgeBase(index!, docs),
  reviews: new ReviewQueue(fileStorage(REVIEWS_PATH)),
  generator: hasClaude
    ? claudeGenerator({ model, effort: env.CLAUDE_EFFORT as "low" | "medium" | "high" | undefined })
    : undefined,
  embedder: index!.embeddingModel ? embedder : undefined,
  mode: hasClaude ? "claude" : "extractive",
  model: hasClaude ? model : undefined,
  redact: env.REDACT_PII !== "false",
  // Uploads are on for local use and off in production unless explicitly enabled.
  allowUploads: env.ALLOW_UPLOADS ? env.ALLOW_UPLOADS === "true" : env.NODE_ENV !== "production",
  users,
  allowedOrigins: env.ALLOWED_ORIGINS?.split(",").map((o) => o.trim()).filter(Boolean),
  askLimit: env.ASK_LIMIT_PER_MINUTE ? Number(env.ASK_LIMIT_PER_MINUTE) : undefined,
  saveUpload: (name, data) => writeFile(join(DOCS_DIR, basename(name)), data),
});

if (existsSync("dist/web")) {
  app.use("/*", serveStatic({ root: "./dist/web" }));
  app.get("*", serveStatic({ path: "./dist/web/index.html" }));
}

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`Sourcewise running on http://localhost:${info.port} (${hasClaude ? `Claude: ${model}` : "offline extractive mode"})`);
});
