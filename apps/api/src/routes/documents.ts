import fs from "fs";
import os from "os";
import path from "path";
import { Router } from "express";
import multer from "multer";
import { requireAuth } from "../auth";
import { config } from "../config";
import { getDb } from "../db";
import { hardDeleteDocument, ingestDocument } from "../services/documents";

export const documentsRouter = Router();

const upload = multer({
  dest: path.join(os.tmpdir(), "vl-doc-uploads"),
  limits: { fileSize: config.maxUploadBytes },
});

documentsRouter.use(requireAuth);

documentsRouter.get("/", (req, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const docs = db
    .prepare(
      `SELECT
         d.id,
         d.title,
         d.current_version AS currentVersion,
         d.created_at AS createdAt,
         d.updated_at AS updatedAt,
         dv.id AS activeVersionId,
         dv.original_filename AS originalFilename,
         dv.size_bytes AS sizeBytes,
         dv.page_count AS pageCount,
         dv.chunk_count AS chunkCount
       FROM documents d
       JOIN document_versions dv
         ON dv.document_id = d.id AND dv.is_active = 1
       WHERE d.user_id = ?
       ORDER BY d.updated_at DESC`
    )
    .all(userId);

  res.json({ documents: docs });
});

documentsRouter.get("/:id/versions", (req, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const docId = req.params.id;

  const versions = db
    .prepare(
      `SELECT
         id,
         version_number AS versionNumber,
         original_filename AS originalFilename,
         size_bytes AS sizeBytes,
         page_count AS pageCount,
         chunk_count AS chunkCount,
         is_active AS isActive,
         created_at AS createdAt
       FROM document_versions
       WHERE document_id = ? AND user_id = ?
       ORDER BY version_number DESC`
    )
    .all(docId, userId);

  res.json({ versions });
});

documentsRouter.post("/upload", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }

  const targetDocumentId =
    typeof req.body?.documentId === "string" && req.body.documentId.trim()
      ? req.body.documentId.trim()
      : undefined;

  try {
    const result = await ingestDocument({
      userId: req.user!.id,
      tempFilePath: file.path,
      originalFilename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      targetDocumentId,
    });
    res.status(201).json({ document: result });
  } catch (err) {
    // Clean up temp file on error
    try {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    } catch {
      // ignore
    }
    const message = err instanceof Error ? err.message : "Failed to process document";
    res.status(400).json({ error: message });
  }
});

documentsRouter.delete("/:id", (req, res) => {
  const deleted = hardDeleteDocument(req.user!.id, req.params.id);
  if (!deleted) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  res.json({ deleted: true });
});
