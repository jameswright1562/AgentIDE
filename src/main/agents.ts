import type {
  ChatMessage,
  ChatRequest,
  ChatStreamEvent,
  Provider,
  SubStatus,
} from "../shared/types";
import { clip, log } from "../core/log";
import { codexMcpOverrides, ownMcpServers } from "./own-mcp";
// Chat through your Claude or ChatGPT subscription with the official agent SDKs:
// the Claude Agent SDK and the Codex SDK. Both ship their own `claude` / `codex`
// binaries and use the sign-in those keep on this Mac. Their built-in tools are
// switched off; the tutor's IDE tools reach them through our MCP bridge (mcp-bridge.ts).
import { execFile, execFileSync } from "child_process";
import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
} from "fs";
import { resolvePkg, unpacked } from "./bundled";

import { createHash } from "crypto";
import { homedir } from "os";
import { join } from "path";
import { openRun } from "./mcp-bridge";
import { shellQuote } from "./runner";

export type SubKind = "claude-subscription" | "chatgpt-subscription";
export const isSubscription = (p?: Provider): boolean =>
  p?.kind === "claude-subscription" || p?.kind === "chatgpt-subscription";

// Apps opened from Finder get a bare PATH, so borrow the login shell's. Called once at startup.
export function fixPath(): void {
  try {
    const shell = process.env.SHELL || "/bin/zsh";
    const out = execFileSync(
      shell,
      ["-ilc", 'printf "__PATH__%s__PATH__" "$PATH"'],
      { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const m = out.match(/__PATH__(.*)__PATH__/);
    if (m?.[1]) process.env.PATH = m[1];
  } catch {
    /* keep what we have */
  }
}

// ---------- the bundled binaries ----------

export function claudeBin(): string | undefined {
  const dir = resolvePkg(
    `@anthropic-ai/claude-agent-sdk-darwin-${process.arch}`,
  );
  const p = dir && join(unpacked(dir), "claude");
  return p && existsSync(p) ? p : undefined;
}

export function codexBin(): string | undefined {
  const triple =
    process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  const dir = resolvePkg(
    `@openai/codex-darwin-${process.arch}`,
    resolvePkg("@openai/codex") || undefined,
  );
  const p = dir && join(unpacked(dir), "vendor", triple, "bin", "codex");
  return p && existsSync(p) ? p : undefined;
}

const bin = (kind: SubKind) =>
  kind === "claude-subscription"
    ? claudeBin() || "claude"
    : codexBin() || "codex";

// Shell command for signing in (run in the Run panel, it opens the browser).
export const loginCommand = (kind: SubKind): string =>
  kind === "claude-subscription"
    ? `${shellQuote(bin(kind))} auth login --claudeai`
    : `${shellQuote(bin(kind))} login`;

// ---------- sign-in status and models ----------

function run(
  cmd: string,
  args: string[],
): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: 15000, encoding: "utf8" },
      (err, stdout, stderr) => {
        if (err && (err as NodeJS.ErrnoException).code === "ENOENT")
          return reject(err);
        resolve({
          code: err ? Number((err as any).code) || 1 : 0,
          out: (stdout || "") + (stderr || ""),
        });
      },
    );
  });
}

export async function subStatus(kind: SubKind): Promise<SubStatus> {
  try {
    if (kind === "claude-subscription") {
      const { out } = await run(bin(kind), ["auth", "status"]);
      const j = JSON.parse(out.slice(out.indexOf("{")));
      if (!j.loggedIn) return { loggedIn: false, detail: "Not signed in." };
      const plan = j.subscriptionType ? ` (${j.subscriptionType} plan)` : "";
      const how =
        j.authMethod === "claude.ai"
          ? `Claude account ${j.email || ""}${plan}`
          : `${j.authMethod}: this uses API credits, not your subscription`;
      return { loggedIn: true, detail: `Signed in with ${how.trim()}` };
    }
    const { code, out } = await run(bin(kind), ["login", "status"]);
    const line = out.trim().split("\n").pop() || "";
    const loggedIn =
      code === 0 && /logged in/i.test(line) && !/not logged in/i.test(line);
    return {
      loggedIn,
      detail: loggedIn
        ? line.replace(/^Logged in using/i, "Signed in with")
        : "Not signed in.",
    };
  } catch (e) {
    return { loggedIn: false, detail: (e as Error).message.slice(0, 200) };
  }
}

