import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initDb } from "../src/db";
import { chunkPages } from "../src/services/chunker";
import { hardDeleteDocument, ingestDocument } from "../src/services/documents";
import { generateGroundedAnswer } from "../src/services/llm";
import { retrieveChunks } from "../src/services/retrieval";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vl-rag-test-"));

function writeTempFile(name: string, content: string): string {
  const p = path.join(tmpRoot, `${Date.now()}-${Math.random().toString(36).slice(2)}-${name}`);
  fs.writeFileSync(p, content, "utf8");
  return p;
}

describe("DocVault RAG core guarantees", () => {
  const userA = "user-alice";
  const userB = "user-bob";

  beforeAll(() => {
    const db = initDb(path.join(tmpRoot, "test.db"));
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)`
    ).run(userA, "alice@test.com", "Alice", "salt:hash", now);
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)`
    ).run(userB, "bob@test.com", "Bob", "salt:hash", now);
  });

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("enforces strict per-user tenant isolation", async () => {
    const file = writeTempFile(
      "secret-policy.txt",
      "Refund Policy: Enterprise customers receive a 45-day full refund window."
    );
    await ingestDocument({
      userId: userA,
      tempFilePath: file,
      originalFilename: "secret-policy.txt",
      mimeType: "text/plain",
      sizeBytes: 72,
    });

    const aliceHits = await retrieveChunks(userA, "What is the refund window?");
    const bobHits = await retrieveChunks(userB, "What is the refund window?");

    expect(aliceHits.length).toBeGreaterThan(0);
    expect(aliceHits[0].content).toContain("45-day");
    expect(bobHits.length).toBe(0);
  });

  it("replaces older document versions so stale answers are never returned", async () => {
    const v1File = writeTempFile(
      "sla.md",
      "# Service Level Agreement\n\nOur guaranteed uptime is 99.5% per quarter."
    );
    const first = await ingestDocument({
      userId: userA,
      tempFilePath: v1File,
      originalFilename: "sla.md",
      mimeType: "text/markdown",
      sizeBytes: 68,
    });
    expect(first.versionNumber).toBe(1);

    const v2File = writeTempFile(
      "sla.md",
      "# Service Level Agreement\n\nOur guaranteed uptime is 99.99% per quarter."
    );
    const second = await ingestDocument({
      userId: userA,
      tempFilePath: v2File,
      originalFilename: "sla.md",
      mimeType: "text/markdown",
      sizeBytes: 69,
    });
    expect(second.versionNumber).toBe(2);
    expect(second.replacedPreviousVersion).toBe(true);

    const hits = await retrieveChunks(userA, "What is the guaranteed uptime?");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.versionNumber === 2)).toBe(true);
    expect(hits[0].content).toContain("99.99%");
    expect(hits.some((h) => h.content.includes("99.5%"))).toBe(false);
  });

  it("hard-deletes files, chunks, and FTS rows", async () => {
    const file = writeTempFile(
      "ephemeral.txt",
      "Project Nebula launch codename is Orion-77."
    );
    const ingested = await ingestDocument({
      userId: userA,
      tempFilePath: file,
      originalFilename: "ephemeral.txt",
      mimeType: "text/plain",
      sizeBytes: 44,
    });

    const before = await retrieveChunks(userA, "Orion-77 codename");
    expect(before.length).toBeGreaterThan(0);

    const deleted = hardDeleteDocument(userA, ingested.documentId);
    expect(deleted).toBe(true);

    const after = await retrieveChunks(userA, "Orion-77 codename");
    expect(after.length).toBe(0);
  });

  it("preserves Markdown tables intact during chunking", () => {
    const tableText = [
      "## Pricing Tiers",
      "| Plan | Price | Seats |",
      "| --- | --- | --- |",
      "| Starter | $29 | 5 |",
      "| Pro | $99 | 25 |",
    ].join("\n");

    const chunks = chunkPages([{ pageNumber: 1, text: tableText, hasTable: true }]);
    expect(chunks.length).toBe(1);
    expect(chunks[0].hasTable).toBe(true);
    expect(chunks[0].content).toContain("| Pro | $99 | 25 |");
  });

  it("refuses to answer when no relevant chunks exist", async () => {
    const res = await generateGroundedAnswer("What is the CEO's favorite color?", [], []);
    expect(res.grounded).toBe(false);
    expect(res.citations).toEqual([]);
  });
});
