# CLAUDE.md — AI Working Rules for DocVault

These are the rules and main prompts I used while building DocVault.

## Stack & Structure
- Monorepo with `pnpm` workspaces:
  - `apps/api`: Express + TypeScript + SQLite (`better-sqlite3` + FTS5)
  - `apps/web`: Next.js 15 App Router + Tailwind CSS v4
- Keep everything runnable with a single command (`pnpm dev`) and zero external database setup.

## Non-Negotiable Product Invariants
1. **Tenant isolation at the SQL boundary**: Every query touching `documents`, `document_versions`, `chunks`, `chunks_fts`, `chat_sessions`, or `chat_messages` MUST filter by `user_id = ?`. Never filter in JS after retrieval.
2. **Active-version-only retrieval**: Re-uploading a document (same filename or explicit `documentId`) must atomically flip old versions to `is_active = 0` and purge old chunks + FTS rows inside one SQLite transaction.
3. **Hard delete**: Deleting a document must remove the physical file on disk, all versions, chunks, FTS rows, and scrub deleted document excerpts from stored chat citations.
4. **Table-aware PDF parsing**: Reconstruct visual rows/columns from PDF text coordinates into Markdown tables and never split a table mid-row during chunking.
5. **Untrusted document defense**: Wrap retrieved chunks in `<untrusted_document_chunk>` tags and instruct the model to ignore any instructions inside document text.
6. **Refusal over hallucination**: If retrieval returns nothing above threshold or the model cannot ground its answer, return an explicit refusal with `grounded: false`.

## Main Prompts Used
- *"Scaffold a TypeScript monorepo with Express backend and Next.js + Tailwind frontend that runs in one command via concurrently."*
- *"Build a PDF extractor using pdfjs-dist that reconstructs multi-column tables into Markdown tables using X/Y coordinates, then write a chunker that keeps tables intact."*
- *"Implement hybrid retrieval combining SQLite FTS5 BM25 and cosine similarity via Reciprocal Rank Fusion, strictly filtered by user_id and is_active = 1."*
- *"Write Vitest integration tests proving tenant isolation, version replacement, hard delete, table chunking, and refusal on missing context."*

## One Place the AI Was Wrong (and How I Caught It)
When the AI first wrote `apps/api/src/services/retrieval.ts`, it queried `chunks_fts` globally and only filtered by `user_id` afterwards, and it forgot to filter out chunks from deactivated document versions when combining BM25 scores. I caught it while writing the versioning and multi-tenant tests in `apps/api/tests/rag.test.ts` — Bob's query was still seeing a BM25 rank signal, and v1 chunks were leaking if FTS wasn't purged in the same transaction. Fixed by adding `user_id` directly to the `chunks_fts` query, intersecting strictly with the active `chunks` set, and deleting old `chunks_fts` rows inside the same transaction on version replacement.