const CLAUDE_MODELS = [
  "sonnet",
  "opus",
  "haiku",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-fable-5-1",
];

const codexHome = () => process.env.CODEX_HOME || join(homedir(), ".codex");

export function subModels(kind: SubKind): string[] {
  if (kind === "claude-subscription") return CLAUDE_MODELS;
  // Codex keeps the list your account can use in a local cache.
  const home = codexHome();
  let models: string[] = [];
  try {
    const cache = JSON.parse(
      readFileSync(join(home, "models_cache.json"), "utf8"),
    );
    models = (cache.models || [])
      .filter((m: any) => m.visibility !== "hide")
      .map((m: any) => m.slug || m.id)
      .filter(Boolean);
  } catch {
    /* no cache yet */
  }
  try {
    const def = readFileSync(join(home, "config.toml"), "utf8").match(
      /^model\s*=\s*"([^"]+)"/m,
    )?.[1];
    if (def) models = [def, ...models.filter((m) => m !== def)];
  } catch {
    /* no config */
  }
  return models;
}

// ---------- the conversation ----------

// Old tool results (a whole file the tutor read, say) are the bulk of a long chat and get re-sent
// every turn. Keep the start of each; the tutor can read the file again if it needs the rest.
const OLD_RESULT_MAX = 1500;
const shorten = (s: string): string =>
  s.length <= OLD_RESULT_MAX
    ? s
    : `${s.slice(0, OLD_RESULT_MAX)}\n[… ${s.length - OLD_RESULT_MAX} more characters left out of the earlier result; call the tool again if you need them]`;

// The SDKs take one prompt per turn, so earlier turns go in as a transcript.
function prompt(messages: ChatMessage[]): string {
  const turns = messages.filter((m) => m.role !== "system");
  const last = turns[turns.length - 1];
  if (turns.length === 1) return last.content || "";
  const out: string[] = ["<earlier_conversation>"];
  for (const m of turns.slice(0, -1)) {
    if (m.role === "user") out.push(`<user>\n${m.content ?? ""}\n</user>`);
    else if (m.role === "assistant") {
      const calls = (m.tool_calls || []).map(
        (c) =>
          `(called the AgentIDE tool ${c.function.name} with ${c.function.arguments})`,
      );
      out.push(
        `<assistant>\n${[m.content || "", ...calls].filter(Boolean).join("\n")}\n</assistant>`,
      );
    } else if (m.role === "tool")
      out.push(
        `<tool_result name="${m.name || "tool"}">\n${shorten(m.content ?? "")}\n</tool_result>`,
      );
  }
  out.push("</earlier_conversation>", "", last.content || "");
  return out.join("\n\n");
}

// The model's context size in tokens, when Codex's local model cache says (it may not).
function codexWindow(model: string | undefined): number | undefined {
  try {
    const home = codexHome();
    const cache = JSON.parse(
      readFileSync(join(home, "models_cache.json"), "utf8"),
    );
    const slug =
      model ??
      readFileSync(join(home, "config.toml"), "utf8").match(
        /^model\s*=\s*"([^"]+)"/m,
      )?.[1];
    const m = (cache.models || []).find((x: any) => (x.slug || x.id) === slug);
    const w = Number(m?.context_window ?? m?.max_context_window);
    return w > 0 ? w : undefined;
  } catch {
    return undefined;
  }
}

// The end of a file (a Codex session log can grow to many MB).
function readTail(path: string, bytes: number): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

