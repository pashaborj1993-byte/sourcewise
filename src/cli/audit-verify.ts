/**
 * Verifies an exported (or live) audit log offline.
 *
 *   npm run audit:verify -- sourcewise-audit-2026-12-12.jsonl [--expect-head <hash>]
 *
 * Set AUDIT_HMAC_KEY to the server's key when the log is signed. Exit code 0 = intact.
 */
import { readFileSync } from "node:fs";
import { parseJsonl, verifyChain } from "../server/audit.js";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const headIdx = args.indexOf("--expect-head");
const expectHead = headIdx >= 0 ? args[headIdx + 1] : undefined;
if (!file) {
  console.error("Usage: npm run audit:verify -- <audit.jsonl> [--expect-head <hash>]");
  process.exit(2);
}

const records = parseJsonl(readFileSync(file, "utf8"));
const result = verifyChain(records, process.env.AUDIT_HMAC_KEY || undefined);
const first = records[0];
const last = records.at(-1);
console.log(`Entries:  ${result.entries}${first ? ` (seq ${first.seq}–${last!.seq}, ${first.at} → ${last!.at})` : ""}`);
console.log(`Signed:   ${records.some((r) => r.alg === "hmac-sha256") ? "HMAC-SHA256" : "SHA-256 only"}`);
console.log(`Head:     ${result.head}`);
if (!result.ok) {
  console.error(`BROKEN at entry ${result.brokenAt}: ${result.error}`);
  process.exit(1);
}
if (expectHead && expectHead !== result.head) {
  console.error(`Head does not match the anchored value ${expectHead}`);
  process.exit(1);
}
console.log("Chain intact.");
