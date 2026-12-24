# Sourcewise

**An internal knowledge assistant that answers from your company documents, with exact sources and human sign-off.**

Staff ask questions about policies, HR rules, IT procedures or customer terms. Sourcewise finds the relevant passages and drafts an answer in which every statement links to the exact quote it came from. A named reviewer then approves, edits or rejects the draft. When the documents don't support an answer, it declines rather than guessing.

[![CI](https://github.com/pashaborj1993-byte/sourcewise/actions/workflows/ci.yml/badge.svg)](https://github.com/pashaborj1993-byte/sourcewise/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Tests](https://img.shields.io/badge/tests-50%20passing-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

**▶ Live demo:** [pashaborj1993-byte.github.io/sourcewise](https://pashaborj1993-byte.github.io/sourcewise/). The full search-and-review flow runs in your browser: no sign-up, no API key, and your questions never leave the page.

![Draft answer with the cited passage highlighted and approval controls](docs/screenshot-review.png)

## The problem it solves

Employees lose hours looking for answers that are already written down somewhere: how much mileage is reimbursed, whether leave carries over, what to do after clicking a phishing link. A generic chatbot doesn't fix this, for three reasons:

| Concern | How Sourcewise handles it |
| --- | --- |
| *"Where does this answer come from?"* | Every sentence carries a citation to the exact passage, with document, section and PDF page. The source panel highlights the quoted text. |
| *"What if the documents don't cover it?"* | It declines instead of guessing. The reviewer can then write an answer or reject the question. |
| *"Who is accountable?"* | Nothing counts as final until a named person approves it. Each draft keeps an audit trail: created, edited, approved or rejected, by whom and when. |
| *"What about personal data?"* | Email addresses, phone numbers, IBANs and card numbers are removed from questions before they reach the model or the logs. Only the top few passages are sent, never whole documents. Runs self-hosted with Docker. |

Typical deployments include HR and policy helpdesks, IT service desks, customer-support knowledge bases, onboarding assistants, and contract or terms look-ups.

## Features

- **Hybrid retrieval.** It combines BM25 over stemmed words with BM25 over character n-grams, so partial words, typos and compound words still match. Embeddings are optional (Voyage AI). The rankings are merged with Reciprocal Rank Fusion.
- **Editable glossary.** A small JSON list of synonyms connects the words people use with the words in your documents, for example "2FA" ↔ "multi-factor authentication" or "vacation" ↔ "annual leave". It needs no embeddings or re-training.
- **Native Claude citations.** Each retrieved passage is sent as a citable document, and Claude returns character-exact quotes that are mapped back to their source. If Claude refuses a request, a fallback model handles it on the server. Drafts with no citation are flagged for the reviewer.
- **Offline mode.** With no API key, it answers by quoting the best-matching sentences. This mode powers the live demo and is a safe default.
- **Review queue** with edit-before-approve, mandatory rejection reasons and a per-draft audit trail.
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
        U --> T[(Audit trail)]
        U --> F[Approved answer]
    end
```

The core (`src/core`) is plain TypeScript with no Node or browser dependencies. The same code runs in the API server and, for the demo, directly in the browser.

```
src/core/      retrieval, chunking, text processing, redaction, review queue (framework-free)
src/server/    Hono API, Claude integration, embeddings, file loaders
src/cli/       ingest and evaluation scripts
web/           React UI (Vite)
data/docs/     sample documents of a fictional logistics company
data/glossary.json   synonym groups
eval/          37 labelled questions, including ones the documents can't answer
test/          Vitest suite: unit, API and retrieval-quality tests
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

The compose file mounts `data/docs` read-only and keeps the index and review history in a volume.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | none | Enables Claude-drafted answers. `ant auth login` also works. |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Model used for drafting. |
| `CLAUDE_EFFORT` | model default | `low`, `medium` or `high`. Lower is faster and cheaper. |
| `VOYAGE_API_KEY` | none | Enables embeddings for semantic search. |
| `VOYAGE_MODEL` | `voyage-4` | Embedding model (multilingual). |
| `REDACT_PII` | `true` | Removes email addresses, phone numbers, IBANs and card numbers from questions. |
| `ALLOW_UPLOADS` | on locally, off in production | Lets users upload documents from the UI. |
| `USERS` | none | Logins as `name:password:role`, comma-separated. `employee` asks and sees own questions; `reviewer` also approves, rejects and uploads. Without it there are no logins, so use that on your own computer only. |
| `ASK_LIMIT_PER_MINUTE` | `30` | Questions per person per minute. |
| `ALLOWED_ORIGINS` | none | Other web addresses the UI is served from. Requests from any other website are refused. |
| `GLOSSARY_PATH` | `data/glossary.json` | Synonym groups. |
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

## Measured quality

```bash
npm test               # 50 tests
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

## License

[MIT](LICENSE). The sample documents describe a fictional company. They are for demonstration only and are not legal, tax or HR advice.
