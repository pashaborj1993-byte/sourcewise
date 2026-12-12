/**
 * Removes obvious personal data before text leaves your infrastructure or lands in logs
 * (GDPR / DSGVO data minimisation). Deliberately conservative: it is a safety net, not a DLP system.
 */
const RULES: Array<[RegExp, string]> = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[E-MAIL]"],
  [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b/g, "[IBAN]"],
  [/(?<![\w-])(?:\+|00)\d{1,3}[\s/-]?(?:\(0\)[\s/-]?)?\d{2,5}(?:[\s/-]?\d{2,}){1,4}\b/g, "[TELEFON]"],
  [/(?<![\w-])0\d{2,5}[\s/-]\d{3,}(?:[\s-]?\d{2,})*\b/g, "[TELEFON]"],
];

export function redactPII(text: string): { text: string; redactions: number } {
  let count = 0;
  let out = text;
  for (const [re, label] of RULES) {
    out = out.replace(re, () => {
      count++;
      return label;
    });
  }
  return { text: out, redactions: count };
}
