import crypto from "crypto";
import { Router } from "express";
import { z } from "zod";
import {
  clearSessionCookie,
  createSession,
  hashPassword,
  requireAuth,
  setSessionCookie,
  verifyPassword,
} from "../auth";
import { getDb } from "../db";

export const authRouter = Router();

const signupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(160),
  password: z.string().min(6).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

authRouter.post("/signup", (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid signup details", details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
  if (existing) {
    res.status(409).json({ error: "An account with this email already exists" });
    return;
  }

  const userId = crypto.randomUUID();
  const passwordHash = hashPassword(parsed.data.password);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(userId, email, parsed.data.name, passwordHash, now);

  const session = createSession(userId);
  setSessionCookie(res, session.token);

  res.status(201).json({
    user: { id: userId, email, name: parsed.data.name },
    token: session.token,
  });
});

authRouter.post("/login", (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid email or password" });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const user = db
    .prepare(`SELECT id, email, name, password_hash FROM users WHERE email = ?`)
    .get(email) as
    | { id: string; email: string; name: string; password_hash: string }
    | undefined;

  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const session = createSession(user.id);
  setSessionCookie(res, session.token);

  res.json({
    user: { id: user.id, email: user.email, name: user.name },
    token: session.token,
  });
});

authRouter.post("/logout", requireAuth, (req, res) => {
  const db = getDb();
  if (req.sessionToken) {
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(req.sessionToken);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});
