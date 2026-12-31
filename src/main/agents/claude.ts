// One Claude turn through the Claude Agent SDK: sends its text and usage as events, hands back the error and session id.
import { clip, log } from "../../core/log";
import { ownMcpServers } from "../own-mcp";
import { claudeExecutable } from "./binaries";
import type { TurnInput, TurnResult } from "./types";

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

export async function runClaude(t: TurnInput): Promise<TurnResult> {
  const {
    promptText,
    system,
    ctrl,
    bridge,
    cwd,
    model,
    effort,
    resume,
    send,
    withTools,
    req,
    p,
  } = t;
  let sessionId: string | null = resume?.id ?? null;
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
      pathToClaudeCodeExecutable: claudeExecutable(),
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
  return { error, sessionId };
}
