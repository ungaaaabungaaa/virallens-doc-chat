# DocVault — Chat With Your Documents

![DocVault Overview](./docs/hero-illustration.png)

> **Demo Video:** [Watch the live walkthrough (`docs/demo.mp4`)](https://github.com/ungaaaabungaaa/virallens-doc-chat/blob/main/docs/demo.mp4) (covers signup, table-aware upload, clickable citations, refusal on missing evidence, atomic v1→v2 replacement, hard delete, and the one decision I'd defend hardest).

A private, citation-backed RAG app built from scratch in TypeScript (**Next.js + Tailwind CSS** frontend, **Express + SQLite** backend). Anyone can sign up, upload PDFs/Markdown/CSV/text files, replace older versions, hard-delete files, and chat with grounded page-level citations.

## Quick Start (One Command)

Requires Node.js 20+ and `pnpm`. No Docker or external database needed.

```bash
cp .env.example .env
pnpm install
pnpm dev
```

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:4000`

### Using Free LLM Providers
Out of the box (with no API key set), the app still runs end-to-end using local hybrid retrieval and an extractive fallback so you can test signup, uploads, versioning, and hard delete immediatly.

To enable full LLM answers, drop any OpenAI-compatible key into `.env`:
- **Google Gemini (Free tier)**:
  `OPENAI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`
  `LLM_MODEL=gemini-2.0-flash`
- **Groq (Free tier)**:
  `OPENAI_BASE_URL=https://api.groq.com/openai/v1`
  `LLM_MODEL=llama-3.3-70b-versatile`
- **OpenRouter (Free models)**:
  `OPENAI_BASE_URL=https://openrouter.ai/api/v1`
  `LLM_MODEL=meta-llama/llama-3.3-70b-instruct:free`
- **Ollama (100% local)**:
  `OPENAI_BASE_URL=http://localhost:11434/v1`
  `LLM_MODEL=llama3.2`

## Running Tests & Build

```bash
pnpm test
pnpm build
```

## How It Works

1. **Auth & Tenant Isolation**: Email/password signup with `scrypt` password hashing and HTTP-only session cookies. Every DB query, FTS5 search, and file upload directory is strictly scoped by `user_id`.
2. **Table-Aware PDF Ingestion**: `pdfjs-dist` extracts text items with X/Y coordinates, groups them into visual rows, detects multi-column tabular regions, and reconstructs them as Markdown tables. The chunker (`apps/api/src/services/chunker.ts`) keeps tables intact and repeats table headers if a huge table has to be split.
3. **Hybrid Retrieval (BM25 + Vector RRF)**: Combines SQLite FTS5 BM25 keyword search with dense vector cosine similarity using Reciprocal Rank Fusion (RRF). Tables and exact contract clauses often fail pure vector search, so hybrid search catches exact numbers/IDs while vectors catch semantic phrasing.
4. **Versioning**: Uploading a newer version (via the replace button or same filename) atomically increments `current_version`, marks older versions `is_active = 0`, and deletes old chunks + FTS rows in a single transaction so stale answers never leak.
5. **Prompt-Injection Defense & Refusal**: Retrieved chunks are wrapped in `<untrusted_document_chunk>` tags with explicit system instructions to treat document text as untrusted data. If no chunks pass the relevance threshold or the model can't ground the answer, it refuses instead of guessing.
6. **Hard Delete**: Deleting a document removes the physical file from disk, deletes all versions, chunks, and FTS entries, and scrubs excerpts from prior chat citations.

## Decisions & Trade-offs

- **SQLite + FTS5 + Float32 blobs instead of Postgres/Pinecone**: Chosen so reviewers can run the entire stack in one command with zero infra setup. For a single-user or small-team workspace (thousands of chunks per user), scanning Float32 blobs in-memory after SQL `user_id` filtering takes a few milliseconds. At 100k+ chunks per user, I'd swap the vector store to Postgres + `pgvector` (HNSW index).
- **Coordinate-based PDF table reconstruction instead of an external OCR/VLM service**: Keeps ingestion fast, free, and self-contained. Trade-off: scanned image-only PDFs without embedded text won't extract without adding OCR (like Tesseract or a vision model).
- **Strict JSON output for citations**: Forces the model to declare `grounded: boolean` and `usedIndices: number[]`, making refusal and clickable citation pills deterministic.

## What I Chose Not to Build (and Why)

- **Streaming SSE responses**: Structured JSON grounding (`grounded` + `usedIndices`) is cleaner to validate before rendering so we never stream a hallucinated sentence and then retract it.
- **OCR for scanned PDFs**: Out of scope for a 48h local-first v1; would add a background worker + OCR/VLM pipeline next.
- **OAuth / password reset emails**: Email/password with `scrypt` + HTTP-only cookies covers private multi-tenant auth without requiring SMTP/OAuth app credentials.

## Biggest Risks in This Product

1. **Scanned or complex multi-page PDFs**: Coordinate heuristics work well on digital PDFs, but rotated or scanned PDFs will silently extract empty text unless OCR is added.
2. **Subtle prompt injection in third-party docs**: Delimiters and system prompts reduce risk significantly, but no LLM is 100% immune to indirect prompt injection.
3. **Embedding dimension mismatch on provider switch**: If a user switches `EMBEDDING_MODEL` mid-way, old chunks have a different vector dimension until re-indexed.

## AI Setup

See [`CLAUDE.md`](./CLAUDE.md) for the rules, main prompts, and a concrete bug the AI introduced and how I caught it.
