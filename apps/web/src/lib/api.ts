const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
  activeVersionId: string;
  originalFilename: string;
  sizeBytes: number;
  pageCount: number;
  chunkCount: number;
}

export interface Citation {
  index: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number;
  sectionTitle: string | null;
  excerpt: string;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  grounded: boolean;
  createdAt: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  me: () => request<{ user: User }>("/api/auth/me"),
  signup: (body: { name: string; email: string; password: string }) =>
    request<{ user: User }>("/api/auth/signup", { method: "POST", body: JSON.stringify(body) }),
  login: (body: { email: string; password: string }) =>
    request<{ user: User }>("/api/auth/login", { method: "POST", body: JSON.stringify(body) }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  listDocuments: () => request<{ documents: DocumentItem[] }>("/api/documents"),
  uploadDocument: (file: File, targetDocumentId?: string) => {
    const form = new FormData();
    form.append("file", file);
    if (targetDocumentId) form.append("documentId", targetDocumentId);
    return request<{ document: unknown }>("/api/documents/upload", {
      method: "POST",
      body: form,
    });
  },
  deleteDocument: (id: string) =>
    request<{ deleted: boolean }>(`/api/documents/${id}`, { method: "DELETE" }),

  listSessions: () => request<{ sessions: ChatSession[] }>("/api/chat/sessions"),
  createSession: (title?: string) =>
    request<{ session: ChatSession }>("/api/chat/sessions", {
      method: "POST",
      body: JSON.stringify({ title }),
    }),
  listMessages: (sessionId: string) =>
    request<{ messages: ChatMessage[] }>(`/api/chat/sessions/${sessionId}/messages`),
  sendMessage: (sessionId: string, message: string, documentIds?: string[]) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
      `/api/chat/sessions/${sessionId}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ message, documentIds }),
      }
    ),
};
