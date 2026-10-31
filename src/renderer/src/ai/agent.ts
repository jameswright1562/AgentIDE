// The tutor chat loop. The loop itself is in src/core/agent.ts (shared with the VS Code
// extension); this connects it to the app's store, editor and main process.
import type { ChatStreamEvent } from "@shared/types";
import {
  createTutor,
  type ChatStore,
  type ChatTransport,
} from "../../../core/agent";
import { get, set } from "../store";
import { appHost } from "../host";
import { deleteChat as deleteSavedChat, startNewChat } from "./chats";

const handlers = new Map<string, (e: ChatStreamEvent) => void>();
window.api.onChatEvent((id, e) => handlers.get(id)?.(e));

const transport: ChatTransport = {
  start(id, req, onEvent) {
    handlers.set(id, (e) => {
      if (e.type === "done" || e.type === "error") handlers.delete(id);
      onEvent(e);
    });
    window.api.chat(id, req);
  },
  abort: (id) => void window.api.abort(id),
  toolResult: (requestId, callId, text, ok) =>
    window.api.toolResult(requestId, callId, text, ok),
};

const chat: ChatStore = {
  id: () => get().chatId,
  entries: () => get().chat,
  setEntries: (entries) => set({ chat: entries }),
  history: () => get().history,
  setHistory: (history) => set({ history }),
  busy: () => get().chatBusy,
  setBusy: (chatBusy) => set({ chatBusy }),
};

const tutor = createTutor({
  host: appHost,
  chat,
  transport,
  needModel: () => set({ overlay: "settings", settingsTab: "models" }),
  showChat: () => set({ chatVisible: true }),
});

export const askTutor = tutor.ask;
export const stopChat = tutor.stop;

// Called by the confirm card's buttons.
export const answerConfirm = tutor.answerConfirm;

// Called by the ask_user question card.
export const answerQuestion = tutor.answerQuestion;

export function focusChat(draft?: string): void {
  set({
    chatVisible: true,
    ...(draft !== undefined ? { chatDraft: draft } : {}),
  });
  setTimeout(() => {
    const el = document.getElementById(
      "chat-input",
    ) as HTMLTextAreaElement | null;
    el?.focus();
    if (el) el.selectionStart = el.selectionEnd = el.value.length;
  }, 30);
}

export function newChat(): void {
  stopChat();
  startNewChat();
  set({ chatBusy: false });
}

// Deleting the open chat stops its reply first, so the rest doesn't land in the fresh chat.
export function deleteChat(id: string): Promise<void> {
  if (id === get().chatId) {
    stopChat();
    set({ chatBusy: false });
  }
  return deleteSavedChat(id);
}
