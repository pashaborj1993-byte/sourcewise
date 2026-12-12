/**
 * Text normalisation for lexical search, tuned for English with German support.
 *
 * - folds accents, umlauts and ß ("Gebühr" matches "Gebuehr", "café" matches "cafe")
 * - drops common English and German stop words
 * - applies a light, predictable suffix stemmer per language
 *   (English: "policies" → "policy", "approved"/"approving" → "approv"; German: CISTEM-style)
 * - produces character n-grams per word, so partial words and compounds still match
 *   ("expense" ↔ "expenses", "Urlaubsantrag" ↔ "Urlaub") without a dictionary
 */

export type Language = "en" | "de";

const EN_STOP =
  "a about above after again all also am an and any are as at be because been before being below between both but by can " +
  "could did do does doing down during each else ever every few for from further get gets got had has have having he her here " +
  "hers him his how i if in into is it its just me might more most much must my need no nor not now of off often on once only " +
  "or other our ours out over own please same shall she should so some such than that the their them then there these they " +
  "this those through to too under until up us very was we were what when where which while who whom why will with would " +
  "you your yours many long tell know want";

const DE_STOP =
  "der die das den dem des ein eine einer einem einen eines und oder aber auch als am an auf aus bei bin bis bist da dann " +
  "darf dass du durch er es für fuer hat habe haben hier ich ihr im in ist ja kann kein keine man mit muss müssen muessen " +
  "nach nicht noch nur ob sich sie sind so über ueber um uns von vor war was welche welcher welches wenn wer wie wir wird " +
  "werden wo zu zum zur gibt soll sollen mein meine meinen meines meinem dürfen duerfen viel viele wieviel wieviele lange " +
  "ab vom oft jetzt wurde wurden bekomme bekommen brauche brauchen tun ihn ihm unser unsere unseren hoch sein mache machen " +
  "gilt gelten will wollen wissen lang wann bitte etwa genau eigentlich denn mal immer";

const STOP_WORDS = new Set(`${EN_STOP} ${DE_STOP}`.split(/\s+/).map((w) => fold(w)));

