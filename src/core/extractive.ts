import { applyGlossary, coverage, detectLanguage, splitSentences, tokenize, type Glossary, type Language } from "./text.js";
import type { Citation, GeneratedAnswer, RetrievalHit } from "./types.js";

export function toCitation(hit: RetrievalHit, n: number, quote?: string): Citation {
  const c = hit.chunk;
  return {
    n,
    chunkId: c.id,
    docId: c.docId,
    docTitle: c.docTitle,
    section: c.section,
    source: c.source,
    page: c.page,
    quote: quote ?? c.text,
    passage: c.text,
  };
}

/**
 * Offline answer mode (no API key needed): picks the sentences that best match the question
 * from the retrieved passages and cites each of them. Used for the static demo and for tests.
 */
export function extractiveAnswer(
  question: string,
  hits: RetrievalHit[],
  opts: { maxSentences?: number; language?: Language; glossary?: Glossary } = {},
): GeneratedAnswer {
  const maxSentences = opts.maxSentences ?? 3;
  const g = opts.glossary;
  const lang = opts.language ?? detectLanguage(hits.map((h) => h.chunk.text).join("\n"));
  const q = tokenize(applyGlossary(question, g), lang);
  const candidates: Array<{ sentence: string; hit: RetrievalHit; score: number; order: number }> = [];
  hits.slice(0, 4).forEach((hit, rank) => {
    splitSentences(hit.chunk.text.replace(/^#+\s.*$/gm, "")).forEach((sentence, order) => {
      if (sentence.length < 25) return;
      // The section heading is context for every sentence below it ("Übertragung von Resturlaub").
      const score = coverage(q, tokenize(applyGlossary(`${sentence} ${hit.chunk.section}`, g), lang)) - rank * 0.05;
      candidates.push({ sentence: sentence.replace(/^[-*]\s+/, ""), hit, score, order });
    });
  });
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0]?.score ?? 0;
  // Only keep sentences that are nearly as relevant as the best one, so the answer stays on topic.
  const picked = candidates.filter((c) => c.score >= 0.35 && c.score >= best * 0.8).slice(0, maxSentences);
  if (picked.length === 0) {
    return { mode: "abstained", segments: [], citations: [], reason: "no-matching-sentence" };
  }
  // Keep document order inside the same passage so the answer reads naturally.
  picked.sort((a, b) => (a.hit === b.hit ? a.order - b.order : 0));
  // One citation per passage: sentences from the same chunk share a number and one highlighted span.
  const citations: Citation[] = [];
  const byChunk = new Map<string, Citation>();
  const segments = picked.map((p) => {
    let cite = byChunk.get(p.hit.chunk.id);
    if (!cite) {
      cite = toCitation(p.hit, citations.length + 1, p.sentence);
      byChunk.set(p.hit.chunk.id, cite);
      citations.push(cite);
    } else {
      cite.quote = spanCovering(p.hit.chunk.text, cite.quote, p.sentence);
    }
    return { text: p.sentence, citations: [cite.n] };
  });
  // Consecutive sentences from the same passage read as one segment with one marker.
  const merged = segments.reduce<typeof segments>((acc, seg) => {
    const prev = acc[acc.length - 1];
    if (prev && prev.citations[0] === seg.citations[0]) prev.text += " " + seg.text;
    else acc.push({ ...seg });
    return acc;
  }, []);
  return { mode: "extractive", segments: merged, citations };
}

export function answerToText(answer: Pick<GeneratedAnswer, "segments">): string {
  return answer.segments
    .map((s) => s.text + (s.citations.length ? " " + s.citations.map((n) => `[${n}]`).join("") : ""))
    .join(" ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

/** Smallest slice of `passage` containing both quotes (falls back to the first quote). */
function spanCovering(passage: string, a: string, b: string): string {
  const ia = passage.indexOf(a);
  const ib = passage.indexOf(b);
  if (ia < 0 || ib < 0) return a;
  return passage.slice(Math.min(ia, ib), Math.max(ia + a.length, ib + b.length));
}
