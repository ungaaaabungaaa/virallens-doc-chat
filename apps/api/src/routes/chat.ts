import crypto from "crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth";
import { getDb } from "../db";
import { generateGroundedAnswer } from "../services/llm";
import { retrieveChunks } from "../services/retrieval";

export const chatRouter = Router();
chatRouter.use(requireAuth);

const sendMessageSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  documentIds: z.array(z.string()).optional(),
});

chatRouter.get("/sessions", (req, res) => {
  const db = getDb();
  const sessions = db
    .prepare(
      `SELECT id, title, created_at AS createdAt, updated_at AS updatedAt
       FROM chat_sessions
       WHERE user_id = ?
       ORDER BY updated_at DESC`
    )
    .all(req.user!.id);
  res.json({ sessions });
});

chatRouter.post("/sessions", (req, res) => {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title =
    typeof req.body?.title === "string" && req.body.title.trim()
      ? req.body.title.trim().slice(0, 80)
      : "New chat";

  db.prepare(
    `INSERT INTO chat_sessions (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
  ).run(id, req.user!.id, title, now, now);

  res.status(201).json({ session: { id, title, createdAt: now, updatedAt: now } });
});

chatRouter.get("/sessions/:id/messages", (req, res) => {
  const db = getDb();
  const session = db
    .prepare(`SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?`)
    .get(req.params.id, req.user!.id);
  if (!session) {
    res.status(404).json({ error: "Chat session not found" });
    return;
  }

  const rows = db
    .prepare(
      `SELECT id, role, content, citations_json, grounded, created_at AS createdAt
       FROM chat_messages
       WHERE session_id = ? AND user_id = ?
       ORDER BY created_at ASC`
    )
    .all(req.params.id, req.user!.id) as Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    citations_json: string;
    grounded: number;
    createdAt: string;
  }>;

  const messages = rows.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    citations: JSON.parse(r.citations_json || "[]"),
    grounded: r.grounded === 1,
    createdAt: r.createdAt,
  }));

  res.json({ messages });
});

chatRouter.post("/sessions/:id/messages", async (req, res) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Message is required" });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;
  const sessionId = req.params.id;

  const session = db
    .prepare(`SELECT id, title FROM chat_sessions WHERE id = ? AND user_id = ?`)
    .get(sessionId, userId) as { id: string; title: string } | undefined;

  if (!session) {
    res.status(404).json({ error: "Chat session not found" });
    return;
  }

  const priorRows = db
    .prepare(
      `SELECT role, content FROM chat_messages
       WHERE session_id = ? AND user_id = ?
       ORDER BY created_at ASC`
    )
    .all(sessionId, userId) as Array<{ role: "user" | "assistant"; content: string }>;

  const now = new Date().toISOString();
  const userMsgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO chat_messages (id, session_id, user_id, role, content, citations_json, grounded, created_at)
     VALUES (?, ?, ?, 'user', ?, '[]', 1, ?)`
  ).run(userMsgId, sessionId, userId, parsed.data.message, now);

  // Auto-title session on first user message
  if (session.title === "New chat") {
    db.prepare(`UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?`).run(
      parsed.data.message.slice(0, 60),
      now,
      sessionId
    );
  }

  const chunks = await retrieveChunks(userId, parsed.data.message, 6, parsed.data.documentIds);
  const result = await generateGroundedAnswer(parsed.data.message, chunks, priorRows);

  const assistantTime = new Date().toISOString();
  const assistantMsgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO chat_messages (id, session_id, user_id, role, content, citations_json, grounded, created_at)
     VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)`
  ).run(
    assistantMsgId,
    sessionId,
    userId,
    result.answer,
    JSON.stringify(result.citations),
    result.grounded ? 1 : 0,
    assistantTime
  );

  db.prepare(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`).run(assistantTime, sessionId);

  res.status(201).json({
    userMessage: {
      id: userMsgId,
      role: "user",
      content: parsed.data.message,
      citations: [],
      grounded: true,
      createdAt: now,
    },
    assistantMessage: {
      id: assistantMsgId,
      role: "assistant",
      content: result.answer,
      citations: result.citations,
      grounded: result.grounded,
      createdAt: assistantTime,
    },
  });
});

chatRouter.delete("/sessions/:id", (req, res) => {
  const db = getDb();
  const info = db
    .prepare(`DELETE FROM chat_sessions WHERE id = ? AND user_id = ?`)
    .run(req.params.id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ error: "Chat session not found" });
    return;
  }
  res.json({ deleted: true });
});
