"use client";

import {
  FileText,
  LogOut,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type ChatMessage,
  type ChatSession,
  type Citation,
  type DocumentItem,
  type User,
} from "@/lib/api";

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "signup">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | undefined>(undefined);

  const loadWorkspace = useCallback(async () => {
    const [docRes, sessRes] = await Promise.all([api.listDocuments(), api.listSessions()]);
    setDocuments(docRes.documents);
    setSessions(sessRes.sessions);
    if (sessRes.sessions.length > 0) {
      const firstId = sessRes.sessions[0].id;
      setActiveSessionId(firstId);
      const msgRes = await api.listMessages(firstId);
      setMessages(msgRes.messages);
    } else {
      const created = await api.createSession("New chat");
      setSessions([created.session]);
      setActiveSessionId(created.session.id);
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    api
      .me()
      .then((res) => {
        setUser(res.user);
        return loadWorkspace();
      })
      .catch(() => setUser(null))
      .finally(() => setAuthLoading(false));
  }, [loadWorkspace]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res =
        authMode === "signup"
          ? await api.signup({ name, email, password })
          : await api.login({ email, password });
      setUser(res.user);
      await loadWorkspace();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setDocuments([]);
    setSessions([]);
    setMessages([]);
    setSelectedCitation(null);
  };

  const triggerUpload = (targetDocId?: string) => {
    replaceTargetRef.current = targetDocId;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setStatusBanner(null);
    try {
      await api.uploadDocument(file, replaceTargetRef.current);
      const docRes = await api.listDocuments();
      setDocuments(docRes.documents);
      setStatusBanner(
        replaceTargetRef.current
          ? `Uploaded new version of "${file.name}". Previous version deactivated.`
          : `Indexed "${file.name}" and ready to query.`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      replaceTargetRef.current = undefined;
      e.target.value = "";
    }
  };

  const handleDeleteDoc = async (doc: DocumentItem) => {
    if (!confirm(`Permanently delete "${doc.title}" and all its indexed chunks?`)) return;
    await api.deleteDocument(doc.id);
    setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
    if (selectedCitation?.documentId === doc.id) setSelectedCitation(null);
    setStatusBanner(`Hard-deleted "${doc.title}" from storage and search index.`);
  };

  const handleNewChat = async () => {
    const created = await api.createSession("New chat");
    setSessions((prev) => [created.session, ...prev]);
    setActiveSessionId(created.session.id);
    setMessages([]);
    setSelectedCitation(null);
  };

  const handleSelectSession = async (id: string) => {
    setActiveSessionId(id);
    setSelectedCitation(null);
    const msgRes = await api.listMessages(id);
    setMessages(msgRes.messages);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || !activeSessionId || sending) return;
    const text = input.trim();
    setInput("");
    setSending(true);
    try {
      const res = await api.sendMessage(activeSessionId, text);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      const sessRes = await api.listSessions();
      setSessions(sessRes.sessions);
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-neutral-500">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-neutral-50 p-4">
        <div className="w-full max-w-md bg-white border border-neutral-200 rounded-2xl p-8 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <ShieldCheck className="w-6 h-6 text-neutral-900" />
            <h1 className="text-xl font-semibold tracking-tight">DocVault</h1>
          </div>
          <p className="text-sm text-neutral-500 mb-6">
            Private, citation-backed RAG for your PDFs, contracts, and manuals.
          </p>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {authMode === "signup" && (
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@company.com"
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
              />
            </div>

            {authError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {authError}
              </p>
            )}

            <button
              type="submit"
              className="w-full rounded-lg bg-neutral-900 text-white py-2.5 text-sm font-medium hover:bg-neutral-800 transition cursor-pointer"
            >
              {authMode === "signup" ? "Create private account" : "Sign in"}
            </button>
          </form>

          <div className="mt-5 text-center text-xs text-neutral-500">
            {authMode === "signup" ? "Already have an account?" : "Need an account?"}{" "}
            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === "signup" ? "login" : "signup");
                setAuthError(null);
              }}
              className="font-medium text-neutral-900 underline cursor-pointer"
            >
              {authMode === "signup" ? "Sign in" : "Sign up"}
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="h-screen flex bg-neutral-50 overflow-hidden">
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.txt,.md,.csv"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Left Sidebar: Documents & Chats */}
      <aside className="w-80 bg-white border-r border-neutral-200 flex flex-col">
        <div className="p-4 border-b border-neutral-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-neutral-900" />
            <span className="font-semibold text-sm">DocVault</span>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="text-neutral-500 hover:text-neutral-900 p-1 rounded cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        {/* Documents Section */}
        <div className="p-4 border-b border-neutral-200 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Your Documents ({documents.length})
            </h2>
            <button
              onClick={() => triggerUpload(undefined)}
              disabled={uploading}
              className="inline-flex items-center gap-1 text-xs font-medium bg-neutral-900 text-white px-2.5 py-1.5 rounded-md hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? "Indexing..." : "Upload"}
            </button>
          </div>

          {documents.length === 0 ? (
            <p className="text-xs text-neutral-400 leading-relaxed">
              Upload a PDF, Markdown, CSV, or text file. Re-uploading a file with the same name
              automatically replaces the older version.
            </p>
          ) : (
            <ul className="space-y-2">
              {documents.map((doc) => (
                <li
                  key={doc.id}
                  className="border border-neutral-200 rounded-lg p-2.5 bg-neutral-50/60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                        <p className="text-xs font-medium text-neutral-900 truncate" title={doc.title}>
                          {doc.title}
                        </p>
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-1">
                        v{doc.currentVersion} · {doc.pageCount}p · {doc.chunkCount} chunks
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => triggerUpload(doc.id)}
                        title="Upload newer version"
                        className="p-1 text-neutral-500 hover:text-neutral-900 rounded cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteDoc(doc)}
                        title="Hard delete document"
                        className="p-1 text-neutral-500 hover:text-red-600 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Chat History */}
        <div className="p-4 h-56 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Chats
            </h2>
            <button
              onClick={handleNewChat}
              className="inline-flex items-center gap-1 text-xs text-neutral-700 hover:text-neutral-900 cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              New
            </button>
          </div>
          <ul className="space-y-1">
            {sessions.map((s) => (
              <li key={s.id}>
                <button
                  onClick={() => handleSelectSession(s.id)}
                  className={`w-full text-left text-xs px-2.5 py-2 rounded-md truncate cursor-pointer ${
                    s.id === activeSessionId
                      ? "bg-neutral-900 text-white font-medium"
                      : "text-neutral-700 hover:bg-neutral-100"
                  }`}
                >
                  {s.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      {/* Main Chat Area */}
      <section className="flex-1 flex flex-col min-w-0">
        {statusBanner && (
          <div className="bg-neutral-900 text-white text-xs px-4 py-2 flex items-center justify-between">
            <span>{statusBanner}</span>
            <button onClick={() => setStatusBanner(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {messages.length === 0 ? (
            <div className="max-w-xl mx-auto mt-16 text-center space-y-3">
              <h2 className="text-lg font-semibold text-neutral-900">
                Ask anything about your uploaded documents
              </h2>
              <p className="text-sm text-neutral-500">
                Every answer is strictly grounded in your latest active document versions with
                clickable page-level citations. If the answer isn&apos;t in your files, DocVault
                will refuse rather than guess.
              </p>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`max-w-3xl mx-auto flex ${
                  m.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`rounded-2xl px-4 py-3 text-sm leading-relaxed max-w-[85%] ${
                    m.role === "user"
                      ? "bg-neutral-900 text-white"
                      : "bg-white border border-neutral-200 text-neutral-900 shadow-xs"
                  }`}
                >
                  {m.role === "assistant" && (
                    <div className="flex items-center gap-1.5 mb-2 text-[11px] font-medium">
                      {m.grounded ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                          <ShieldCheck className="w-3 h-3" /> Grounded in your docs
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                          <ShieldAlert className="w-3 h-3" /> Insufficient evidence
                        </span>
                      )}
                    </div>
                  )}

                  <div className="whitespace-pre-wrap">{m.content}</div>

                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-neutral-100 flex flex-wrap gap-1.5">
                      {m.citations.map((c) => (
                        <button
                          key={`${m.id}-${c.chunkId}`}
                          onClick={() => setSelectedCitation(c)}
                          className="text-[11px] font-medium bg-neutral-100 hover:bg-neutral-200 text-neutral-800 px-2 py-1 rounded-md transition cursor-pointer"
                        >
                          [{c.index}] {c.documentTitle} · v{c.versionNumber} · p.{c.pageNumber}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="p-4 bg-white border-t border-neutral-200"
        >
          <div className="max-w-3xl mx-auto flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                documents.length === 0
                  ? "Upload a document first, then ask a question..."
                  : "Ask a question about your documents..."
              }
              className="flex-1 rounded-xl border border-neutral-300 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-neutral-900 text-white px-4 py-2.5 text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {sending ? "Thinking..." : "Ask"}
            </button>
          </div>
        </form>
      </section>

      {/* Right Citation Inspector */}
      {selectedCitation && (
        <aside className="w-96 bg-white border-l border-neutral-200 p-5 flex flex-col overflow-y-auto">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Source Citation [{selectedCitation.index}]
            </h3>
            <button
              onClick={() => setSelectedCitation(null)}
              className="text-neutral-400 hover:text-neutral-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <p className="text-sm font-semibold text-neutral-900">
                {selectedCitation.documentTitle}
              </p>
              <p className="text-xs text-neutral-500 mt-0.5">
                Version {selectedCitation.versionNumber} · Page {selectedCitation.pageNumber}
                {selectedCitation.sectionTitle ? ` · ${selectedCitation.sectionTitle}` : ""}
              </p>
            </div>

            <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3.5 text-xs text-neutral-800 whitespace-pre-wrap font-mono leading-relaxed">
              {selectedCitation.excerpt}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
