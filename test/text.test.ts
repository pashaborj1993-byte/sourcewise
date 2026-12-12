import { describe, expect, it } from "vitest";
import { applyGlossary, charNgrams, coverage, detectLanguage, fold, splitSentences, stem, tokenize } from "../src/core/text";

describe("English text processing", () => {
  it("collapses plural, past tense and -ing forms to one stem", () => {
    expect(stem("policies")).toBe(stem("policy"));
    expect(stem("approved")).toBe(stem("approve"));
    expect(stem("approving")).toBe(stem("approve"));
    expect(stem("expenses")).toBe(stem("expense"));
    expect(stem("stopped")).toBe(stem("stop"));
  });

  it("drops stop words", () => {
    expect(tokenize("How many holiday days do I get?")).toEqual([stem("holiday"), stem("days")]);
  });

  it("detects the corpus language", () => {
    expect(detectLanguage("The policy is valid for all employees and the managers.")).toBe("en");
    expect(detectLanguage("Die Richtlinie ist für alle Mitarbeitenden und die Führungskräfte gültig.")).toBe("de");
  });

  it("adds a shared concept token for glossary synonyms", () => {
    const glossary = [["mfa", "2fa", "multi-factor"]];
    const q = tokenize(applyGlossary("Is 2FA required?", glossary));
    const doc = tokenize(applyGlossary("Multi-factor authentication is mandatory.", glossary));
    expect(coverage(q, doc)).toBeGreaterThan(0);
    expect(applyGlossary("Nothing related", glossary)).toBe("Nothing related");
  });

  it("splits sentences but keeps dates and abbreviations intact", () => {
    expect(splitSentences("Use it by 31 March. See e.g. the portal. Done.")).toEqual([
      "Use it by 31 March.",
      "See e.g. the portal.",
      "Done.",
    ]);
  });
});

describe("German text processing", () => {
  it("folds umlauts and ß", () => {
    expect(fold("Gebühr Straße Öffnung Ärger")).toBe("gebuehr strasse oeffnung aerger");
  });

  it("drops stop words and stems inflections to the same token", () => {
    expect(tokenize("Wie viele Urlaubstage habe ich?", "de")).toEqual(["urlaubstag"]);
    expect(stem("kosten", "de")).toBe(stem("kostet", "de"));
  });

  it("builds padded character n-grams", () => {
    expect(charNgrams("Urlaub")).toContain("_url");
    expect(charNgrams("Urlaub")).toContain("aub_");
  });

  it("gives partial credit for compound parts, full credit for exact words", () => {
    const passage = tokenize("Übertragung von Resturlaub", "de");
    expect(coverage(tokenize("Resturlaub", "de"), passage)).toBe(1);
    expect(coverage(tokenize("Urlaub", "de"), passage)).toBeCloseTo(0.6);
    expect(coverage(tokenize("Gehalt", "de"), passage)).toBe(0);
  });

  it("does not match short words inside unrelated compounds", () => {
    expect(coverage(tokenize("nehmen", "de"), tokenize("Beispielunternehmen", "de"))).toBe(0);
  });

  it("keeps German ordinal dates and abbreviations inside sentences", () => {
    expect(splitSentences("Frist ist der 31. März. Danach z. B. nicht mehr. Siehe Nr. 4 oben.")).toEqual([
      "Frist ist der 31. März.",
      "Danach z. B. nicht mehr.",
      "Siehe Nr. 4 oben.",
    ]);
  });
});
