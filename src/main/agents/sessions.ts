// Which chats can pick up the provider's own session where the last turn ended, and which are forgotten.
import { createHash } from "crypto";
import type { ChatMessage, ChatRequest, Provider } from "../../shared/types";

// Claude and Codex keep each conversation themselves. When a chat carries on from where its last
// turn ended, we resume that session and send only the new message, instead of pasting the whole
// transcript in again; that keeps earlier turns cacheable. Anything else (a new chat, another
// provider or model, a stopped or failed turn, trimmed history) starts afresh with the transcript.
export interface Resumable {
  kind: Provider["kind"];
  model?: string;
  cwd: string;
  id: string; // the Claude session id or Codex thread id
  count: number; // messages (without the system prompt) the session has seen up to its last turn's question
  hash: string; // of those messages, to notice edits
}
const resumable = new Map<string, Resumable>(); // chat id -> its provider session
const RESUMABLE_MAX = 50;

export const hashOf = (messages: ChatMessage[]): string =>
  createHash("sha1")
    .update(
      JSON.stringify(
        messages.map((m) => [
          m.role,
          m.content,
          m.tool_call_id,
          m.tool_calls?.map((c) => [c.id, c.function.name, c.function.arguments]),
        ]),
      ),
    )
    .digest("hex");

// The session to resume for this request, if it continues the last turn exactly.
export function resumeFor(
  req: ChatRequest,
  p: Provider,
  model: string | undefined,
  cwd: string,
  turns: ChatMessage[],
): Resumable | undefined {
  const r = req.sessionId ? resumable.get(req.sessionId) : undefined;
  if (
    !r ||
    r.kind !== p.kind ||
    r.model !== model ||
    r.cwd !== cwd ||
    turns.length <= r.count ||
    turns[turns.length - 1].role !== "user" ||
    hashOf(turns.slice(0, r.count)) !== r.hash
  )
    return undefined;
  return r;
}

export function rememberSession(req: ChatRequest, r: Resumable): void {
  if (!req.sessionId) return;
  resumable.delete(req.sessionId);
  resumable.set(req.sessionId, r);
  if (resumable.size > RESUMABLE_MAX)
    resumable.delete(resumable.keys().next().value!);
}

export const forgetSession = (chatId: string): boolean =>
  resumable.delete(chatId);

// The provider session a chat would resume next (tests and logs).
export const sessionOf = (chatId: string): string | undefined =>
  resumable.get(chatId)?.id;
