import { extractiveAnswer } from "./extractive.js";
import { HybridRetriever, shouldAbstain, type AbstainPolicy } from "./retriever.js";
import type { GeneratedAnswer, RetrievalHit } from "./types.js";
import type { Glossary, Language } from "./text.js";

/** Anything that can turn a question + passages into a cited answer (Claude, or the offline mode). */
export interface AnswerGenerator {
  generate(question: string, hits: RetrievalHit[], ctx?: GenerationContext): Promise<GeneratedAnswer>;
}

export interface GenerationContext {
  language?: Language;
  glossary?: Glossary;
}

export const extractiveGenerator: AnswerGenerator = {
  generate: async (q, hits, ctx) => extractiveAnswer(q, hits, { ...ctx }),
};

export interface AskResult {
  answer: GeneratedAnswer;
  hits: RetrievalHit[];
}

export async function ask(
  retriever: HybridRetriever,
  generator: AnswerGenerator,
  question: string,
  opts: { k?: number; queryVector?: number[]; abstain?: AbstainPolicy } = {},
): Promise<AskResult> {
  const hits = retriever.search(question, { k: opts.k ?? 5, queryVector: opts.queryVector });
  if (shouldAbstain(hits, opts.abstain)) {
    return { hits, answer: { mode: "abstained", segments: [], citations: [], reason: "no-relevant-source" } };
  }
  return {
    hits,
    answer: await generator.generate(question, hits, { language: retriever.language, glossary: retriever.opts.glossary }),
  };
}
