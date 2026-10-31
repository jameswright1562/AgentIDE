// Default settings, shared by the app (settings.json) and the extension (VS Code settings).
import type { Provider, Settings } from "../shared/types";

export const subscriptionProviders = (): Provider[] => [
  {
    id: "claude-sub",
    name: "Claude (your subscription)",
    kind: "claude-subscription",
    baseUrl: "",
    apiKey: "",
  },
  {
    id: "chatgpt-sub",
    name: "ChatGPT (your subscription)",
    kind: "chatgpt-subscription",
    baseUrl: "",
    apiKey: "",
  },
];

// OpenAI-compatible plans that take an API key from your account.
export const planProviders = (): Provider[] => [
  {
    id: "opencode-go",
    name: "OpenCode Go (your subscription)",
    // Go's OpenAI-style endpoint. Some of its models answer only on /messages or /responses.
    baseUrl: "https://opencode.ai/zen/go/v1",
    apiKey: "",
    sessionHeader: "x-opencode-session",
    keyUrl: "https://opencode.ai/auth",
  },
  {
    id: "nanogpt-sub",
    name: "NanoGPT (your subscription)",
    // the subscription host lists (and bills) only the models your plan includes
    baseUrl: "https://api.nano-gpt.com/api/subscription/v1",
    apiKey: "",
    modelsQuery: "?detailed=true",
    keyUrl: "https://nano-gpt.com/api",
  },
];

// Every chat provider the tutor knows about before you add your own.
export const builtinChatProviders = (): Provider[] => [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "ollama",
    name: "Ollama (local)",
    baseUrl: "http://localhost:11434/v1",
    apiKey: "",
  },
  {
    id: "lmstudio",
    name: "LM Studio (local)",
    baseUrl: "http://localhost:1234/v1",
    apiKey: "",
  },
  ...subscriptionProviders(),
  ...planProviders(),
];

// Built-ins first (your entry with the same id changes their fields), then your own.
export function mergeProviders(
  builtin: Provider[],
  mine: Partial<Provider>[],
): Provider[] {
  const byId = new Map(mine.filter((p) => p?.id).map((p) => [p.id!, p]));
  const merged = builtin.map((b) => ({ ...b, ...(byId.get(b.id) ?? {}) }));
  const extra = mine.filter(
    (p) => p?.id && !builtin.some((b) => b.id === p.id),
  ) as Provider[];
  return [...merged, ...extra].map((p) => ({
    ...p,
    name: p.name || p.id,
    baseUrl: p.baseUrl ?? "",
    apiKey: p.apiKey ?? "",
  }));
}

export const fimProvider = (): Provider => ({
  id: "llamacpp-fim",
  name: "llama.cpp FIM (local)",
  kind: "llamacpp-fim",
  baseUrl: "http://127.0.0.1:8012",
  apiKey: "",
});

export const defaultSettings = (): Settings => ({
  providers: [...builtinChatProviders(), fimProvider()],
  subscriptionsAdded: true,
  fimAdded: true,
  plansAdded: true,
  fimOffered: true,
  chat: {
    providerId: "openai",
    model: "gpt-5",
    temperature: 0.3,
    maxTokens: 4096,
    useTools: true,
    allowAllCommands: false,
    allowAllActions: false,
    reasoning: "default",
  },
  // the local FIM model is the default: it needs no key and answers in tens of milliseconds
  inline: {
    providerId: "llamacpp-fim",
    model: "",
    mode: "line",
    debounceMs: 100,
    maxTokens: 128,
    openFiles: false,
  },
  learning: {
    enabled: true,
    language: "Swift",
    background: "Some experience with other languages",
    goal: "Build small iOS and command-line apps",
    strictness: "balanced",
  },
  concepts: [],
  editor: {
    fontSize: 14,
    fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace",
    minimap: true,
    wordWrap: false,
    tabSize: 4,
    languageServers: true,
    inlayHints: true,
  },
  recentFolders: [],
});
