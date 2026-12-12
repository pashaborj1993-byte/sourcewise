/**
 * German-aware text normalisation for lexical search.
 *
 * - folds umlauts and ß (so "Gebühr" matches "Gebuehr")
 * - drops common German and English stop words
 * - applies a light CISTEM-style suffix stemmer (max two strips, so it stays predictable)
 * - produces character n-grams per word, which lets "Urlaubsantrag" match "Urlaub"
 *   without a compound-splitting dictionary
 */

const STOP_WORDS = new Set(
  (
    "der die das den dem des ein eine einer einem einen eines und oder aber auch als am an auf aus bei bin bis bist da dann " +
    "darf dass du durch er es für fuer hat habe haben hier ich ihr im in ist ja kann kein keine man mit muss müssen muessen " +
    "nach nicht noch nur ob sich sie sind so über ueber um uns von vor war was welche welcher welches wenn wer wie wir wird " +
    "werden wo zu zum zur gibt soll sollen mein meine meinen meines meinem dürfen duerfen darf viel viele wieviel wieviele lange " +
    "ab vom oft jetzt wurde wurden bekomme bekommen brauche brauchen tun ihn ihm unser unsere unseren hoch sein mache machen " +
    "gilt gelten will wollen wissen lang wann bitte etwa genau eigentlich denn mal immer " +
    "a an and are as at be by can do does for from how i in is it many may much of on or should the to what when where which who why will with"
  ).split(/\s+/),
);

export function fold(input: string): string {
  return input
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
}

export function stem(word: string): string {
  let s = word;
  for (let i = 0; i < 2 && s.length > 4; i++) {
    if (s.length > 5 && /(em|er|nd)$/.test(s)) s = s.slice(0, -2);
    else if (/[esnt]$/.test(s)) s = s.slice(0, -1);
    else break;
  }
  return s;
}

/** Folded words (no stemming, no stop-word removal). */
export function words(text: string): string[] {
  return fold(text).match(/[a-z0-9]+/g) ?? [];
}

/** Stemmed content tokens used for BM25 and coverage. */
export function tokenize(text: string): string[] {
  return words(text)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map(stem);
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
