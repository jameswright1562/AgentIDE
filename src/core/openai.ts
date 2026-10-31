// OpenAI-compatible client (OpenAI, Ollama, LM Studio, vLLM, OpenRouter...). Plain fetch, so it
// runs in Electron's main process and in a VS Code extension host alike. It takes the Provider
// itself, so where API keys are stored is the caller's business.
import type {
  ChatRequest,
  ChatStreamEvent,
  Provider,
  ToolCall,
} from "../shared/types";

// Plans such as OpenCode Go ask clients to name themselves rather than send a generic library name.
export const USER_AGENT = "AgentIDE/0.3";

export function headers(
  p: Provider,
  sessionId?: string,
): Record<string, string> {
  const h: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": USER_AGENT,
    ...(p.headers || {}),
  };
  if (p.apiKey) h["Authorization"] = `Bearer ${p.apiKey}`;
  // one stable id per chat, so the provider can route it and reuse its prompt cache
  if (p.sessionHeader && sessionId) h[p.sessionHeader] = sessionId;
  // OpenRouter likes these; other providers ignore them.
  if (p.baseUrl.includes("openrouter.ai")) {
    h["HTTP-Referer"] = "https://agentide.local";
    h["X-Title"] = "AgentIDE";
  }
  return h;
}

export const url = (p: Provider, path: string): string =>
  p.baseUrl.replace(/\/+$/, "") + path;

// Newer OpenAI reasoning models reject max_tokens/temperature; fall back gracefully.
// reasoning_effort goes on the first two attempts only: a model or server that doesn't know it
// answers 400, and the last attempt drops everything optional so the chat still works.
function body(
  req: ChatRequest,
  stream: boolean,
  compat: number,
): Record<string, unknown> {
  const b: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    stream,
  };
  if (req.tools?.length) b.tools = req.tools;
  const effort =
    req.reasoning && req.reasoning !== "default" ? req.reasoning : undefined;
  if (compat === 0) {
    if (req.temperature !== undefined) b.temperature = req.temperature;
    if (req.maxTokens) b.max_tokens = req.maxTokens;
    if (effort) b.reasoning_effort = effort;
    if (stream) b.stream_options = { include_usage: true }; // token counts for the usage ring
  } else if (compat === 1) {
    if (req.maxTokens) b.max_completion_tokens = req.maxTokens;
    if (effort) b.reasoning_effort = effort;
  }
  return b;
}

export async function post(
  p: Provider,
  req: ChatRequest,
  stream: boolean,
  signal: AbortSignal,
): Promise<Response> {
  let lastErr = "";
  for (let compat = 0; compat < 3; compat++) {
    const res = await fetch(url(p, "/chat/completions"), {
      method: "POST",
      headers: headers(p, req.sessionId),
      body: JSON.stringify(body(req, stream, compat)),
      signal,
    });
    if (res.ok) return res;
    lastErr = await res.text();
    const paramProblem =
      res.status === 400 &&
      /max_tokens|temperature|max_completion_tokens|reasoning_effort|stream_options|unsupported/i.test(
        lastErr,
      );
    if (!paramProblem)
      throw new Error(`HTTP ${res.status}: ${lastErr.slice(0, 600)}`);
  }
  throw new Error(lastErr.slice(0, 600));
}

