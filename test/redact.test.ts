import { describe, expect, it } from "vitest";
import { redactPII } from "../src/core/redact";

describe("redactPII", () => {
  it("removes e-mail addresses, IBANs and phone numbers", () => {
    const { text, redactions } = redactPII(
      "Bitte an max.muster@firma.de, IBAN DE89 3704 0044 0532 0130 00, Tel. +49 30 1234567 oder 030 9876543.",
    );
    expect(text).toBe("Bitte an [EMAIL], IBAN [IBAN], Tel. [PHONE] oder [PHONE].");
    expect(redactions).toBe(4);
  });

  it("handles English-language formats and payment cards", () => {
    const { text } = redactPII("Call (555) 123-4567 or +44 20 7946 0958, card 4111 1111 1111 1111, order 1234 5678 9012 3456.");
    expect(text).toBe("Call [PHONE] or [PHONE], card [CARD], order 1234 5678 9012 3456.");
  });

  it("leaves amounts, dates and paragraph numbers alone", () => {
    const input = "Am 31.03.2026 werden 1.500 Euro fällig, siehe § 288 BGB und 0,30 Euro pro km.";
    expect(redactPII(input).text).toBe(input);
  });
});