// Codex's session log (sessions/YYYY/MM/DD/rollout-…-<thread id>.jsonl) records each model call's
// tokens. The last call's prompt is what the context holds now; turn.completed adds up every call
// in the turn (and, on a resumed thread, every turn), which overstates it.
function codexLastCall(
  threadId: string | null | undefined,
):
  | {
      input: number;
      cached: number;
      output: number;
      window?: number;
      total: { input: number; output: number }; // the whole thread so far
    }
  | undefined {
  if (!threadId) return undefined;
  const root = join(codexHome(), "sessions");
  const newest = (dir: string, n: number) =>
    readdirSync(dir)
      .filter((d) => /^\d+$/.test(d))
      .sort()
      .reverse()
      .slice(0, n)
      .map((d) => join(dir, d));
  try {
    // a resumed thread's log stays in the folder of the day it began
    const days = newest(root, 2)
      .flatMap((y) => newest(y, 3))
      .flatMap((m) => newest(m, 31))
      .sort()
      .reverse()
      .slice(0, 21);
    for (const dir of days) {
      const file = readdirSync(dir).find((n) => n.endsWith(`${threadId}.jsonl`));
      if (!file) continue;
      const lines = readTail(join(dir, file), 512 * 1024).split("\n").reverse();
      for (const line of lines) {
        if (!line.includes('"token_count"')) continue;
        try {
          const info = JSON.parse(line).payload?.info;
          const u = info?.last_token_usage;
          if (!u) continue;
          const t = info.total_token_usage ?? u;
          return {
            input: Number(u.input_tokens) || 0,
            cached: Number(u.cached_input_tokens) || 0,
            output: Number(u.output_tokens) || 0,
            window: Number(info.model_context_window) || undefined,
            total: {
              input: Number(t.input_tokens) || 0,
              output: Number(t.output_tokens) || 0,
            },
          };
        } catch {
          /* a line cut off by the tail */
        }
      }
    }
  } catch {
    /* no session log: use the turn's totals */
  }
  return undefined;
}

const TOOL_NOTE = `

# Tools
Your tools come from the AgentIDE MCP server (in Claude Code they are named mcp__agentide__<tool>). Use only those: you have no shell, file or web tools here, and AgentIDE shows the user everything they do.`;

// Codex's own tools (shell, browser, apps…), switched off so it uses AgentIDE's.
const CODEX_OFF = [
  "shell_tool",
  "unified_exec",
  "apps",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "image_generation",
  "in_app_browser",
  "view_image",
  "sleep_tool",
  "skill_search",
  "tool_suggest",
  "goals",
];

// Your own Codex plugins, switched off for AgentIDE's runs (faster). Your MCP servers stay on:
// Codex loads its own from config.toml and own-mcp.ts adds the opencode and Claude ones.
// Codex's -c paths split on dots, so names lose their quotes.
function codexOwnExtras(): string[] {
  try {
    const cfg = readFileSync(
      join(codexHome(), "config.toml"),
      "utf8",
    );
    const names = (section: string) =>
      [
        ...cfg.matchAll(
          new RegExp(`^\\[${section}\\.("[^"]+"|[\\w-]+)\\]\\s*$`, "gm"),
        ),
      ]
        .map((m) => m[1].replace(/^"(.*)"$/, "$1"))
        .filter((n) => !n.includes("."));
    return names("plugins").map((n) => `plugins.${n}.enabled=false`);
  } catch {
    return [];
  }
}

// "--effort high --foo" -> { effort: 'high', foo: null }
function flags(args: string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (let i = 0; i < args.length; i++) {
    const m = args[i].match(/^--([^=]+)(?:=(.*))?$/);
    if (!m) continue;
    if (m[2] !== undefined) out[m[1]] = m[2];
    else if (args[i + 1] && !args[i + 1].startsWith("--"))
      out[m[1]] = args[++i];
    else out[m[1]] = null;
  }
  return out;
}

// ---------- resuming the provider's own session ----------

