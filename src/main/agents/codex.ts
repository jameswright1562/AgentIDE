// One Codex turn through the Codex SDK: sends its text and usage as events, hands back the error and thread id.
import { log } from "../../core/log";
import { codexMcpOverrides } from "../own-mcp";
import { codexExecutable } from "./binaries";
import { CODEX_OFF, codexOwnExtras } from "./codex-config";
import { codexLastCall, codexWindow } from "./codex-usage";
import type { TurnInput, TurnResult } from "./types";

// Codex threads' running token totals, so a resumed thread's turn counts only what it added.
const codexTotals = new Map<string, { input: number; output: number }>();

export async function runCodex(t: TurnInput): Promise<TurnResult> {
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
    p,
  } = t;
  let sessionId: string | null = resume?.id ?? null;
  const { Codex } = await import("@openai/codex-sdk");
  const features = Object.fromEntries(CODEX_OFF.map((f) => [f, false]));
  const codex = new Codex({
    codexPathOverride: codexExecutable(),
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
  return { error, sessionId };
}
