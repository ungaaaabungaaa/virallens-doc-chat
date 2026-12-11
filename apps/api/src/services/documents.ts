import crypto from "crypto";
import fs from "fs";
import path from "path";
import { config } from "../config";
import { getDb } from "../db";
import { chunkPages } from "./chunker";
import { embedTexts, serializeEmbedding } from "./embeddings";
import { extractDocumentPages } from "./pdf";

export function normalizeDocKey(filename: string): string {
  return filename
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export interface IngestedDocument {
  documentId: string;
  versionId: string;
  title: string;
  versionNumber: number;
  pageCount: number;
  chunkCount: number;
  replacedPreviousVersion: boolean;
}

/**
 * Ingests a newly uploaded file. If `targetDocumentId` is provided, OR if the
 * user already has a document with the same normalized filename, it creates a
 * new version, marks the old version inactive, and removes old chunks + FTS
 * entries atomically so stale answers can never be returned.
 */
export async function ingestDocument(params: {
  userId: string;
  tempFilePath: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  targetDocumentId?: string;
}): Promise<IngestedDocument> {
  const db = getDb();
  const { userId, tempFilePath, originalFilename, mimeType, sizeBytes, targetDocumentId } = params;

  const fileBuffer = fs.readFileSync(tempFilePath);
  const sha256 = crypto.createHash("sha256").update(fileBuffer).digest("hex");

  // Extract & chunk before writing to DB so failed parses leave no partial state
  const pages = await extractDocumentPages(tempFilePath, mimeType, originalFilename);
  const chunks = chunkPages(pages);
  if (chunks.length === 0) {
    throw new Error("Could not extract any readable text from this file.");
  }

  const embeddings = await embedTexts(chunks.map((c) => c.content));

  // Move file into user-scoped storage folder
  const userUploadDir = path.join(config.uploadsDir, userId);
  fs.mkdirSync(userUploadDir, { recursive: true });
  const versionId = crypto.randomUUID();
  const safeExt = path.extname(originalFilename).replace(/[^a-zA-Z0-9.]/g, "") || ".bin";
  const finalStoragePath = path.join(userUploadDir, `${versionId}${safeExt}`);
  fs.renameSync(tempFilePath, finalStoragePath);

  const now = new Date().toISOString();
  const normalizedKey = normalizeDocKey(originalFilename);

  const tx = db.transaction(() => {
    let existingDoc: { id: string; current_version: number; title: string } | undefined;

    if (targetDocumentId) {
      existingDoc = db
        .prepare(`SELECT id, current_version, title FROM documents WHERE id = ? AND user_id = ?`)
        .get(targetDocumentId, userId) as
        | { id: string; current_version: number; title: string }
        | undefined;
      if (!existingDoc) {
        throw new Error("Target document not found");
      }
    } else {
      existingDoc = db
        .prepare(
          `SELECT id, current_version, title FROM documents WHERE user_id = ? AND normalized_key = ?`
        )
        .get(userId, normalizedKey) as
        | { id: string; current_version: number; title: string }
        | undefined;
    }

    let documentId: string;
    let versionNumber: number;
    let title: string;
    let replacedPreviousVersion = false;

    if (existingDoc) {
      documentId = existingDoc.id;
      versionNumber = existingDoc.current_version + 1;
      title = existingDoc.title;
      replacedPreviousVersion = true;

      // Deactivate previous versions and purge their chunks + FTS rows
      db.prepare(
        `UPDATE document_versions SET is_active = 0 WHERE document_id = ? AND user_id = ?`
      ).run(documentId, userId);
      db.prepare(`DELETE FROM chunks_fts WHERE document_id = ? AND user_id = ?`).run(
        documentId,
        userId
      );
      db.prepare(`DELETE FROM chunks WHERE document_id = ? AND user_id = ?`).run(
        documentId,
        userId
      );
      db.prepare(
        `UPDATE documents SET current_version = ?, updated_at = ? WHERE id = ? AND user_id = ?`
      ).run(versionNumber, now, documentId, userId);
    } else {
      documentId = crypto.randomUUID();
      versionNumber = 1;
      title = originalFilename;
      db.prepare(
        `INSERT INTO documents (id, user_id, title, normalized_key, current_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(documentId, userId, title, normalizedKey, versionNumber, now, now);
    }

    db.prepare(
      `INSERT INTO document_versions (
         id, document_id, user_id, version_number, original_filename, mime_type,
         size_bytes, storage_path, sha256, page_count, chunk_count, is_active, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      versionId,
      documentId,
      userId,
      versionNumber,
      originalFilename,
      mimeType,
      sizeBytes,
      finalStoragePath,
      sha256,
      pages.length,
      chunks.length,
      now
    );

    const insertChunk = db.prepare(
      `INSERT INTO chunks (
         id, document_id, version_id, user_id, chunk_index, page_number,
         section_title, has_table, content, embedding, embedding_dim, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertFts = db.prepare(
      `INSERT INTO chunks_fts (chunk_id, user_id, document_id, version_id, content)
       VALUES (?, ?, ?, ?, ?)`
    );

    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const vec = embeddings[i];
      const chunkId = crypto.randomUUID();
      insertChunk.run(
        chunkId,
        documentId,
        versionId,
        userId,
        c.chunkIndex,
        c.pageNumber,
        c.sectionTitle,
        c.hasTable ? 1 : 0,
        c.content,
        serializeEmbedding(vec),
        vec.length,
        now
      );
      insertFts.run(chunkId, userId, documentId, versionId, c.content);
    }

    return {
      documentId,
      versionId,
      title,
      versionNumber,
      pageCount: pages.length,
      chunkCount: chunks.length,
      replacedPreviousVersion,
    };
  });

  return tx();
}

/**
 * Hard-deletes a document, all its versions, physical files on disk, chunks,
 * FTS index rows, and scrubs any stored citation excerpts referencing it.
 */
export function hardDeleteDocument(userId: string, documentId: string): boolean {
  const db = getDb();
  const versions = db
    .prepare(`SELECT storage_path FROM document_versions WHERE document_id = ? AND user_id = ?`)
    .all(documentId, userId) as Array<{ storage_path: string }>;

  const doc = db
    .prepare(`SELECT id FROM documents WHERE id = ? AND user_id = ?`)
    .get(documentId, userId);
  if (!doc) return false;

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM chunks_fts WHERE document_id = ? AND user_id = ?`).run(
      documentId,
      userId
    );
    db.prepare(`DELETE FROM chunks WHERE document_id = ? AND user_id = ?`).run(
      documentId,
      userId
    );
    db.prepare(`DELETE FROM document_versions WHERE document_id = ? AND user_id = ?`).run(
      documentId,
      userId
    );
    db.prepare(`DELETE FROM documents WHERE id = ? AND user_id = ?`).run(documentId, userId);

    // Scrub deleted document excerpts from existing chat message citations
    const messages = db
      .prepare(`SELECT id, citations_json FROM chat_messages WHERE user_id = ?`)
      .all(userId) as Array<{ id: string; citations_json: string }>;
    const updateMsg = db.prepare(`UPDATE chat_messages SET citations_json = ? WHERE id = ?`);

    for (const msg of messages) {
      try {
        const cits = JSON.parse(msg.citations_json) as Array<{ documentId?: string }>;
        const filtered = cits.filter((c) => c.documentId !== documentId);
        if (filtered.length !== cits.length) {
          updateMsg.run(JSON.stringify(filtered), msg.id);
        }
      } catch {
        // ignore
      }
    }
  });

  tx();

  // Delete physical files from disk
  for (const v of versions) {
    try {
      if (v.storage_path && fs.existsSync(v.storage_path)) {
        fs.unlinkSync(v.storage_path);
      }
    } catch {
      // best effort cleanup
    }
  }

  return true;
}