// Claude and Codex keep each conversation themselves. When a chat carries on from where its last
// turn ended, we resume that session and send only the new message, instead of pasting the whole
// transcript in again; that keeps earlier turns cacheable. Anything else (a new chat, another
// provider or model, a stopped or failed turn, trimmed history) starts afresh with the transcript.
interface Resumable {
  kind: Provider["kind"];
  model?: string;
  cwd: string;
  id: string; // the Claude session id or Codex thread id
  count: number; // messages (without the system prompt) the session has seen up to its last turn's question
  hash: string; // of those messages, to notice edits
}
const resumable = new Map<string, Resumable>(); // chat id -> its provider session
const RESUMABLE_MAX = 50;
// Codex threads' running token totals, so a resumed thread's turn counts only what it added.
const codexTotals = new Map<string, { input: number; output: number }>();

const hashOf = (messages: ChatMessage[]): string =>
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
function resumeFor(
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

function rememberSession(req: ChatRequest, r: Resumable): void {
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

const aborts = new Map<string, AbortController>();
export const abortAgent = (requestId: string): boolean => (
  aborts.get(requestId)?.abort(),
  aborts.delete(requestId)
);

// One tutor turn: streams text and tool requests as ChatStreamEvents through `send`.
// `withTools`: the caller can run the tutor's IDE tools (it answers each 'tool_request' event).
export async function streamAgent(
  requestId: string,
  req: ChatRequest,
  p: Provider,
  send: (e: ChatStreamEvent) => void,
  withTools = false,
): Promise<void> {
  const ctrl = new AbortController();
  aborts.set(requestId, ctrl);
  const bridge = await openRun(
    withTools && req.tools?.length ? send : null,
    requestId,
    withTools ? req.tools || [] : [],
  );
  const system =
    req.messages
      .filter((m) => m.role === "system")
      .map((m) => m.content || "")
      .join("\n\n") + (withTools && req.tools?.length ? TOOL_NOTE : "");
  const cwd = req.cwd || homedir();
  const model = req.model && req.model !== "default" ? req.model : undefined;
  // the chat header's reasoning dropdown; "default" leaves it to the provider
  const effort =
    req.reasoning && req.reasoning !== "default" ? req.reasoning : undefined;
  const started = Date.now();
  const turns = req.messages.filter((m) => m.role !== "system");
  const resume = resumeFor(req, p, model, cwd, turns);
  // Resuming: only the new message (Codex also gets a short note of where the user is now, since
  // its instructions were fixed when the thread began). Otherwise the transcript.
  const last = turns[turns.length - 1]?.content ?? "";
  const promptText = resume
    ? p.kind === "chatgpt-subscription" && req.turnContext
      ? `<editor_now>\n${req.turnContext}\n</editor_now>\n\n${last}`
      : last
    : prompt(req.messages);
  let sessionId: string | null = resume?.id ?? null;
  log.info(
    "agent",
    `turn start: ${p.id} · ${model ?? "default model"}${effort ? ` · effort ${effort}` : ""} · ${req.messages.length} messages, ${resume ? `resuming ${resume.id.slice(0, 8)}` : "new session"}, prompt ${promptText.length} chars, tools ${withTools ? req.tools?.length || 0 : 0}`,
  );
  log.trace("agent", () => `system prompt:\n${system}`);
  log.trace("agent", () => `prompt:\n${promptText}`);
  const finishLog = (how: string) =>
    log.info("agent", `turn ${how} after ${Date.now() - started} ms`);
  try {
    const error =
      p.kind === "claude-subscription" ? await runClaude() : await runCodex();
    if (ctrl.signal.aborted) {
      finishLog("aborted");
      if (req.sessionId) forgetSession(req.sessionId);
      send({ type: "done", finishReason: "aborted" });
    } else if (error) {
      log.error("agent", `turn failed: ${clip(error, 800)}`);
      if (req.sessionId) forgetSession(req.sessionId);
      send({ type: "error", message: friendly(p.kind as SubKind, error) });
    } else {
      finishLog("done");
      if (sessionId)
        rememberSession(req, {
          kind: p.kind,
          model,
          cwd,
          id: sessionId,
          count: turns.length,
          hash: hashOf(turns),
        });
      send({ type: "done", finishReason: "stop" });
    }
  } catch (e: any) {
    if (req.sessionId) forgetSession(req.sessionId);
    if (ctrl.signal.aborted) {
      finishLog("aborted");
      send({ type: "done", finishReason: "aborted" });
    } else {
      log.error("agent", `turn threw: ${e?.stack || e?.message || e}`);
      send({
        type: "error",
        message: friendly(p.kind as SubKind, e?.message || String(e)),
      });
    }
  } finally {
    bridge.close();
    aborts.delete(requestId);
  }

  async function runClaude(): Promise<string | null> {
    const { query } = await import("@anthropic-ai/claude-agent-sdk");
    let stderr = "";
    const own = ownMcpServers();
    const q = query({
      prompt: promptText,
      options: {
        abortController: ctrl,
        cwd,
        model,
        systemPrompt: system,
        tools: [],
        mcpServers: {
          ...own,
          ...(withTools && req.tools?.length
            ? {
                agentide: { type: "http", url: bridge.url, timeout: 3_600_000 },
              }
            : {}),
        },
        strictMcpConfig: true,
        allowedTools: [
          ...Object.keys(own).map((n) => `mcp__${n}`),
          "mcp__agentide",
        ],
        permissionMode: "dontAsk",
        includePartialMessages: true,
        settingSources: [],
        // kept, so the next turn can resume it (they appear in Claude Code's own resume list)
        persistSession: !!req.sessionId,
        ...(resume ? { resume: resume.id } : {}),
        pathToClaudeCodeExecutable: claudeBin(),
        // cliArgs (--effort ...) win over the chat header's reasoning dropdown
        extraArgs: {
          ...(effort ? { effort } : {}),
          ...flags(p.cliArgs || []),
        },
        stderr: (d) => (stderr = (stderr + d).slice(-2000)),
      },
    });
    let error: string | null = null;
    // Tokens in the prompt of the latest model call: what the context holds right now.
    // (The final `result` adds up every call in the turn, which overstates it.)
    let ctxInput = 0;
    let ctxCached = 0;
    for await (const m of q) {
      if ("session_id" in m && m.session_id) sessionId = m.session_id;
      if (m.type === "stream_event") {
        const ev: any = m.event;
        if (ev.type === "message_start" && ev.message?.usage) {
          const u = ev.message.usage;
          ctxCached = Number(u.cache_read_input_tokens) || 0;
          ctxInput =
            (Number(u.input_tokens) || 0) +
            ctxCached +
            (Number(u.cache_creation_input_tokens) || 0);
        }
        if (
          ev.type === "content_block_delta" &&
          ev.delta?.type === "text_delta" &&
          ev.delta.text
        )
          send({ type: "delta", content: ev.delta.text });
      } else if (m.type === "result") {
        const r: any = m;
        log.debug("claude", () => `result usage ${JSON.stringify(r.usage)}`);
        const mu: any = Object.values(r.modelUsage || {})[0];
        send({
          type: "usage",
          input: ctxInput,
          output: Number(r.usage?.output_tokens) || 0,
          cached: ctxCached,
          window: Number(mu?.contextWindow) || undefined,
          spent: {
            input:
              (Number(r.usage?.input_tokens) || 0) +
              (Number(r.usage?.cache_read_input_tokens) || 0) +
              (Number(r.usage?.cache_creation_input_tokens) || 0),
            output: Number(r.usage?.output_tokens) || 0,
            cost: Number(r.total_cost_usd) || undefined, // what it would cost on the API
          },
        });
        if (r.subtype !== "success")
          error = (r.errors || []).join("\n") || r.subtype;
        else if (r.is_error) error = String(r.result || "Claude failed");
      }
    }
    if (error && stderr.trim())
      error += `\n${stderr.trim().split("\n").slice(-3).join("\n")}`;
    return error;
  }

  async function runCodex(): Promise<string | null> {
    const { Codex } = await import("@openai/codex-sdk");
    const features = Object.fromEntries(CODEX_OFF.map((f) => [f, false]));
    const codex = new Codex({
      codexPathOverride: codexBin(),
      config: { developer_instructions: system, features },
      configOverrides: [
        ...codexOwnExtras(),
        ...codexMcpOverrides(),
        `mcp_servers.agentide={url=${JSON.stringify(bridge.url)},tool_timeout_sec=3600,startup_timeout_sec=20,default_tools_approval_mode="approve"}`, // AgentIDE asks you itself
        ...(effort ? [`model_reasoning_effort="${effort}"`] : []), // the chat header's dropdown; cliArgs below win
        ...(p.cliArgs || []),
      ],
    });
    const options = {
      model,
      workingDirectory: cwd,
      skipGitRepoCheck: true,
      sandboxMode: "read-only" as const,
      approvalPolicy: "never" as const,
      webSearchMode: "disabled" as const,
    };
    const thread = resume
      ? codex.resumeThread(resume.id, options)
      : codex.startThread(options);
    const { events } = await thread.runStreamed(promptText, {
      signal: ctrl.signal,
    });
    // Codex sends whole messages (and updates to them), not token deltas: send what's new.
    const shown = new Map<string, string>();
    let error: string | null = null;
    let threadId: string | null = thread.id;
    let turnUsage: any;
    for await (const ev of events) {
      log.trace("codex", () => `event ${ev.type}`);
      if (
        (ev.type === "item.updated" || ev.type === "item.completed") &&
        ev.item.type === "agent_message"
      ) {
        const before = shown.get(ev.item.id) ?? null;
        const text = ev.item.text;
        if (before === null && shown.size)
          send({ type: "delta", content: "\n\n" });
        if (before === null || text.startsWith(before))
          send({ type: "delta", content: text.slice(before?.length || 0) });
        shown.set(ev.item.id, text);
      } else if (ev.type === "thread.started")
        threadId = sessionId = ev.thread_id;
      else if (ev.type === "turn.completed") {
        turnUsage = ev.usage;
        log.debug("codex", () => `usage ${JSON.stringify(turnUsage)}`);
      } else if (ev.type === "turn.failed") error = ev.error.message;
      else if (ev.type === "error") error = ev.message;
    }
    const last = codexLastCall(threadId);
    if (last) {
      // this turn's share of the thread's running total
      const before = threadId ? codexTotals.get(threadId) : undefined;
      if (threadId) codexTotals.set(threadId, last.total);
      send({
        type: "usage",
        input: last.input,
        output: last.output,
        cached: last.cached,
        window: last.window ?? codexWindow(model),
        spent: {
          input: last.total.input - (before?.input ?? 0),
          output: last.total.output - (before?.output ?? 0),
        },
      });
    }
    else if (turnUsage)
      send({
        type: "usage",
        input: Number(turnUsage.input_tokens) || 0,
        output: Number(turnUsage.output_tokens) || 0,
        cached: Number(turnUsage.cached_input_tokens) || 0,
        window: codexWindow(model),
      });
    return error;
  }
}

function friendly(kind: SubKind, msg: string): string {
  const who = kind === "claude-subscription" ? "Claude" : "ChatGPT";
  if (
    /not logged in|please (log|sign) ?in|unauthori[sz]ed|\b401\b|invalid api key|authentication/i.test(
      msg,
    )
  )
    return `${who} sign-in needed: open Settings → AI Providers and click Sign in. (${msg.slice(0, 200)})`;
  if (/rate.?limit|usage limit|\b429\b/i.test(msg))
    return `You've hit your ${who} plan's usage limit for now. (${msg.slice(0, 200)})`;
  return msg.slice(0, 800);
}
