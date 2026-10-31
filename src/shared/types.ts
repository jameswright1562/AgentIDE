// Types shared between the Electron main process and the renderer.

// 'llamacpp-fim' is a local llama.cpp server running a fill-in-the-middle model: inline suggestions only, not chat
export type ProviderKind =
  | "openai"
  | "claude-subscription"
  | "chatgpt-subscription"
  | "llamacpp-fim";

export interface Provider {
  id: string;
  name: string;
  baseUrl: string; // e.g. https://api.openai.com/v1
  apiKey: string; // stored encrypted on disk, decrypted in memory
  headers?: Record<string, string>;
  // 'claude-subscription' / 'chatgpt-subscription' chat through your plan with the Claude Agent SDK / Codex SDK
  kind?: ProviderKind;
  cliArgs?: string[]; // extra options: Claude Code flags (--effort high) or Codex config (key=value)
  sessionHeader?: string; // a header carrying one stable id per chat (OpenCode Go routes and caches by it)
  modelsQuery?: string; // added to /models, e.g. "?detailed=true" so NanoGPT includes context sizes
  keyUrl?: string; // where to get an API key, shown by "Set API Key"
}

export interface SubStatus {
  loggedIn: boolean;
  detail: string;
}

export type InlineMode = "off" | "line" | "block";
export type Strictness = "hints" | "balanced" | "direct";
// Reasoning effort: Claude `--effort`, Codex `model_reasoning_effort`, OpenAI `reasoning_effort`.
export type Reasoning = "default" | "low" | "medium" | "high";
export const REASONING_LEVELS: Reasoning[] = [
  "default",
  "low",
  "medium",
  "high",
];

export interface LearningProfile {
  enabled: boolean;
  language: string; // what the user is learning, e.g. "Swift"
  background: string; // what they already know
  goal: string;
  strictness: Strictness; // how much the tutor gives away
}

export interface Concept {
  id: string;
  name: string;
  summary: string;
  language: string;
  learnedAt: number;
  confidence: number; // 1-5
}

export interface Settings {
  providers: Provider[];
  chat: {
    providerId: string;
    model: string;
    temperature: number;
    maxTokens: number;
    useTools: boolean;
    allowAllCommands?: boolean;
    allowAllActions?: boolean;
    reasoning?: Reasoning;
  };
  inline: {
    providerId: string;
    model: string;
    mode: InlineMode;
    debounceMs: number;
    maxTokens: number;
    openFiles?: boolean;
  };
  learning: LearningProfile;
  concepts: Concept[];
  editor: {
    fontSize: number;
    fontFamily: string;
    minimap: boolean;
    wordWrap: boolean;
    tabSize: number;
    languageServers: boolean;
    inlayHints: boolean;
  };
  recentFolders: string[];
  lastFolder?: string;
  subscriptionsAdded?: boolean; // the Claude / ChatGPT subscription providers were added once
  fimAdded?: boolean; // the llama.cpp FIM provider was added once
  plansAdded?: boolean; // the OpenCode Go and NanoGPT providers were added once
  fimOffered?: boolean; // suggestions were switched to a running FIM server once (see autoSelectFim)
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface SearchHit {
  path: string;
  line: number;
  text: string;
}

// OpenAI chat format
export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatRequest {
  providerId: string;
  model: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  temperature?: number;
  maxTokens?: number;
  cwd?: string; // project folder; subscription (CLI) providers run there
  reasoning?: Reasoning; // how hard the model should think; 'default' leaves it to the provider
  sessionId?: string; // the chat this request belongs to (sent as the provider's sessionHeader)
  turnContext?: string; // a short "where the user is now", for a resumed Codex thread
}

export type ChatStreamEvent =
  | { type: "delta"; content: string }
  | { type: "tool_calls"; toolCalls: ToolCall[] }
  | { type: "tool_request"; call: ToolCall } // subscription agents: run this now and send toolResult()
  | { type: "done"; finishReason: string | null }
  | {
      type: "usage";
      input: number;
      output: number;
      cached: number;
      window?: number;
      // what this request or turn used in all (several model calls when tools run), and its price if the provider says
      spent?: { input: number; output: number; cost?: number };
    } // the context now: `input` (which includes `cached`) is the latest model call's prompt
  | { type: "error"; message: string };

// llama.cpp FIM server (see src/main/fim.ts)
export interface FimChunk {
  filename: string; // repo-relative path, as in the training data
  text: string;
}

export interface FimRequest {
  providerId: string;
  prefix: string;
  suffix: string;
  extra: FimChunk[];
  maxTokens: number;
  stop: string[];
}

export interface FimResult {
  text: string;
  cut: boolean; // stopped by the token limit rather than naturally, so the last line may be unfinished
  ms: number; // time the server took, including prompt processing
  promptTokens: number;
  cachedTokens: number; // prompt tokens the server reused from the last request
}

export interface FimStatus {
  up: boolean;
  model: string; // e.g. "1.5b-mac-all-q8_0"
  nCtx: number;
  error?: string;
}

export interface RunResult {
  code: number | null;
  output: string;
  command: string;
}

// iOS / Xcode projects (see src/main/ios.ts)
export interface IosProject {
  kind: "workspace" | "project";
  path: string; // the .xcworkspace or .xcodeproj
  name: string; // without the extension
}

export interface IosDevice {
  udid: string;
  name: string;
  runtime: string; // e.g. "iOS 27.0"
  booted: boolean;
}

export interface IosInfo {
  project: IosProject | null;
  schemes: string[];
}

// What Run should execute. `label` is what the Run tab shows; `command` is the real (long) command.
export interface RunPlan {
  command: string;
  cwd: string;
  label: string;
}

// MCP servers you connect the tutor to (see src/main/mcp-client.ts)
// How a server proves who you are: nothing (a local app), a browser sign-in, or a key you paste.
export type McpAuth = "none" | "oauth" | "basic" | "bearer";
// When a tool call waits for your OK: tools that may change something (the default), every call, or never.
export type McpAsk = "writes" | "always" | "never";
export type McpState = "off" | "connecting" | "connected" | "signin" | "error";

export interface McpServer {
  id: string; // letters, digits and dashes; the tools' prefix (figma__get_screenshot)
  name: string;
  type: "http" | "stdio";
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  auth?: McpAuth;
  ask?: McpAsk;
  enabled: boolean;
  preset?: string; // which card on the Connections screen it came from
}
