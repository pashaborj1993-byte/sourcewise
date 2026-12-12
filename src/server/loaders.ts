import { readdir, readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { SourceDocument } from "../core/index.js";

export const SUPPORTED = [".md", ".markdown", ".txt", ".pdf"];

export function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/\.[a-z0-9]+$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "dokument"
  );
}

function titleFrom(text: string, fileName: string): string {
  const h1 = /^#\s+(.+)$/m.exec(text);
  return h1 ? h1[1]!.trim() : basename(fileName, extname(fileName)).replace(/[-_]+/g, " ");
}

export async function loadBuffer(fileName: string, data: Uint8Array): Promise<SourceDocument> {
  const ext = extname(fileName).toLowerCase();
  if (ext === ".pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const { text: pages } = await extractText(pdf, { mergePages: false });
    const pageStarts: number[] = [];
    let text = "";
    for (const page of pages as string[]) {
      pageStarts.push(text.length);
      text += page.replace(/[ \t]+\n/g, "\n").trim() + "\n\n";
    }
    return { id: slug(fileName), title: titleFrom(text, fileName), source: fileName, text, pageStarts };
  }
  if (!SUPPORTED.includes(ext)) throw new Error(`Unsupported file type: ${ext}`);
  const text = new TextDecoder("utf-8").decode(data).replace(/\r\n/g, "\n");
  return { id: slug(fileName), title: titleFrom(text, fileName), source: fileName, text };
}

export async function loadDirectory(dir: string): Promise<SourceDocument[]> {
  const files = (await readdir(dir)).filter((f) => SUPPORTED.includes(extname(f).toLowerCase())).sort();
  return Promise.all(files.map(async (f) => loadBuffer(f, await readFile(join(dir, f)))));
}
