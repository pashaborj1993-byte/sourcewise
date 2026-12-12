import Anthropic from "@anthropic-ai/sdk";
import type { AnswerGenerator } from "../core/pipeline.js";
import { toCitation } from "../core/extractive.js";
import type { AnswerSegment, Citation, GeneratedAnswer, RetrievalHit } from "../core/index.js";
import type { ClaudeClient } from "./provider.js";

const SYSTEM_PROMPT = `You answer questions from employees of a company using ONLY the company documents provided.

Rules:
- Answer in the language of the question. Be brief and concrete: amounts, deadlines, who to contact.
- Every factual statement must be supported by a citation from the documents. Do not use outside knowledge.
- If the documents do not answer the question, say so plainly in one sentence and suggest who could help, based on the documents if possible. Do not guess.
- Do not repeat the question or add a preamble.
- Your answer is a draft that a human reviewer will check before it is sent.`;

export interface ClaudeOptions {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Claude API, Bedrock or Vertex client (see provider.ts). Defaults to the Claude API. */
  client?: ClaudeClient;
  /**
   * Send the server-side refusal fallback parameter. Only the Claude API accepts it; on Bedrock
   * and Vertex leave it off (the client can carry the SDK's fallback middleware instead).
   */
  serverFallbacks?: boolean;
}

/**
 * Generates a grounded draft with Claude's native citations: each retrieved passage is passed as
 * a plain-text document with citations enabled, so every cited sentence points at an exact quote.
 */
export function claudeGenerator(opts: ClaudeOptions = {}): AnswerGenerator {
  const client = opts.client ?? new Anthropic();
  const model = opts.model ?? "claude-opus-5-5";
  // Route refusals to a fallback model instead of failing the request (Claude API only).
  const fallback = opts.serverFallbacks === false ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
  return {
    async generate(question: string, hits: RetrievalHit[]): Promise<GeneratedAnswer> {
      const response = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        system: SYSTEM_PROMPT,
        output_config: opts.effort ? { effort: opts.effort } : undefined,
        ...fallback,
        messages: [
          {
            role: "user",
            content: [
              ...hits.map((h) => ({
                type: "document" as const,
                title: `${h.chunk.docTitle}${h.chunk.section ? " › " + h.chunk.section : ""}`,
                source: { type: "text" as const, media_type: "text/plain" as const, data: h.chunk.text },
                citations: { enabled: true },
              })),
              { type: "text" as const, text: question },
            ],
          },
        ],
      });

      if (response.stop_reason === "refusal") {
        return { mode: "abstained", segments: [], citations: [], model: response.model, reason: "model-refusal" };
      }

      const citations: Citation[] = [];
      const keyToN = new Map<string, number>();
      const segments: AnswerSegment[] = [];
      for (const block of response.content) {
        if (block.type !== "text") continue;
        const nums: number[] = [];
        for (const c of block.citations ?? []) {
          if (c.type !== "char_location") continue;
          const hit = hits[c.document_index];
          if (!hit) continue;
          const key = `${c.document_index}:${c.start_char_index}`;
          let n = keyToN.get(key);
          if (!n) {
            n = citations.length + 1;
            keyToN.set(key, n);
            citations.push(toCitation(hit, n, c.cited_text.trim()));
          }
          if (!nums.includes(n)) nums.push(n);
        }
        if (block.text.trim() || nums.length) segments.push({ text: block.text, citations: nums });
      }
      // No citation at all usually means "the documents do not cover this": flag it for the reviewer.
      return {
        mode: "claude",
        segments: mergeSegments(segments),
        citations,
        model: response.model,
        reason: citations.length ? undefined : "no-citations",
      };
    },
  };
}

/** Claude splits text into many small blocks around citations; tidy them for display. */
function mergeSegments(segments: AnswerSegment[]): AnswerSegment[] {
  const out: AnswerSegment[] = [];
  for (const s of segments) {
    const prev = out[out.length - 1];
    if (prev && prev.citations.length === 0 && s.citations.length === 0) prev.text += s.text;
    else out.push({ text: s.text, citations: [...s.citations] });
  }
  return out.map((s) => ({ ...s, text: s.text.replace(/\s+$/, s.citations.length ? "" : " ") })).filter((s) => s.text.trim() || s.citations.length);
}
