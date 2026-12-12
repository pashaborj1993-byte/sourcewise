# Quellenklar

**Document Q&A for German SMEs with verifiable citations and human approval.**
Employees ask questions about internal policies, terms and procedures. Quellenklar finds the relevant passages, drafts an answer with Claude where every statement is linked to an exact quote, and a person approves, edits or rejects the draft before anyone relies on it.

[![CI](https://github.com/pashaborj1993-byte/quellenklar/actions/workflows/ci.yml/badge.svg)](https://github.com/pashaborj1993-byte/quellenklar/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

**Live demo:** [pashaborj1993-byte.github.io/quellenklar](https://pashaborj1993-byte.github.io/quellenklar/) runs the full retrieval and review flow in your browser (offline answer mode, no API key, nothing leaves the page).

![Draft answer with highlighted source passage and approval controls](docs/screenshot-review.png)

## Why this exists

Generic chatbots are a hard sell in German companies: answers can't be traced, they invent facts, and nobody signs off. Quellenklar is built around the three questions a Geschäftsführer or Datenschutzbeauftragter will ask:

| Question | Answer in Quellenklar |
| --- | --- |
| *"Where does this answer come from?"* | Every sentence carries a citation to the exact passage, document, section and PDF page. The source panel highlights the quoted text. |
| *"What if the documents don't cover it?"* | The system declines instead of guessing (see below) and asks the reviewer to write an answer or reject. |
| *"Who is accountable?"* | Nothing is final until a named person approves it. Every draft keeps an audit trail: created, edited, approved or rejected, by whom, when. |
| *"What about personal data?"* | E-mail addresses, IBANs and phone numbers are removed from questions before they reach the model or the logs. Only the top passages are sent, never whole documents. Runs self-hosted with Docker. |

## Features

- **Hybrid retrieval built for German:** BM25 on stemmed words (umlaut folding, German/English stop words), BM25 on character n-grams so compounds like *Resturlaub* or *Reisekostenabrechnung* match their parts, and optional multilingual embeddings (Voyage AI). Results are combined with Reciprocal Rank Fusion.
- **Native Claude citations:** each retrieved passage is sent as a citable document, so Claude returns character-exact quotes that are mapped back to the source chunk. Refusals are handled with server-side model fallback.
- **Structure-aware chunking:** Markdown headings become the section path, chunks never cross a top-level section or a PDF page, and exact offsets are kept for highlighting.
- **Human-in-the-loop review queue** with edit-before-approve, mandatory rejection reasons, and an audit trail stored with each draft.
- **Two answer modes:** Claude (`claude-opus-5-5` by default) or an offline extractive mode that quotes the best-matching sentences. The offline mode needs no API key and powers the static demo.
- **Formats:** Markdown, plain text and PDF (with page numbers). Optional upload from the UI.
- **German and English UI**, Docker image, CI, retrieval evaluation set.

## Architecture

```mermaid
flowchart LR
    subgraph Ingest
        D[Markdown / TXT / PDF] --> L[Loaders]
        L --> C[Structure-aware chunker<br/>sections · offsets · pages]
        C --> E{{Optional embeddings<br/>Voyage AI}}
        C --> I[(Index<br/>JSON)]
        E --> I
    end

    subgraph Ask
        Q[Question] --> R[PII redaction]
        R --> H[Hybrid retriever<br/>BM25 words + char n-grams + vectors<br/>Reciprocal Rank Fusion]
        I --> H
        H --> A{Enough evidence?}
        A -- no --> X[Abstain:<br/>no answer, flag for reviewer]
        A -- yes --> G[Claude with native citations<br/>or offline extractive mode]
    end

    subgraph Review
        G --> P[Draft · pending]
        X --> P
        P --> U[Reviewer: edit / approve / reject]
        U --> T[(Audit trail)]
        U --> F[Approved answer]
    end
```

The core (`src/core`) is plain TypeScript with no Node or browser dependencies. The same code runs in the Hono API server and, for the demo, directly in the browser.

```
src/core/      retrieval, chunking, text normalisation, redaction, review queue (framework-free)
src/server/    Hono API, Claude integration, embeddings, file loaders
src/cli/       ingest and evaluation scripts
web/           React UI (Vite)
data/docs/     fictional sample corpus: travel expenses, leave, IT security, terms, data protection
eval/          labelled questions, including unanswerable ones
test/          Vitest suite (unit, API and retrieval regression tests)
```

## Quick start

Requires Node.js 20 or newer.

```bash
git clone https://github.com/pashaborj1993-byte/quellenklar.git
cd quellenklar
npm install
npm run dev          # API on :8787, UI on http://localhost:5173
```

Without credentials it runs in offline extractive mode. To draft answers with Claude, sign in once with `ant auth login` or set an API key:

```bash
cp .env.example .env   # then set ANTHROPIC_API_KEY (and optionally VOYAGE_API_KEY)
node --env-file=.env node_modules/.bin/tsx src/server/main.ts
```

Use your own documents by putting `.md`, `.txt` or `.pdf` files into `data/docs/` (or set `DOCS_DIR`). The index is rebuilt on start when documents change, or manually with `npm run ingest`.

### Docker

```bash
docker compose up --build    # http://localhost:8787
```

The compose file mounts `data/docs` read-only and keeps the index and review history in a volume.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | – | Enables Claude answers (or use `ant auth login`). |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Model used for drafting. |
| `CLAUDE_EFFORT` | model default | `low`, `medium` or `high`. Lower is faster and cheaper. |
| `VOYAGE_API_KEY` | – | Enables dense embeddings for semantic search. |
| `VOYAGE_MODEL` | `voyage-4` | Embedding model. |
| `REDACT_PII` | `true` | Strip e-mail, IBAN and phone numbers from questions. |
| `ALLOW_UPLOADS` | `false` | Allow adding documents from the UI. |
| `DOCS_DIR`, `INDEX_PATH`, `REVIEWS_PATH`, `PORT` | see `.env.example` | Paths and port. |

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Mode, model, document and chunk counts. |
| `GET` | `/api/documents` | Indexed documents. |
| `POST` | `/api/documents` | Upload a file (`multipart/form-data`, field `file`), if enabled. |
| `POST` | `/api/ask` | `{ "question": "…" }` → a pending draft with segments, citations and retrieval scores. |
| `GET` | `/api/drafts?status=pending` | Review queue. |
| `POST` | `/api/drafts/:id/approve` | `{ "reviewer": "…", "text"?: "edited answer" }` |
| `POST` | `/api/drafts/:id/reject` | `{ "reviewer": "…", "reason": "…" }` |

## Quality and evaluation

```bash
npm test         # 35 tests: text processing, chunking, retrieval, redaction, review rules, Claude mapping, HTTP API
npm run eval     # retrieval metrics on eval/questions.json
```

Current results on the sample corpus (lexical retrieval only, no embeddings):

| Metric | Value |
| --- | --- |
| hit@3 (28 answerable questions) | **100 %** |
| MRR | 0.86 |
| False abstentions | 0 % |
| Unanswerable questions declined at retrieval stage | 25 % (1 of 4) |

The last line is deliberate and worth explaining. The retrieval gate only blocks questions with no meaningful overlap with the corpus, because lexical overlap cannot tell *"Wie hoch ist mein Gehalt?"* apart from a real question about *Gehaltsabrechnung*. A strict gate would reject good questions; a permissive one lets the next layers decide. In Claude mode the model is instructed to answer only from the cited passages and to say when they don't cover the question; drafts without a single citation are flagged for the reviewer. With embeddings enabled, a semantic-similarity threshold adds a further gate. And no answer is used before a person approves it.

The tests include a retrieval regression guard (hit@3 ≥ 95 %, MRR ≥ 0.8, false abstentions ≤ 5 %), so changes to tokenisation or ranking can't silently make search worse.

![The system declines when no source supports an answer](docs/screenshot-abstain.png)

## Adapting it for a client

Typical engagements take this as a starting point:

- **Connect real sources:** SharePoint, Confluence, a DMS or a shared drive (loaders return `SourceDocument`s; everything else stays the same).
- **Swap storage:** the review queue takes any `ReviewStorage` adapter, e.g. PostgreSQL. The index can move to pgvector or another vector store behind the same `HybridRetriever` interface.
- **Send approved answers onwards:** e-mail, Teams, a ticket system or an n8n workflow.
- **Add sign-in** (Entra ID / SSO) and role-based reviewers.

## Auf Deutsch

Quellenklar beantwortet Fragen zu internen Richtlinien, AGB und Abläufen ausschließlich aus Ihren eigenen Dokumenten. Jede Aussage ist mit der genauen Textstelle belegt, und keine Antwort wird verwendet, bevor eine verantwortliche Person sie geprüft und freigegeben hat. Personenbezogene Daten in Fragen werden vor der Verarbeitung entfernt, das System läuft auf Wunsch vollständig selbst gehostet. Die Beispieldokumente der fiktiven *Muster Haustechnik GmbH* zeigen typische Unterlagen eines Handwerks- oder Dienstleistungsbetriebs.

## License

[MIT](LICENSE). The sample documents describe a fictional company and are for demonstration only; they are not legal or tax advice.
