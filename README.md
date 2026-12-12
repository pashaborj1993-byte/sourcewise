# Sourcewise

**An internal knowledge assistant that answers from your company documents, with exact sources, human sign-off and a tamper-evident audit trail. It can run entirely in the EU.**

Staff ask questions about policies, HR rules, IT procedures or customer terms. Sourcewise finds the relevant passages and drafts an answer in which every statement links to the exact quote it came from. A named reviewer then approves, edits or rejects the draft. When the documents don't support an answer, it declines rather than guessing.

[![CI](https://github.com/pashaborj1993-byte/sourcewise/actions/workflows/ci.yml/badge.svg)](https://github.com/pashaborj1993-byte/sourcewise/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Tests](https://img.shields.io/badge/tests-58%20passing-brightgreen)
![EU hosting](https://img.shields.io/badge/hosting-EU--only%20option-003399)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

**▶ Live demo:** [pashaborj1993-byte.github.io/sourcewise](https://pashaborj1993-byte.github.io/sourcewise/). The full search-and-review flow runs in your browser: no sign-up, no API key, and your questions never leave the page.

![Draft answer with the cited passage highlighted and approval controls](docs/screenshot-review.png)

## The problem it solves

Employees lose hours looking for answers that are already written down somewhere: how much mileage is reimbursed, whether leave carries over, what to do after clicking a phishing link. A generic chatbot doesn't fix this, for three reasons:

| Concern | How Sourcewise handles it |
| --- | --- |
| *"Where does this answer come from?"* | Every sentence carries a citation to the exact passage, with document, section and PDF page. The source panel highlights the quoted text. |
| *"What if the documents don't cover it?"* | It declines instead of guessing. The reviewer can then write an answer or reject the question. |
| *"Who is accountable?"* | Nothing counts as final until a named person approves it. Every step goes into a hash-chained audit log that shows any later change, and that auditors can export and verify offline. |
| *"What about personal data?"* | Email addresses, phone numbers, IBANs and card numbers are removed from questions before they reach the model or the logs. Only the top few passages are sent, never whole documents. Old drafts are deleted automatically, and access and erasure requests take one API call. |
| *"Does our data leave the EU?"* | Not if you don't want it to. Self-host on an EU server and run Claude on Amazon Bedrock in Frankfurt or Vertex AI in the EU. With `DATA_RESIDENCY=eu`, the server refuses to start with any setting that would send data elsewhere. |

Typical deployments include HR and policy helpdesks, IT service desks, customer-support knowledge bases, onboarding assistants, and contract or terms look-ups.

## Features

- **Hybrid retrieval.** It combines BM25 over stemmed words with BM25 over character n-grams, so partial words, typos and compound words still match. Embeddings are optional (Voyage AI). The rankings are merged with Reciprocal Rank Fusion.
- **Editable glossary.** A small JSON list of synonyms connects the words people use with the words in your documents, for example "2FA" ↔ "multi-factor authentication" or "vacation" ↔ "annual leave". It needs no embeddings or re-training.
- **Native Claude citations.** Each retrieved passage is sent as a citable document, and Claude returns character-exact quotes that are mapped back to their source. If Claude refuses a request, a fallback model handles it on the server. Drafts with no citation are flagged for the reviewer.
- **Offline mode.** With no API key, it answers by quoting the best-matching sentences. This mode powers the live demo and is a safe default.
- **Review queue** with edit-before-approve, mandatory rejection reasons and a per-draft history.
- **Tamper-evident audit log.** An append-only, SHA-256 hash chain (HMAC-signed with a key) records every draft, approval, rejection, upload, deletion and export. It stores fingerprints, not text, so drafts can be erased without breaking it. Export a date range as JSON Lines and check it with `npm run audit:verify`. See [docs/compliance.md](docs/compliance.md).
- **GDPR controls.** Automatic retention (`RETENTION_DAYS`), search for a data subject's drafts (Art. 15) and erasure with a request reference (Art. 17), all behind an admin token.
- **EU hosting.** Claude through Amazon Bedrock (`eu-central-1`, EU inference profile) or Google Vertex AI (`eu` multi-region), a residency guard, and a Docker + Caddy setup for Hetzner, OVHcloud or IONOS. See [docs/eu-deployment.md](docs/eu-deployment.md).
- **Structure-aware chunking.** Headings become the section path. A chunk never spans two top-level sections or two PDF pages, and exact character offsets are kept for highlighting.
- **Documents:** Markdown, plain text and PDF (with page numbers). Upload from the UI or drop files in a folder.
- **Languages.** English by default. German is also supported: language detection, umlaut folding, a German stemmer and compound-word matching. The UI has an EN/DE toggle.

## Architecture

```mermaid
flowchart LR
    subgraph Ingest
        D[Markdown / TXT / PDF] --> L[Loaders]
        L --> C[Structure-aware chunker<br/>sections · offsets · pages]
        C --> E{{Optional embeddings}}
        C --> I[(Index)]
        E --> I
        G[Glossary] --> I
    end

    subgraph Ask
        Q[Question] --> R[PII redaction]
        R --> H[Hybrid retriever<br/>BM25 words + n-grams + vectors<br/>Reciprocal Rank Fusion]
        I --> H
        H --> A{Enough evidence?}
        A -- no --> X[Decline: flag for reviewer]
        A -- yes --> M[Claude with native citations<br/>or offline quoting]
    end

    subgraph Review
        M --> P[Draft · pending]
        X --> P
        P --> U[Reviewer: edit / approve / reject]
        U --> T[(Hash-chained audit log)]
        U --> F[Approved answer]
        T --> V[Export + offline verify]
    end
```

The core (`src/core`) is plain TypeScript with no Node or browser dependencies. The same code runs in the API server and, for the demo, directly in the browser.

```
src/core/      retrieval, chunking, text processing, redaction, review queue (framework-free)
src/server/    Hono API, Claude integration (Claude API, Bedrock, Vertex), audit log, embeddings, file loaders
src/cli/       ingest, evaluation and audit-verification scripts
web/           React UI (Vite)
data/docs/     sample documents of a fictional logistics company
data/glossary.json   synonym groups
eval/          37 labelled questions, including ones the documents can't answer
test/          Vitest suite: unit, API, retrieval-quality, audit and privacy tests
docs/          EU deployment guide, audit and GDPR documentation
deploy/        EU production overlay: Caddy (HTTPS) and residency settings
```

## Quick start

Requires Node.js 20 or newer.

```bash
git clone https://github.com/pashaborj1993-byte/sourcewise.git
cd sourcewise
npm install
npm run dev
```

Open http://localhost:5173. Without credentials, the app runs in offline mode. Try the example questions, approve a draft, or upload your own document in the **Documents** tab.

To have Claude write the drafts, sign in once with `ant auth login`, or add an API key:

```bash
cp .env.example .env    # set ANTHROPIC_API_KEY, optionally VOYAGE_API_KEY
npm run dev
```

**Use your own documents:** put `.md`, `.txt` or `.pdf` files into `data/docs/` (or point `DOCS_DIR` elsewhere) and restart. The index rebuilds automatically when files or the glossary change.

### Production

```bash
npm run build && NODE_ENV=production npm start     # serves UI + API on :8787
# or
docker compose up --build                          # http://localhost:8787
```

The compose file mounts `data/docs` read-only and keeps the index, review history and audit log in a volume.

**EU deployment:** [docs/eu-deployment.md](docs/eu-deployment.md) walks through a Hetzner, OVHcloud or IONOS server, Claude on Bedrock Frankfurt or Vertex EU, HTTPS, backups and audit anchoring:

```bash
docker compose -f docker-compose.yml -f deploy/docker-compose.eu.yml up -d --build
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `CLAUDE_PROVIDER` | `anthropic` | `anthropic` (Claude API), `bedrock` or `vertex`. Use one of the last two for EU-only processing. |
| `ANTHROPIC_API_KEY` | none | Enables Claude-drafted answers on the Claude API. `ant auth login` also works. |
| `AWS_REGION` | `eu-central-1` | Bedrock region. Credentials come from the usual AWS chain. |
| `ANTHROPIC_VERTEX_PROJECT_ID`, `CLOUD_ML_REGION` | none, `eu` | Vertex project and region. Credentials come from Google ADC. |
| `CLAUDE_MODEL` | `claude-opus-5-5` (Bedrock: `eu.anthropic.claude-opus-5-5`) | Model used for drafting. |
| `CLAUDE_FALLBACK_MODEL` | none | Bedrock/Vertex only: model to retry refusals on. |
| `CLAUDE_EFFORT` | model default | `low`, `medium` or `high`. Lower is faster and cheaper. |
| `VOYAGE_API_KEY` | none | Enables embeddings for semantic search. |
| `VOYAGE_MODEL` | `voyage-4` | Embedding model (multilingual). |
| `REDACT_PII` | `true` | Removes email addresses, phone numbers, IBANs and card numbers from questions. |
| `ALLOW_UPLOADS` | on locally, off in production | Lets users upload documents from the UI. |
| `GLOSSARY_PATH` | `data/glossary.json` | Synonym groups. |
| `DATA_RESIDENCY` | none | `eu` refuses to start with any setting that sends data outside the EU. |
| `RETENTION_DAYS` | `0` (keep) | Deletes drafts older than this, hourly. |
| `AUDIT_PATH` | `data/audit.jsonl` | Audit log file. |
| `AUDIT_HMAC_KEY` | none | Signs the audit chain. Strongly recommended in production. |
| `AUDIT_FAIL_CLOSED` | `false` | Refuse to start if the audit log fails verification. |
| `ADMIN_TOKEN` | none | Bearer token for audit and privacy endpoints. Without it they are off in production. |
| `DOCS_DIR`, `INDEX_PATH`, `REVIEWS_PATH`, `PORT` | see `.env.example` | Paths and port. |

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Mode, model, document and chunk counts. |
| `GET` | `/api/documents` | Indexed documents. |
| `POST` | `/api/documents` | Uploads a file (`multipart/form-data`, field `file`) when uploads are enabled. |
| `POST` | `/api/ask` | Takes `{ "question": "…" }` and returns a pending draft with segments, citations and retrieval scores. |
| `GET` | `/api/drafts?status=pending` | Lists the review queue. |
| `POST` | `/api/drafts/:id/approve` | Takes `{ "reviewer": "…", "text"?: "edited answer" }`. |
| `POST` | `/api/drafts/:id/reject` | Takes `{ "reviewer": "…", "reason": "…" }`. |
| `GET` | `/api/audit/export?from=&to=` | Admin. Audit entries as JSON Lines, with the chain head in `X-Audit-Head`. |
| `GET` | `/api/audit/verify` | Admin. Re-checks the whole chain. |
| `GET` | `/api/privacy/drafts?q=…` | Admin. Drafts mentioning a data subject (Art. 15). |
| `POST` | `/api/privacy/erase` | Admin. Takes `{ "actor", "reference", "ids" \| "q" }` and deletes the drafts (Art. 17). |

## Measured quality

```bash
npm test               # 58 tests
npm run eval           # retrieval and answer metrics on eval/questions.json
npm run eval -- --no-glossary
```

Results on the sample corpus (33 answerable and 4 unanswerable questions, no embeddings):

| Metric | With glossary | Without glossary |
| --- | --- | --- |
| Correct passage in top 3 (hit@3) | **100 %** | 93.9 % |
| Mean reciprocal rank | 0.95 | 0.92 |
| Offline mode declines unanswerable questions | **4 of 4** | – |
| Offline mode declines answerable questions | 1 of 33 | – |

The checks run in layers, and each layer is tuned to avoid blocking good questions. First, the retrieval gate blocks only questions that share no meaningful words with the documents. Next, the answer step checks whether any sentence actually answers the question; in Claude mode, the model is told to answer only from the cited passages, and any draft without a citation is flagged. Last, a person approves every answer before it is used. The test suite includes a quality guard, so a change to tokenisation or ranking can't quietly make search worse.

| Declining instead of guessing | Approved answer with audit trail |
| --- | --- |
| ![Declined question](docs/screenshot-abstain.png) | ![Approved answer](docs/screenshot-approved.png) |

## Adapting it for a team

The main extension points:

- **Sources:** SharePoint, Confluence, Google Drive, Notion or a ticket system. Loaders return `SourceDocument`s, and nothing else needs to change.
- **Storage:** the review queue accepts any `ReviewStorage` adapter, such as PostgreSQL. The index can move to pgvector or another vector store behind the same retriever interface.
- **Delivery:** send approved answers to Slack, Teams, email, a helpdesk or an n8n / Make workflow.
- **Access:** add SSO (Entra ID, Google), reviewer roles, and per-department document sets.
- **Audit sink:** the audit log writes through a small `AuditSink` interface, so it can also go to a database or a write-once bucket.

## License

[MIT](LICENSE). The sample documents describe a fictional company. They are for demonstration only and are not legal, tax or HR advice.
