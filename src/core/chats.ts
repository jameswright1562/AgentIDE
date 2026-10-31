import type { ChatEntry, ChatMeta, ChatSession, ChatUsage } from "./types";

// Saved tutor chats: the pure parts (titles, settling half-finished state, ordering). Each front
// end keeps the sessions where it likes (the app's data folder, the extension's workspaceState).
import type { ChatMessage } from "../shared/types";

export const MAX_CHATS = 50;

export const chatTitle = (entries: ChatEntry[]): string => {
  const first = entries.find((e) => e.role === "user");
  const t =
    first && "content" in first
      ? first.content.replace(/\s+/g, " ").trim()
      : "New chat";
  return t.length > 60 ? t.slice(0, 57) + "…" : t;
};

// Saved chats never contain half-finished state.
export function settle(entries: ChatEntry[]): ChatEntry[] {
  return entries.map((e) => {
    if (e.role === "assistant" && e.streaming)
      return { ...e, streaming: false };
    if (e.role === "confirm" && e.status === "pending")
      return { ...e, status: "denied" as const };
    if (e.role === "question" && e.status === "pending")
      return { ...e, status: "answered" as const, answer: "" };
    return e;
  });
}

// Providers require a result for every tool call, including a call interrupted by Stop or reload.
// An interrupted action may already have started, so never claim it failed or did not run.
export function settleHistory(history: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < history.length; i++) {
    const message = history[i];
    out.push(message);
    if (message.role !== "assistant" || !message.tool_calls?.length) continue;
    const answered = new Set<string>();
    while (history[i + 1]?.role === "tool") {
      const result = history[++i];
      out.push(result);
      if (result.tool_call_id) answered.add(result.tool_call_id);
    }
    for (const call of message.tool_calls) {
      if (!answered.has(call.id))
        out.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.function.name,
          content:
            "This action was interrupted before its result was recorded. Its outcome is unknown; do not assume success.",
        });
    }
  }
  return out;
}

export const chatMeta = (sessions: ChatSession[]): ChatMeta[] =>
  sessions.map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));

// Export only what the user saw, not hidden model messages or provider settings.
export function chatMarkdown(entries: ChatEntry[]): string {
  const sections = entries.map((e) => {
    if (e.role === "user")
      return `## You\n\n${e.content}${e.context ? `\n\nContext: ${e.context}` : ""}`;
    if (e.role === "assistant") return `## Tutor\n\n${e.content}`;
    if (e.role === "tool")
      return `**${e.ok ? "Action" : "Action failed"}:** ${e.label}`;
    if (e.role === "confirm")
      return `**${e.title}** — ${e.status === "pending" ? "Awaiting approval" : e.status}`;
    if (e.role === "question")
      return `**Question:** ${e.question}${e.answer ? `\n\n**Your answer:** ${e.answer}` : e.status === "pending" ? " — Awaiting answer" : ""}`;
    return `**${e.role === "error" ? "Error" : "Notice"}:** ${e.content}`;
  });
  return `# ${chatTitle(entries)}\n\n${sections.join("\n\n---\n\n")}\n`;
}

// The current chat folded into the saved list (newest first). Nothing to save for an empty chat.
export function withSnapshot(
  sessions: ChatSession[],
  current: {
    id: string;
    entries: ChatEntry[];
    history: ChatMessage[];
    busy: boolean;
    usage?: ChatUsage;
  },
): ChatSession[] {
  const { id, entries, history, busy, usage } = current;
  if (!entries.length) return sessions;
  const existing = sessions.find((c) => c.id === id);
  const settled = settle(entries);
  const savedHistory = settleHistory(history);
  // only just opened, not changed: keep its place in the list
  const unchanged =
    existing &&
    !busy &&
    JSON.stringify(existing.entries) === JSON.stringify(settled) &&
    JSON.stringify(existing.history) === JSON.stringify(savedHistory);
  const session: ChatSession = {
    id,
    title: chatTitle(entries),
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: unchanged ? existing.updatedAt : Date.now(),
    entries: settled,
    history: savedHistory,
    ...((usage ?? existing?.usage) ? { usage: usage ?? existing?.usage } : {}),
  };
  return [session, ...sessions.filter((c) => c.id !== id)]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CHATS);
}
