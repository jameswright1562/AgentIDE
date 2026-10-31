// The tutor chat loop: stream a reply, run any tool calls, feed results back, repeat.
// It runs against a Host (the editor) and a ChatStore (where the conversation is kept), so the
// Electron app and the VS Code extension behave the same. This file is the public side (the
// message queue and steering); each message runs as a turn, in turn/.
import type {
  ChatMessage,
  ChatRequest,
  ChatStreamEvent,
} from "../shared/types";
import type { Host } from "./host";
import { createTurn, type Turn } from "./turn";
import type { ChatEntry, Decision } from "./types";

// Where the conversation lives: the app's zustand store, or the extension's chat view.
export interface ChatStore {
  id?(): string; // the open chat, sent to providers that route or cache per conversation
  entries(): ChatEntry[];
  setEntries(entries: ChatEntry[]): void;
  history(): ChatMessage[];
  setHistory(history: ChatMessage[]): void;
  busy(): boolean;
  setBusy(busy: boolean): void;
}

// How a request reaches the model. Events arrive through `onEvent` until 'done' or 'error'.
export interface ChatTransport {
  start(
    requestId: string,
    req: ChatRequest,
    onEvent: (e: ChatStreamEvent) => void,
  ): void;
  abort(requestId: string): void;
  toolResult(
    requestId: string,
    callId: string,
    text: string,
    ok: boolean,
  ): void;
}

export interface TutorDeps {
  host: Host;
  chat: ChatStore;
  transport: ChatTransport;
  needModel(): void; // no model chosen yet: send the user to settings
  showChat?(): void;
  onQueueChange?(): void; // the list of waiting messages changed
}

export interface Tutor {
  // Send a message. If the tutor is already working, it waits in the queue and runs next.
  // `attach`: context only the model sees (e.g. a file the user @-mentioned), not the chat bubble.
  ask(text: string, attach?: string): Promise<void>;
  // Interrupt the current turn and answer this message right away. Anything queued still follows.
  steer(text: string, attach?: string): Promise<void>;
  queued(): readonly string[];
  unqueue(index: number): void;
  // Stop the current turn and clear the queue.
  stop(): void;
  answerConfirm(id: string, d: Decision): void;
  // Reply to an ask_user question card (an option's text or free text).
  answerQuestion(id: string, text: string): void;
}

export function createTutor(deps: TutorDeps): Tutor {
  const allowedThisSession = new Set<string>();
  const queue: { text: string; attach?: string }[] = [];
  let active: Turn | undefined;

  // Run one message as its own turn. Each turn owns its state. A stopped turn may still receive
  // transport events, but it must never write into a new chat or clear a newer turn's busy flag.
  async function run(text: string, attach?: string): Promise<void> {
    const turn: Turn = createTurn(
      {
        ...deps,
        chat: {
          id: () => deps.chat.id?.() ?? "",
          entries: () => (active === turn ? deps.chat.entries() : []),
          history: () => deps.chat.history(),
          busy: () => deps.chat.busy(),
          setEntries: (entries) => {
            if (active === turn) deps.chat.setEntries(entries);
          },
          setHistory: (history) => {
            if (active === turn) deps.chat.setHistory(history);
          },
          setBusy: (busy) => {
            if (active === turn) deps.chat.setBusy(busy);
          },
        },
      },
      allowedThisSession,
    );
    active = turn;
    try {
      await turn.ask(text, attach);
    } finally {
      if (active === turn) active = undefined;
    }
  }

  // When a turn ends, start the next queued message (if nothing else has started meanwhile).
  async function drain(): Promise<void> {
    while (!deps.chat.busy() && queue.length) {
      if (!deps.host.settings().chat.model) {
        queue.length = 0;
        deps.onQueueChange?.();
        return deps.needModel();
      }
      const next = queue.shift()!;
      deps.onQueueChange?.();
      await run(next.text, next.attach);
    }
  }

  const tutor: Tutor = {
    async ask(text, attach) {
      if (!text.trim()) return;
      // Already working: line the message up to run when the current turn finishes.
      if (deps.chat.busy()) {
        queue.push({ text, attach });
        deps.onQueueChange?.();
        return;
      }
      await run(text, attach);
      await drain();
    },
    async steer(text, attach) {
      if (!text.trim()) return;
      if (!deps.chat.busy()) return tutor.ask(text, attach);
      // Redirect now: end the current turn (its progress is kept) and answer this message next.
      active?.stop();
      active = undefined;
      await run(text, attach);
      await drain();
    },
    queued: () => queue.map((q) => q.text),
    unqueue(index) {
      if (index < 0 || index >= queue.length) return;
      queue.splice(index, 1);
      deps.onQueueChange?.();
    },
    stop() {
      active?.stop();
      active = undefined;
      if (queue.length) {
        queue.length = 0;
        deps.onQueueChange?.();
      }
    },
    answerConfirm(id, decision) {
      active?.answerConfirm(id, decision);
    },
    answerQuestion(id, text) {
      active?.answerQuestion(id, text);
    },
  };
  return tutor;
}
