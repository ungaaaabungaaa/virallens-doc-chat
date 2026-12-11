import { getDb } from "../db";
import { cosineSimilarity, deserializeEmbedding, embedTexts } from "./embeddings";

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number;
  sectionTitle: string | null;
  hasTable: boolean;
  content: string;
  score: number;
  vectorScore: number;
  ftsRank: number | null;
}

const RRF_K = 60;
const FTS_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
  "has", "have", "in", "is", "it", "of", "on", "or", "that", "the",
  "this", "to", "was", "were", "what", "when", "where", "which", "who", "with",
]);

function sanitizeFtsQuery(query: string): string {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !FTS_STOP_WORDS.has(t))
    .slice(0, 14);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t}"`).join(" OR ");
}

/**
 * Hybrid retrieval (SQLite FTS5 BM25 + dense vector cosine similarity via RRF).
 * Enforces strict tenant isolation (user_id = ?) AND active-version filtering
 * (dv.is_active = 1) directly in SQL so stale versions or other users' chunks
 * can never enter the candidate set.
 */
export async function retrieveChunks(
  userId: string,
  query: string,
  topK = 6,
  documentIds?: string[]
): Promise<RetrievedChunk[]> {
  const db = getDb();
  const [queryVec] = await embedTexts([query]);

  // 1. Fetch ONLY active chunks belonging to this user
  let sql = `
    SELECT
      c.id AS chunk_id,
      c.document_id,
      d.title AS document_title,
      dv.version_number,
      c.page_number,
      c.section_title,
      c.has_table,
      c.content,
      c.embedding,
      c.embedding_dim
    FROM chunks c
    JOIN document_versions dv ON dv.id = c.version_id
    JOIN documents d ON d.id = c.document_id
    WHERE c.user_id = ?
      AND d.user_id = ?
      AND dv.is_active = 1
  `;
  const params: unknown[] = [userId, userId];

  if (documentIds && documentIds.length > 0) {
    const placeholders = documentIds.map(() => "?").join(", ");
    sql += ` AND c.document_id IN (${placeholders})`;
    params.push(...documentIds);
  }

  const rows = db.prepare(sql).all(...params) as Array<{
    chunk_id: string;
    document_id: string;
    document_title: string;
    version_number: number;
    page_number: number;
    section_title: string | null;
    has_table: number;
    content: string;
    embedding: Buffer;
    embedding_dim: number;
  }>;

  if (rows.length === 0) return [];

  // 2. Vector scoring
  const vectorRanked = rows
    .map((r) => {
      const vec = deserializeEmbedding(r.embedding);
      const vectorScore = vec.length === queryVec.length ? cosineSimilarity(queryVec, vec) : 0;
      return { row: r, vectorScore };
    })
    .sort((a, b) => b.vectorScore - a.vectorScore);

  const vectorRankMap = new Map<string, { rank: number; score: number }>();
  vectorRanked.forEach((item, idx) => {
    vectorRankMap.set(item.row.chunk_id, { rank: idx + 1, score: item.vectorScore });
  });

  // 3. BM25 full-text search (strictly scoped to user_id and active chunk_ids)
  const activeChunkIds = new Set(rows.map((r) => r.chunk_id));
  const ftsQuery = sanitizeFtsQuery(query);
  const ftsRankMap = new Map<string, number>();

  if (ftsQuery) {
    try {
      const ftsRows = db
        .prepare(
          `SELECT chunk_id, bm25(chunks_fts) AS rank
           FROM chunks_fts
           WHERE chunks_fts MATCH ? AND user_id = ?
           ORDER BY rank
           LIMIT 30`
        )
        .all(ftsQuery, userId) as Array<{ chunk_id: string; rank: number }>;

      let pos = 1;
      for (const fr of ftsRows) {
        if (activeChunkIds.has(fr.chunk_id)) {
          ftsRankMap.set(fr.chunk_id, pos++);
        }
      }
    } catch {
      // Ignore malformed FTS queries and rely on vector search
    }
  }

  // 4. Reciprocal Rank Fusion
  const fused: RetrievedChunk[] = rows.map((r) => {
    const vInfo = vectorRankMap.get(r.chunk_id);
    const fRank = ftsRankMap.get(r.chunk_id) ?? null;

    let rrf = 0;
    if (vInfo && vInfo.score > 0.05) {
      rrf += 1 / (RRF_K + vInfo.rank);
    }
    if (fRank !== null) {
      rrf += 1.25 / (RRF_K + fRank);
    }

    return {
      chunkId: r.chunk_id,
      documentId: r.document_id,
      documentTitle: r.document_title,
      versionNumber: r.version_number,
      pageNumber: r.page_number,
      sectionTitle: r.section_title,
      hasTable: r.has_table === 1,
      content: r.content,
      score: rrf,
      vectorScore: vInfo?.score ?? 0,
      ftsRank: fRank,
    };
  });

  return fused
    .filter((c) => c.score > 0 && (c.vectorScore >= 0.12 || c.ftsRank !== null))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
