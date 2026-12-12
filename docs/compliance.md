# Audit trail and GDPR controls

Sourcewise keeps two kinds of records, and they are handled differently on purpose:

| Record | Contains | Kept for | Can be deleted |
| --- | --- | --- | --- |
| **Review drafts** (`reviews.json`) | Question (with emails, phones, IBANs and card numbers already removed), answer, citations, reviewer names, rejection reasons | `RETENTION_DAYS` | Yes: automatically by retention, or on request through the erasure endpoint |
| **Audit log** (`audit.jsonl`) | Who did what and when, ids, counts and SHA-256 fingerprints. **No question or answer text** | As long as your accountability obligations require | No: it is append-only and hash-chained |

Because the audit log stores fingerprints instead of text, a draft can be erased without breaking the chain. An auditor can still prove which exact text was approved: hash the archived text with SHA-256 and compare it with `finalTextSha256` in the log.

> This is technical documentation, not legal advice.

## The audit log

Every entry is one JSON line:

```json
{"seq":12,"at":"2026-12-12T09:14:03.120Z","actor":"Priya","action":"draft.approved","target":"7f0c…","data":{"finalTextSha256":"9a1e…"},"prev":"c3b4…","alg":"hmac-sha256","hash":"e81d…"}
```

`hash` covers every other field, including `prev`, which is the previous entry's hash. Changing, inserting, deleting or reordering an entry breaks every hash after it. With `AUDIT_HMAC_KEY` set, the hash is an HMAC, so someone who can write to the file but doesn't have the key cannot rebuild a valid chain. The server re-verifies the whole log at every start. With `AUDIT_FAIL_CLOSED=true`, it refuses to start if the log has been altered.

### What is recorded

| Action | When | Data |
| --- | --- | --- |
| `system.started` | Each start | Residency, provider, region, model, embeddings, retention, PII redaction on/off, whether the log is signed, whether it was intact |
| `draft.created` | A question is answered | Answer mode, model, question fingerprint, cited and retrieved chunk ids |
| `draft.edited`, `draft.approved` | A reviewer approves, with or without edits | Fingerprint of the approved text |
| `draft.rejected` | A reviewer rejects | Fingerprint of the reason |
| `document.uploaded` | A file is uploaded in the UI | File name, size, SHA-256 of the file |
| `draft.purged`, `retention.run` | Retention deletes old drafts | Draft status and creation time; cutoff and count |
| `privacy.searched` | An admin searches for a data subject | Fingerprint of the search term, number of matches |
| `draft.erased` | An erasure request is carried out | Draft status, creation time, request reference |
| `audit.exported` | The log is exported | Range, entry count, head hash of the export |

### Export and verify

```bash
# export a date range (JSON Lines); both bounds are optional
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  "https://kb.example.de/api/audit/export?from=2026-12-01T00:00:00Z&to=2027-01-01T00:00:00Z&actor=auditor" \
  -o audit-2026-12.jsonl

# verify offline: needs the same AUDIT_HMAC_KEY if the log is signed
AUDIT_HMAC_KEY=… npm run audit:verify -- audit-2026-12.jsonl
# Entries:  412 (seq 1031–1442, 2026-12-01T07:02:11Z → 2026-12-31T16:40:09Z)
# Signed:   HMAC-SHA256
# Head:     5d0f…
# Chain intact.

# check that the log still matches a head hash you anchored earlier
npm run audit:verify -- audit-2026-12.jsonl --expect-head 5d0f…

# check the live log on the server
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://kb.example.de/api/audit/verify
```

A range export verifies on its own, because the chain is checked from its first entry's `prev`. To show that nothing was removed between two exports, check that the first `prev` of one equals the head of the one before it.

## Retention (GDPR Art. 5(1)(e))

Set `RETENTION_DAYS` to the period in your records of processing, for example 90. Every hour, and at start-up, the server permanently deletes drafts created before the cutoff, whatever their status, and records it in the audit log. `0` keeps drafts forever, which is the default so that existing installations don't lose data on upgrade.

Retention covers `reviews.json`. Also set matching periods for backups and for any reverse-proxy or cloud logs.

## Access and erasure requests (Art. 15 and 17)

Both endpoints need `Authorization: Bearer $ADMIN_TOKEN`. Without a token they work only when `NODE_ENV` is not `production`.

```bash
# Art. 15: every stored draft mentioning the person (question, answer, reviewer notes, reviewer name)
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://kb.example.de/api/privacy/drafts?q=Jonas%20Weber&actor=dpo"

# Art. 17: erase by search term…
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" \
  -d '{"actor":"dpo","reference":"DSR-2026-014","q":"Jonas Weber"}' \
  https://kb.example.de/api/privacy/erase
# …or by draft ids
  -d '{"actor":"dpo","reference":"DSR-2026-014","ids":["7f0c…","a1b2…"]}'
```

Use a ticket number as `reference`, not the person's name: the reference goes into the audit log, which is never erased. Search is a plain case-insensitive text match, so also try spelling variants and email addresses the redaction might have missed. Erasure removes drafts from the live store. Copies in backups expire with the backup retention.

## Personal data in the audit log

The log contains reviewer and admin names (the `actor` field), because accountability is its purpose. Erasure requests from reviewers about those entries can usually be declined under Art. 17(3)(b) or (e), but decide this with your DPO and say so in your internal privacy notice. Question fingerprints are SHA-256 hashes. A short, guessable question can be confirmed by hashing candidates, which is one more reason to sign the log with `AUDIT_HMAC_KEY` and keep exports access-controlled.

## Where data is processed

See [eu-deployment.md](eu-deployment.md). With `DATA_RESIDENCY=eu`, the server refuses configurations that send questions or passages outside the EU. In offline mode (`ANSWER_MODE=extractive`), nothing leaves the server at all.
