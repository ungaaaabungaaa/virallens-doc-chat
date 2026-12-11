import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

const rawDataDir = process.env.DATA_DIR || path.resolve(__dirname, "../../../data");

export const config = {
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
  dataDir: path.resolve(rawDataDir),
  uploadsDir: path.resolve(rawDataDir, "uploads"),
  dbPath: path.resolve(rawDataDir, "docchat.db"),
  openaiApiKey: (process.env.OPENAI_API_KEY || "").trim(),
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
  llmModel: process.env.LLM_MODEL || "gpt-4o-mini",
  embeddingModel: process.env.EMBEDDING_MODEL || "text-embedding-3-small",
  sessionCookieName: "vl_session",
  sessionTtlDays: 14,
  maxUploadBytes: 25 * 1024 * 1024, // 25 MB
};
