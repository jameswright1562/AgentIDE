// What the parts of one tutor turn share: the editor, the chat it writes into, and the stream to the
// model. createTurn (index.ts) builds it; the other files in this folder take it as their first argument.
import type { ChatMessage, ToolCall, ToolDef } from "../../shared/types";
import type { ChatTransport } from "../agent";
import type { Host } from "../host";
import type { ChatEntry } from "../types";

export interface StreamResult {
  toolCalls: ToolCall[];
  error?: string;
  finish?: string | null;
}

export type ToolRequest = (call: ToolCall, requestId: string) => void;

export interface CallResult {
  result: string;
  ok: boolean;
}

export interface TurnContext {
  host: Host;
  transport: ChatTransport;
  stopped(): boolean; // the user pressed Stop (or steered): check it again after every await
  r(p: string): string; // a path as the user and the model see it
  push(e: ChatEntry): void;
  patch(id: string, fn: (e: ChatEntry) => ChatEntry): void;
  drop(id: string): void;
  // One model request; `tools` replaces the default tool list (the researcher's read-only set).
  stream(
    messages: ChatMessage[],
    withTools: boolean,
    onDelta: (t: string) => void,
    onToolRequest?: ToolRequest,
    tools?: ToolDef[],
  ): Promise<StreamResult>;
  toolDefs(): ToolDef[];
  // Run one of the model's tool calls: an OK card first where needed, then a row in the chat.
  runCall(call: ToolCall): Promise<CallResult>;
}
