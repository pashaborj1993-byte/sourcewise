import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { ReviewQueue, type Draft, type ReviewStorage } from "../core/index.js";
import { createApp } from "./app.js";
import { AuditLog, fileAuditSink } from "./audit.js";
import { claudeGenerator } from "./claude.js";
import { embedderFromEnv } from "./embeddings.js";
import { buildIndex, KnowledgeBase, loadGlossary, loadIndex, saveIndex } from "./knowledge.js";
import { loadDirectory } from "./loaders.js";
import { createClaudeClient, providerConfigured, providerFromEnv, residencyProblems, supportsServerFallbacks, type Residency } from "./provider.js";

// Load .env if present (Node 20.12+), so `npm start` picks up API keys without extra tooling.
if (existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;
const DOCS_DIR = resolve(env.DOCS_DIR ?? "data/docs");
const INDEX_PATH = resolve(env.INDEX_PATH ?? "data/index.json");
const REVIEWS_PATH = resolve(env.REVIEWS_PATH ?? "data/reviews.json");
const GLOSSARY_PATH = resolve(env.GLOSSARY_PATH ?? "data/glossary.json");
const AUDIT_PATH = resolve(env.AUDIT_PATH ?? "data/audit.jsonl");
const PORT = Number(env.PORT ?? 8787);
const RETENTION_DAYS = Number(env.RETENTION_DAYS ?? 0);
if (!Number.isFinite(RETENTION_DAYS) || RETENTION_DAYS < 0) throw new Error("RETENTION_DAYS must be a number of days (0 = keep forever)");
const RESIDENCY: Residency = env.DATA_RESIDENCY?.toLowerCase() === "eu" ? "eu" : "any";
const production = env.NODE_ENV === "production";

function fileStorage(path: string): ReviewStorage {
  return {
    load: () => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Draft[]) : []),
    save: (drafts) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(drafts, null, 2));
    },
  };
}

const providerCfg = providerFromEnv(env);
const hasClaude = providerConfigured(providerCfg, env) && env.ANSWER_MODE !== "extractive";
const problems = residencyProblems(providerCfg, RESIDENCY, hasClaude);
if (problems.length) {
  console.error(`DATA_RESIDENCY=eu: refusing to start.\n- ${problems.join("\n- ")}`);
  process.exit(1);
}

const audit = new AuditLog(fileAuditSink(AUDIT_PATH), { key: env.AUDIT_HMAC_KEY });
if (!audit.startup.ok) {
  console.error(`AUDIT LOG INTEGRITY FAILURE in ${AUDIT_PATH} at entry ${audit.startup.brokenAt}: ${audit.startup.error}`);
  if (env.AUDIT_FAIL_CLOSED === "true") process.exit(1);
}
if (production && !env.AUDIT_HMAC_KEY) console.warn("AUDIT_HMAC_KEY is not set: the audit chain is hashed but not signed.");
if (production && !env.ADMIN_TOKEN) console.warn("ADMIN_TOKEN is not set: audit export and privacy endpoints are disabled.");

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

const model = providerCfg.model;
const reviews = new ReviewQueue(fileStorage(REVIEWS_PATH));
const app = createApp({
  kb: new KnowledgeBase(index!, docs),
  reviews,
  audit,
  adminToken: env.ADMIN_TOKEN || undefined,
  allowAdminWithoutToken: !production,
  compliance: { residency: RESIDENCY, provider: hasClaude ? providerCfg.provider : "offline", region: hasClaude ? providerCfg.region : undefined, retentionDays: RETENTION_DAYS },
  generator: hasClaude
    ? claudeGenerator({
        model,
        effort: env.CLAUDE_EFFORT as "low" | "medium" | "high" | undefined,
        client: createClaudeClient(providerCfg),
        serverFallbacks: supportsServerFallbacks(providerCfg),
      })
    : undefined,
  embedder: index!.embeddingModel ? embedder : undefined,
  mode: hasClaude ? "claude" : "extractive",
  model: hasClaude ? model : undefined,
  redact: env.REDACT_PII !== "false",
  // Uploads are on for local use and off in production unless explicitly enabled.
  allowUploads: env.ALLOW_UPLOADS ? env.ALLOW_UPLOADS === "true" : env.NODE_ENV !== "production",
  saveUpload: (name, data) => writeFile(join(DOCS_DIR, basename(name)), data),
});

// Record how this instance is configured, so auditors can see residency and retention over time.
audit.append({
  actor: "system",
  action: "system.started",
  data: {
    residency: RESIDENCY,
    provider: hasClaude ? providerCfg.provider : "offline",
    region: hasClaude ? (providerCfg.region ?? null) : null,
    model: hasClaude ? model : null,
    embeddings: index!.embeddingModel ?? null,
    retentionDays: RETENTION_DAYS,
    piiRedaction: env.REDACT_PII !== "false",
    auditSigned: Boolean(env.AUDIT_HMAC_KEY),
    auditIntactAtStartup: audit.startup.ok,
  },
});

// Retention: delete drafts older than RETENTION_DAYS at start-up and then every hour.
function runRetention() {
  if (!RETENTION_DAYS) return;
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
  const removed = reviews.purge(cutoff);
  if (removed.length) {
    audit.append({ actor: "retention", action: "retention.run", data: { cutoff: cutoff.toISOString(), purged: removed.length } });
    console.log(`Retention: deleted ${removed.length} drafts created before ${cutoff.toISOString()}`);
  }
}
runRetention();
setInterval(runRetention, 3_600_000).unref();

if (existsSync("dist/web")) {
  app.use("/*", serveStatic({ root: "./dist/web" }));
  app.get("*", serveStatic({ path: "./dist/web/index.html" }));
}

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`Sourcewise running on http://localhost:${info.port} (${hasClaude ? `Claude: ${model} via ${providerCfg.provider}${providerCfg.region ? ` ${providerCfg.region}` : ""}` : "offline extractive mode"}${RESIDENCY === "eu" ? ", EU residency enforced" : ""})`);
});