// One streamed chat turn: text deltas, then any tool calls, then 'done' (or 'error').
export async function streamOpenAI(
  p: Provider,
  req: ChatRequest,
  send: (e: ChatStreamEvent) => void,
  ctrl: AbortController,
): Promise<void> {
  const sendUsage = (u: any) =>
    send({
      type: "usage",
      input: Number(u.prompt_tokens) || 0,
      output: Number(u.completion_tokens) || 0,
      cached: Number(u.prompt_tokens_details?.cached_tokens) || 0,
      window: windowFor(p, req.model),
      spent: {
        input: Number(u.prompt_tokens) || 0,
        output: Number(u.completion_tokens) || 0,
        cost: Number(u.cost) || undefined, // OpenRouter includes the price
      },
    });
  try {
    const res = await post(p, req, true, ctrl.signal);
    const ctype = res.headers.get("content-type") || "";

    // Some servers ignore stream: true and answer with plain JSON.
    if (!ctype.includes("event-stream")) {
      const json: any = await res.json();
      const msg = json.choices?.[0]?.message;
      if (msg?.content) send({ type: "delta", content: msg.content });
      if (msg?.tool_calls?.length)
        send({ type: "tool_calls", toolCalls: msg.tool_calls });
      if (json.usage) sendUsage(json.usage);
      send({
        type: "done",
        finishReason: json.choices?.[0]?.finish_reason ?? null,
      });
      return;
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const calls: ToolCall[] = [];
    let finish: string | null = null;

    const handle = (data: string) => {
      if (data === "[DONE]") return;
      let json: any;
      try {
        json = JSON.parse(data);
      } catch {
        return;
      }
      if (json.error)
        throw new Error(json.error.message || JSON.stringify(json.error));
      // the last chunk (asked for with stream_options) carries the token counts and no choices
      if (json.usage) sendUsage(json.usage);
      const choice = json.choices?.[0];
      if (!choice) return;
      const d = choice.delta || {};
      if (d.content) send({ type: "delta", content: d.content });
      for (const tc of d.tool_calls || []) {
        const i = tc.index ?? calls.length;
        if (!calls[i])
          calls[i] = {
            id: tc.id || `call_${i}_${Date.now()}`,
            type: "function",
            function: { name: "", arguments: "" },
          };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].function.name += tc.function.name;
        if (tc.function?.arguments)
          calls[i].function.arguments += tc.function.arguments;
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    };

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line.startsWith("data:")) handle(line.slice(5).trim());
      }
    }
    if (buf.trim().startsWith("data:")) handle(buf.trim().slice(5).trim());

    const real = calls.filter((c) => c && c.function.name);
    if (real.length) send({ type: "tool_calls", toolCalls: real });
    send({ type: "done", finishReason: finish });
  } catch (e: any) {
    if (e?.name === "AbortError")
      send({ type: "done", finishReason: "aborted" });
    else send({ type: "error", message: e?.message || String(e) });
  }
}

// One-shot completion (inline ghost-text suggestions).
export async function completeOpenAI(
  p: Provider,
  req: ChatRequest,
  signal: AbortSignal,
): Promise<string> {
  try {
    const res = await post(p, req, false, signal);
    const json: any = await res.json();
    return json.choices?.[0]?.message?.content ?? "";
  } catch (e: any) {
    if (e?.name === "AbortError") return "";
    throw e;
  }
}

// Context sizes from /models lists that include them (OpenRouter; NanoGPT with ?detailed=true), so the
// usage ring can show how full the context is. Keyed by provider and model.
const windows = new Map<string, number>();
const listed = new Set<string>(); // providers whose list was fetched (or tried) this session
const windowKey = (p: Provider, model: string) => `${p.id}\n${model}`;
export const modelWindow = (p: Provider, model: string): number | undefined =>
  windows.get(windowKey(p, model));

export async function listOpenAIModels(p: Provider): Promise<string[]> {
  listed.add(p.id);
  const res = await fetch(url(p, "/models") + (p.modelsQuery ?? ""), {
    headers: headers(p),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok)
    throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json: any = await res.json();
  const list = json.data || json.models || [];
  for (const m of list) {
    const w = Number(
      m?.context_length ??
        m?.context_window ??
        m?.top_provider?.context_length ??
        m?.max_context_length,
    );
    if ((m?.id || m?.name) && w > 0) windows.set(windowKey(p, m.id || m.name), w);
  }
  return list
    .map((m: any) => m.id || m.name)
    .filter(Boolean)
    .sort();
}

// The context size for a usage event: known, or looked up once in the background for next time.
function windowFor(p: Provider, model: string): number | undefined {
  const w = modelWindow(p, model);
  if (w === undefined && !listed.has(p.id))
    void listOpenAIModels(p).catch(() => undefined);
  return w;
}
