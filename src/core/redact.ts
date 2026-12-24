/**
 * Removes obvious personal data before text leaves your infrastructure or lands in logs
 * (GDPR data minimisation). Deliberately conservative: it is a safety net, not a DLP system.
 */
const RULES: Array<[RegExp, string]> = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL]"],
  [/\(\d{3}\)\s?\d{3}-\d{4}\b|\b\d{3}-\d{3}-\d{4}\b/g, "[PHONE]"],
  [/\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}(?:[\s-]?[A-Z0-9]{1,3})?\b/gi, "[IBAN]"],
  [/(?<![\w-])(?:\+|00)\d{1,3}[\s/-]?(?:\(0\)[\s/-]?)?\d{2,5}(?:[\s/-]?\d{2,}){1,4}\b/g, "[PHONE]"],
  [/(?<![\w-])0\d{2,5}[\s/-]\d{3,}(?:[\s-]?\d{2,})*\b/g, "[PHONE]"],
];

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

export function redactPII(text: string): { text: string; redactions: number } {
  let count = 0;
  // Payment card numbers (validated with the Luhn checksum so order numbers are left alone).
  let out = text.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
    if (!luhn(m.replace(/\D/g, ""))) return m;
    count++;
    return "[CARD]";
  });
  for (const [re, label] of RULES) {
    out = out.replace(re, () => {
      count++;
      return label;
    });
  }
  return { text: out, redactions: count };
}