export function fold(input: string): string {
  return input
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Light English stemmer: plural, past tense, -ing and -ly forms collapse to one stem. */
export function stemEn(word: string): string {
  let s = word;
  if (s.length <= 3 || /^\d/.test(s)) return s;
  if (s.endsWith("ies") && s.length > 4) s = s.slice(0, -3) + "y";
  else if (s.endsWith("sses")) s = s.slice(0, -2);
  else if (s.endsWith("s") && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.endsWith("ingly") && s.length > 7) s = s.slice(0, -5);
  else if (s.endsWith("ing") && s.length > 5) s = s.slice(0, -3);
  else if (s.endsWith("edly") && s.length > 6) s = s.slice(0, -4);
  else if (s.endsWith("ied") && s.length > 4) s = s.slice(0, -3) + "y";
  else if (s.endsWith("ed") && s.length > 4) s = s.slice(0, -2);
  else if (s.endsWith("ly") && s.length > 5) s = s.slice(0, -2);
  // "stopp(ed)" → "stop", "approv(e)" → "approv"
  if (/([b-df-hj-np-tv-z])\1$/.test(s) && !/(ll|ss|zz)$/.test(s)) s = s.slice(0, -1);
  if (s.endsWith("e") && s.length > 4) s = s.slice(0, -1);
  if (s.endsWith("y") && s.length > 4) s = s.slice(0, -1) + "i";
  return s;
}

/** Light German stemmer in the spirit of CISTEM (max two strips, so it stays predictable). */
export function stemDe(word: string): string {
  let s = word;
  for (let i = 0; i < 2 && s.length > 4; i++) {
    if (s.length > 5 && /(em|er|nd)$/.test(s)) s = s.slice(0, -2);
    else if (/[esnt]$/.test(s)) s = s.slice(0, -1);
    else break;
  }
  return s;
}

export function stem(word: string, lang: Language = "en"): string {
  return lang === "de" ? stemDe(word) : stemEn(word);
}

/** Folded words (no stemming, no stop-word removal). */
export function words(text: string): string[] {
  return fold(text).match(/[a-z0-9]+/g) ?? [];
}

/** Stemmed content tokens used for BM25 and coverage. */
export function tokenize(text: string, lang: Language = "en"): string[] {
  return words(text)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map((w) => stem(w, lang));
}

/** Guess whether a corpus is English or German from stop-word frequency. */
export function detectLanguage(text: string): Language {
  const ws = words(text.slice(0, 50_000));
  const en = new Set(["the", "and", "of", "to", "is", "for", "are", "with", "be", "will"]);
  const de = new Set(["der", "die", "das", "und", "ist", "fuer", "mit", "werden", "nicht", "den"]);
  let e = 0;
  let d = 0;
  for (const w of ws) {
    if (en.has(w)) e++;
    else if (de.has(w)) d++;
  }
  return d > e ? "de" : "en";
}

/** Character n-grams of each content word (padded), for compound-friendly matching. */
export function charNgrams(text: string, n = 4): string[] {
  const grams: string[] = [];
  for (const w of words(text)) {
    if (w.length < 3 || STOP_WORDS.has(w)) continue;
    const padded = `_${w}_`;
    if (padded.length <= n) {
      grams.push(padded);
      continue;
    }
    for (let i = 0; i + n <= padded.length; i++) grams.push(padded.slice(i, i + n));
  }
  return grams;
}

/** True when two stemmed tokens refer to the same word or one is a compound part of the other. */
export function tokensMatch(queryToken: string, docToken: string): boolean {
  if (queryToken === docToken) return true;
  if (queryToken.length < 4 || docToken.length < 4) return false;
  // Query word is part of a longer compound in the document ("urlaub" in "urlaubsantrag"),
  // or a document word is the head/modifier of a compound in the query ("resturlaub" ⊃ "urlaub").
  const head = (long: string, short: string) => long.startsWith(short) || (short.length >= 5 && long.endsWith(short));
  return head(docToken, queryToken) || (docToken.length >= 5 && head(queryToken, docToken));
}

/** Share of distinct query tokens that occur (or occur as a compound part) in the passage tokens. */
/**
 * Share of distinct query tokens found in the passage (exactly or as a compound part).
 * With `weight` (e.g. IDF), rare and therefore meaningful words count more than common ones.
 */
export function coverage(
  queryTokens: string[],
  passageTokens: string[],
  weight: (token: string) => number = () => 1,
): number {
  const q = [...new Set(queryTokens)];
  if (q.length === 0) return 0;
  const p = new Set(passageTokens);
  let hit = 0;
  let total = 0;
  for (const t of q) {
    const w = weight(t);
    total += w;
    // Exact word match counts fully, a compound-part match a bit less.
    if (p.has(t)) hit += w;
    else if ([...p].some((d) => tokensMatch(t, d))) hit += 0.6 * w;
  }
  return total ? hit / total : 0;
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    // Split after . ! ? but not after ordinal numbers ("31. März") or common abbreviations.
    .split(/(?<=[.!?])(?<!\b\d{1,2}\.)(?<!\b[a-zäöü]\.)(?<!\b(?:z\.\s?B|Nr|ca|bzw|inkl|ggf|Abs|Art|usw|evtl|Dr|Hr|Fr|St|vgl)\.)\s+(?=[A-ZÄÖÜ0-9„"(§])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * A glossary is a list of synonym groups, e.g. ["mfa", "2fa", "two-factor authentication"].
 * When any variant occurs in a text, a shared concept token is added, so a question about
 * "2FA" finds a policy that only says "multi-factor authentication". Applied to documents
 * and questions alike.
 */
export type Glossary = string[][];

export function applyGlossary(text: string, glossary: Glossary | undefined): string {
  if (!glossary?.length) return text;
  const folded = ` ${words(text).join(" ")} `;
  const concepts: string[] = [];
  glossary.forEach((group, i) => {
    if (group.some((variant) => folded.includes(` ${words(variant).join(" ")} `))) concepts.push(`zzconcept${i}`);
  });
  return concepts.length ? `${text} ${concepts.join(" ")}` : text;
}
