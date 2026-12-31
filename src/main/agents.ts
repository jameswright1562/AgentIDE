// Chat through your Claude or ChatGPT subscription with the official agent SDKs:
// the Claude Agent SDK and the Codex SDK. Both ship their own `claude` / `codex`
// binaries and use the sign-in those keep on this Mac. Their built-in tools are
// switched off; the tutor's IDE tools reach them through our MCP bridge (mcp-bridge.ts).
// This file runs one turn; the pieces live in ./agents/ (binaries, sign-in, models, prompt,
// resuming sessions, and one runner per SDK).
import type { ChatRequest, ChatStreamEvent, Provider } from "../shared/types";
import { clip, log } from "../core/log";
import { homedir } from "os";
import { openRun } from "./mcp-bridge";
import { runClaude } from "./agents/claude";
import { runCodex } from "./agents/codex";
import { TOOL_NOTE, prompt } from "./agents/prompt";
import {
  forgetSession,
  hashOf,
  rememberSession,
  resumeFor,
} from "./agents/sessions";
import type { SubKind, TurnInput } from "./agents/types";

export type { SubKind } from "./agents/types";
export {
  claudeBin,
  claudeExecutable,
  codexBin,
  codexExecutable,
  fixPath,
  onPath,
} from "./agents/binaries";
export { subModels } from "./agents/models";
export { forgetSession, sessionOf } from "./agents/sessions";
export { loginCommand, subStatus } from "./agents/signin";

export const isSubscription = (p?: Provider): boolean =>
  p?.kind === "claude-subscription" || p?.kind === "chatgpt-subscription";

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
  log.info(
    "agent",
    `turn start: ${p.id} · ${model ?? "default model"}${effort ? ` · effort ${effort}` : ""} · ${req.messages.length} messages, ${resume ? `resuming ${resume.id.slice(0, 8)}` : "new session"}, prompt ${promptText.length} chars, tools ${withTools ? req.tools?.length || 0 : 0}`,
  );
  log.trace("agent", () => `system prompt:\n${system}`);
  log.trace("agent", () => `prompt:\n${promptText}`);
  const finishLog = (how: string) =>
    log.info("agent", `turn ${how} after ${Date.now() - started} ms`);
  const turn: TurnInput = {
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
  };
  try {
    const { error, sessionId } =
      p.kind === "claude-subscription"
        ? await runClaude(turn)
        : await runCodex(turn);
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
