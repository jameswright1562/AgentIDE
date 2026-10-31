// Types the agent modules share: the subscription kinds, and what one provider turn is given and returns.
import type { ChatRequest, ChatStreamEvent, Provider } from "../../shared/types";
import type { Resumable } from "./sessions";

export type SubKind = "claude-subscription" | "chatgpt-subscription";

// What streamAgent hands runClaude / runCodex for one turn.
export interface TurnInput {
  promptText: string; // the new message, or the whole transcript when not resuming
  system: string; // the system prompt (plus the tool note when the IDE tools are on)
  ctrl: AbortController;
  bridge: { url: string }; // the MCP bridge the provider reaches the tutor's IDE tools through
  cwd: string;
  model: string | undefined;
  effort: string | undefined; // the chat header's reasoning dropdown
  resume: Resumable | undefined; // the provider session this turn carries on from
  send: (e: ChatStreamEvent) => void;
  withTools: boolean;
  req: ChatRequest;
  p: Provider;
}

// What it hands back: the error text (null when it went fine) and the provider's session id.
export interface TurnResult {
  error: string | null;
  sessionId: string | null;
}
