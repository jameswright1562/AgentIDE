// Messages between the extension and the chat webview.
import type {
  ChatEntry,
  ChatMeta,
  ChatUsage,
  Decision,
} from "../../src/core/types";

import type {
  McpAsk,
  McpAuth,
  McpState,
  Reasoning,
} from "../../src/shared/types";

// Token use of the latest answer, for the usage ring in the chat header.
export type UsageInfo = ChatUsage;

export interface ViewState {
  entries: ChatEntry[];
  busy: boolean;
  model: string; // e.g. "Claude (your subscription) · haiku"
  learning: { enabled: boolean; language: string };
  sessions: ChatMeta[];
  chatId: string;
  context: string; // what the next question will be about, e.g. "main.swift · line 12"
  needsKey: boolean; // an API-key provider without a key
  queued: string[]; // messages waiting for the current turn to finish
  allowAll: boolean; // "Allow all actions" is on: nothing asks for approval
  reasoning: Reasoning; // the chat header's reasoning dropdown
  usage?: UsageInfo; // none until the first answer arrives
  activity?: string; // what the tutor is doing right now, e.g. "Reading the code"
  connections?: { connected: number; total: number }; // MCP servers, for the header's plug button
}

export type ToWebview =
  | { type: "state"; state: ViewState }
  | {
      type: "entries";
      entries: ChatEntry[];
      busy: boolean;
      chatId: string;
      sessions: ChatMeta[];
      activity?: string;
    }
  | { type: "context"; context: string }
  | { type: "draft"; text: string }
  | { type: "focus" }
  | { type: "copied"; id: string }
  | { type: "files"; query: string; files: string[] }; // the @file picker's matches

export type FromWebview =
  | { type: "ready" }
  | { type: "ask"; text: string } // queued by the tutor if it is already working
  | { type: "steer"; text: string } // interrupt the current turn and answer this now
  | { type: "unqueue"; index: number }
  | { type: "stop" }
  | { type: "answer"; id: string; decision: Decision }
  | { type: "answerQuestion"; id: string; text: string } // reply to an ask_user card
  | { type: "setReasoning"; level: Reasoning }
  | { type: "newChat" }
  | { type: "pickModel" }
  | { type: "switchChat"; id: string }
  | { type: "deleteChat"; id: string }
  | { type: "exportChat" }
  | { type: "copy"; text: string; id: string }
  | { type: "openRef"; ref: string }
  | { type: "openFile"; path: string; line?: number }
  | { type: "openLink"; href: string }
  | { type: "insert"; code: string }
  | { type: "setKey" }
  | { type: "openSettings" }
  | { type: "applyTheme" }
  | { type: "openConnections" }
  | { type: "files"; query: string } // @file: look up matching workspace files
  | { type: "diff"; id: string } // an edit card's Compare: open VS Code's diff view
  | {
      type: "rendered";
      messages: number;
      confirmButtons: number;
      codeBlocks: number;
      text: string;
    }; // lets the tests see what the page drew

// ---------- the Connections screen (MCP servers) ----------

export interface ConnectionTool {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
}

export interface ConnectionCard {
  id: string;
  name: string;
  preset?: string;
  type: "http" | "stdio";
  where: string; // the URL, or the command line
  auth: McpAuth;
  ask: McpAsk;
  enabled: boolean;
  state: McpState;
  error?: string;
  tools: ConnectionTool[];
}

export interface PresetCard {
  preset: string;
  brand: "figma" | "atlassian";
  title: string;
  subtitle: string;
  help: string;
  tokenHelp?: string;
  docs: string;
  examples: string[];
  id: string; // the server id it adds
  added: boolean;
}

export interface ConnectionsState {
  servers: ConnectionCard[];
  presets: PresetCard[];
  found: { name: string; type: "http" | "stdio"; where: string }[]; // in Claude Code / Codex / opencode settings
}

export type ToConnections = { type: "state"; state: ConnectionsState };

export type FromConnections =
  | { type: "ready" }
  | { type: "addPreset"; preset: string; via?: "token" }
  | { type: "addFound"; name: string }
  | { type: "addCustom"; name: string; target: string }
  | { type: "toggle"; id: string; enabled: boolean }
  | { type: "remove"; id: string }
  | { type: "signIn"; id: string }
  | { type: "signOut"; id: string }
  | { type: "token"; id: string }
  | { type: "reconnect"; id: string }
  | { type: "setAsk"; id: string; ask: McpAsk }
  | { type: "openDocs"; url: string }
  | { type: "ask"; text: string }; // try an example prompt in the chat
