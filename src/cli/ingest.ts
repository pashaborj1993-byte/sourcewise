/** Builds the search index. Usage: npm run ingest [-- <docsDir> <outFile>] */
import { resolve } from "node:path";
import { embedderFromEnv } from "../server/embeddings.js";
import { buildIndex, loadGlossary, saveIndex } from "../server/knowledge.js";
import { loadDirectory } from "../server/loaders.js";

const [dir = "data/docs", out = "data/index.json"] = process.argv.slice(2);
const docs = await loadDirectory(resolve(dir));
const embedder = process.env.NO_EMBEDDINGS ? undefined : embedderFromEnv();
const index = await buildIndex(docs, embedder, await loadGlossary(resolve(process.env.GLOSSARY_PATH ?? "data/glossary.json")));
await saveIndex(resolve(out), index);
console.log(`Indexed ${docs.length} documents into ${index.chunks.length} chunks → ${out}${embedder ? ` (${embedder.model})` : ""}`);
