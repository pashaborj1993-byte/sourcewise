import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { ReviewQueue, type Draft, type ReviewStorage } from "../core/index.js";
import { createApp } from "./app.js";
import { claudeGenerator } from "./claude.js";
import { embedderFromEnv } from "./embeddings.js";
import { buildIndex, KnowledgeBase, loadIndex, saveIndex } from "./knowledge.js";
import { loadDirectory } from "./loaders.js";

const env = process.env;
const DOCS_DIR = resolve(env.DOCS_DIR ?? "data/docs");
const INDEX_PATH = resolve(env.INDEX_PATH ?? "data/index.json");
const REVIEWS_PATH = resolve(env.REVIEWS_PATH ?? "data/reviews.json");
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

const embedder = embedderFromEnv(env);
const docs = await loadDirectory(DOCS_DIR);
let index = existsSync(INDEX_PATH) ? await loadIndex(INDEX_PATH) : undefined;
const stale = !index || index.documents.length !== docs.length || (embedder?.model ?? undefined) !== index.embeddingModel;
if (stale) {
  console.log(`Indexing ${docs.length} documents from ${DOCS_DIR}${embedder ? ` with ${embedder.model}` : ""}…`);
  index = await buildIndex(docs, embedder);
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
  allowUploads: env.ALLOW_UPLOADS === "true",
});

if (existsSync("dist/web")) {
  app.use("/*", serveStatic({ root: "./dist/web" }));
  app.get("*", serveStatic({ path: "./dist/web/index.html" }));
}

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`Quellenklar running on http://localhost:${info.port} (${hasClaude ? `Claude: ${model}` : "offline extractive mode"})`);
});
