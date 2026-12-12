import { describe, expect, it } from "vitest";
import { charNgrams, coverage, fold, splitSentences, stem, tokenize } from "../src/core/text";

describe("German text normalisation", () => {
  it("folds umlauts and ß", () => {
    expect(fold("Gebühr Straße Öffnung Ärger")).toBe("gebuehr strasse oeffnung aerger");
  });

  it("drops stop words and stems inflections to the same token", () => {
    expect(tokenize("Wie viele Urlaubstage habe ich?")).toEqual(["urlaubstag"]);
    expect(stem("kosten")).toBe(stem("kostet"));
  });

  it("builds padded character n-grams", () => {
    expect(charNgrams("Urlaub")).toContain("_url");
    expect(charNgrams("Urlaub")).toContain("aub_");
  });

  it("gives partial credit for compound parts, full credit for exact words", () => {
    const passage = tokenize("Übertragung von Resturlaub");
    expect(coverage(tokenize("Resturlaub"), passage)).toBe(1);
    expect(coverage(tokenize("Urlaub"), passage)).toBeCloseTo(0.6);
    expect(coverage(tokenize("Gehalt"), passage)).toBe(0);
  });

  it("does not match short words inside unrelated compounds", () => {
    expect(coverage(tokenize("nehmen"), tokenize("Beispielunternehmen"))).toBe(0);
  });

  it("splits sentences but keeps German dates and abbreviations intact", () => {
    expect(splitSentences("Frist ist der 31. März. Danach z. B. nicht mehr. Siehe Nr. 4 oben.")).toEqual([
      "Frist ist der 31. März.",
      "Danach z. B. nicht mehr.",
      "Siehe Nr. 4 oben.",
    ]);
  });
});
