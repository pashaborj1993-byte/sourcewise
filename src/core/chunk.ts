import type { Chunk, SourceDocument } from "./types.js";
import { splitSentences } from "./text.js";

export interface ChunkOptions {
  /** Aim for chunks of about this many characters. */
  targetSize?: number;
  /** Never exceed this (long paragraphs are split by sentence). */
  maxSize?: number;
}

interface Block {
  start: number;
  end: number;
  section: string;
  heading: boolean;
}

/**
 * Structure-aware chunking: Markdown headings become the section path, paragraphs are
 * packed into chunks of ~targetSize characters and never cross a top-level section.
 * Every chunk keeps exact character offsets so the UI can highlight the source passage.
 */
export function chunkDocument(doc: SourceDocument, opts: ChunkOptions = {}): Chunk[] {
  const target = opts.targetSize ?? 700;
  const max = opts.maxSize ?? 1200;
  const blocks = splitBlocks(doc.text);
  const chunks: Chunk[] = [];
  let current: Block[] = [];

  const flush = () => {
    const content = current.filter((b) => !b.heading);
    if (content.length === 0) {
      current = [];
      return;
    }
    const start = current[0]!.start;
    const end = current[current.length - 1]!.end;
    pushChunk(doc, chunks, start, end, content[0]!.section);
    current = [];
  };

  for (const block of blocks) {
    const len = block.end - block.start;
    const size = current.length ? block.end - current[0]!.start : 0;
    const sectionChanged =
      current.length > 0 &&
      (topSection(current[0]!.section) !== topSection(block.section) ||
        // Keep PDF chunks on one page so every citation points at a single page.
        pageAt(doc.pageStarts, current[0]!.start) !== pageAt(doc.pageStarts, block.start));
    if (block.heading && current.some((b) => !b.heading)) flush();
    else if (sectionChanged || (current.length && size > target)) flush();

    if (!block.heading && len > max) {
      flush();
      splitLong(doc, block, max).forEach(([s, e]) => pushChunk(doc, chunks, s, e, block.section));
      continue;
    }
    current.push(block);
  }
  flush();
  return chunks;
}

function topSection(section: string): string {
  return section.split(" › ")[0] ?? "";
}

function pushChunk(doc: SourceDocument, chunks: Chunk[], start: number, end: number, section: string) {
  const text = doc.text.slice(start, end).trim();
  if (!text) return;
  chunks.push({
    id: `${doc.id}#${chunks.length + 1}`,
    docId: doc.id,
    docTitle: doc.title,
    source: doc.source,
    section,
    text,
    start,
    end,
    page: pageAt(doc.pageStarts, start),
  });
}

export function pageAt(pageStarts: number[] | undefined, offset: number): number | undefined {
  if (!pageStarts?.length) return undefined;
  let page = 1;
  for (let i = 0; i < pageStarts.length; i++) if (pageStarts[i]! <= offset) page = i + 1;
  return page;
}

function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const headings: string[] = [];
  const re = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[0];
    const h = /^(#{1,6})\s+(.*)$/.exec(raw.trim());
    if (h && !raw.trim().includes("\n")) {
      const level = h[1]!.length;
      headings.length = level - 1;
      headings[level - 1] = h[2]!.trim();
      blocks.push({ start: m.index, end: m.index + raw.length, section: sectionName(headings), heading: true });
    } else {
      blocks.push({ start: m.index, end: m.index + raw.length, section: sectionName(headings), heading: false });
    }
  }
  return blocks;
}

function sectionName(headings: string[]): string {
  // The H1 is usually the document title, which is shown separately.
  const parts = headings.slice(1).filter(Boolean);
  return parts.length ? parts.join(" › ") : headings.filter(Boolean)[0] ?? "";
}

function splitLong(doc: SourceDocument, block: Block, max: number): Array<[number, number]> {
  const slice = doc.text.slice(block.start, block.end);
  const out: Array<[number, number]> = [];
  let cursor = 0;
  let chunkStart = 0;
  for (const sentence of splitSentences(slice)) {
    const firstWord = sentence.slice(0, Math.min(sentence.length, 25));
    const idx = slice.indexOf(firstWord, cursor);
    const sStart = idx >= 0 ? idx : cursor;
    const sEnd = sStart + sentence.length;
    if (sEnd - chunkStart > max && sStart > chunkStart) {
      out.push([block.start + chunkStart, block.start + sStart]);
      chunkStart = sStart;
    }
    cursor = Math.max(cursor, sEnd);
  }
  out.push([block.start + chunkStart, block.end]);
  return out;
}
