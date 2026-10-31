// One tutor turn: everything that belongs to a single message, from the user's bubble to the last
// tool result. This file owns the turn's state, the stream to the model, Stop, OK cards and ask_user
// questions; the model's side is api-turn.ts (OpenAI-compatible APIs) or subscription-turn.ts.
import type { ChatMessage, ToolCall, ToolDef } from "../../shared/types";
import type { Tutor, TutorDeps } from "../agent";
import { settle, settleHistory } from "../chats";
import { turnContext } from "../context";
import { rel } from "../paths";
import { makeToolDefs, runTool } from "../tools";
import { uid, type ChatEntry, type Decision } from "../types";
import { apiTurn } from "./api-turn";
import { confirmCard } from "./confirm-card";
import type { StreamResult, ToolRequest, TurnContext } from "./context";
import { delegate } from "./researcher";
import { subscriptionTurn } from "./subscription-turn";

// Actions that wait for the user's OK, unless allowed for the rest of this session.
const NEEDS_OK = new Set(["run_file", "edit_file", "run_command"]);
// asked about every time, never "always allow"
const ALWAYS_ASK = new Set(["run_command"]);

// One running turn (the part of a Tutor that belongs to a single message).
export type Turn = Pick<Tutor, "ask" | "stop" | "answerConfirm" | "answerQuestion">;

export function createTurn(deps: TutorDeps, allowedThisSession: Set<string>): Turn {
  const { host, chat, transport } = deps;
  const r = (p: string) => rel(host.folders(), p);
  let currentRequest: string | null = null;
  let stopped = false;
  let cancelStream: (() => void) | undefined;
  let turnHistory: ChatMessage[] | undefined;
  const waiting = new Map<string, (d: Decision) => void>();
  const waitingQ = new Map<string, (answer: string) => void>();

  const push = (e: ChatEntry) => chat.setEntries([...chat.entries(), e]);
  const patch = (id: string, fn: (e: ChatEntry) => ChatEntry) =>
    chat.setEntries(chat.entries().map((c) => (c.id === id ? fn(c) : c)));
  const drop = (id: string) =>
    chat.setEntries(chat.entries().filter((c) => c.id !== id));
  const subscription = () => {
    const s = host.settings();
    const kind = s.providers.find((p) => p.id === s.chat.providerId)?.kind;
    return kind === "claude-subscription" || kind === "chatgpt-subscription";
  };
  // The researcher (delegate) is for API models: Claude and ChatGPT subscriptions run
  // their tool loop in the main process and can't nest a second one.
  const toolDefs = () => {
    const s = host.settings();
    const kind = s.providers.find((p) => p.id === s.chat.providerId)?.kind;
    return [
      ...makeToolDefs({
        ios: !!host.ios,
        commands: !!host.runCommand,
        delegate: !kind || kind === "openai",
        memory: !!host.memory,
      }),
      ...(host.mcp?.defs() ?? []),
    ];
  };
  const ctx: TurnContext = {
    host,
    transport,
    stopped: () => stopped,
    r,
    push,
    patch,
    drop,
    stream,
    toolDefs,
    runCall,
  };

  function stream(
    messages: ChatMessage[],
    withTools: boolean,
    onDelta: (t: string) => void,
    onToolRequest?: ToolRequest,
    tools?: ToolDef[], // replaces the default tool list (the researcher's read-only set)
  ): Promise<StreamResult> {
    if (stopped) return Promise.resolve({ toolCalls: [] });
    const s = host.settings();
    const id = uid();
    currentRequest = id;
    return new Promise((resolve) => {
      let toolCalls: ToolCall[] = [];
      let finished = false;
      const finish = (result: StreamResult) => {
        if (finished) return;
        finished = true;
        if (currentRequest === id) {
          currentRequest = null;
          cancelStream = undefined;
        }
        resolve(result);
      };
      cancelStream = () => finish({ toolCalls: [] });
      transport.start(
        id,
        {
          providerId: s.chat.providerId,
          model: s.chat.model,
          messages,
          tools: withTools ? (tools ?? toolDefs()) : undefined,
          temperature: s.chat.temperature,
          maxTokens: s.chat.maxTokens,
          cwd: host.folders()[0]?.path,
          reasoning: s.chat.reasoning,
          sessionId: chat.id?.() || undefined,
          turnContext: subscription() ? turnContext(host) : undefined,
        },
        (e) => {
          if (finished || stopped) return;
          if (e.type === "delta") onDelta(e.content);
          else if (e.type === "tool_calls") toolCalls = e.toolCalls;
          else if (e.type === "tool_request") onToolRequest?.(e.call, id);
          else if (e.type === "error" || e.type === "done") {
            finish({
              toolCalls,
              error: e.type === "error" ? e.message : undefined,
              finish: e.type === "done" ? e.finishReason : undefined,
            });
          }
        },
      );
    });
  }

  // Called by the confirm card's buttons.
  function answerConfirm(id: string, d: Decision): void {
    const resolve = waiting.get(id);
    if (!resolve) return;
    waiting.delete(id);
    patch(id, (e) => (e.role === "confirm" ? { ...e, status: d } : e));
    resolve(d);
  }
  // Called by the question card (an option button or the free-text box).
  function answerQuestion(id: string, text: string): void {
    const resolve = waitingQ.get(id);
    if (!resolve) return;
    waitingQ.delete(id);
    patch(id, (e) =>
      e.role === "question" ? { ...e, status: "answered", answer: text } : e,
    );
    resolve(text);
  }

  // ask_user: show a question card and wait for the answer. Never auto-approved, whatever the
  // "allow all" settings say, because it is a decision only the user can make.
  async function askUser(
    call: ToolCall,
  ): Promise<{ result: string; ok: boolean }> {
    let a: any = {};
    try {
      a = JSON.parse(call.function.arguments || "{}");
    } catch {
      return { ok: false, result: "Error: arguments were not valid JSON." };
    }
    const question = String(a.question ?? "").trim();
    if (!question) return { ok: false, result: "Error: question is required." };
    if (stopped) return { ok: false, result: "Stopped by the user." };
    const options = Array.isArray(a.options)
      ? a.options
          .map((o: unknown) => String(o).trim())
          .filter(Boolean)
          .slice(0, 6)
      : undefined;
    const id = uid();
    const answer = await new Promise<string>((resolve) => {
      waitingQ.set(id, resolve);
      push({ id, role: "question", question, options, status: "pending" });
    });
    if (stopped) return { ok: false, result: "Stopped by the user." };
    return {
      ok: true,
      result: answer.trim()
        ? `The user answered: ${answer}`
        : "The user gave no answer. Continue with your best judgement, and say what you assumed.",
    };
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    for (const id of [...waiting.keys()]) answerConfirm(id, "denied");
    for (const id of [...waitingQ.keys()]) answerQuestion(id, "");
    const request = currentRequest;
    cancelStream?.();
    if (request) transport.abort(request);
    const partial = chat
      .entries()
      .findLast((e) => e.role === "assistant" && e.streaming);
    chat.setEntries(settle(chat.entries()));
    if (turnHistory)
      chat.setHistory(
        settleHistory([
          ...turnHistory,
          ...(partial?.role === "assistant" && partial.content.trim()
            ? [{ role: "assistant" as const, content: partial.content }]
            : []),
        ]),
      );
    chat.setBusy(false);
  }

  async function confirm(call: ToolCall): Promise<Decision> {
    const name = call.function.name;
    if (allowedThisSession.has(name) && !ALWAYS_ASK.has(name))
      return "approved";
    // "Allow all actions" in settings: every command, file run and edit goes ahead without an OK card.
    if (host.settings().chat.allowAllActions) return "approved";
    // "Allow all commands" in settings: shell commands and file runs go ahead without an OK card. Edits still ask.
    if (
      host.settings().chat.allowAllCommands &&
      (name === "run_command" || name === "run_file")
    )
      return "approved";
    let a: any = {};
    try {
      a = JSON.parse(call.function.arguments || "{}");
    } catch {
      /* the tool reports bad arguments itself */
    }
    const id = uid();
    const card = await confirmCard(ctx, name, a, id);
    if (!card) return "denied"; // stopped while the card was being prepared
    const d = await new Promise<Decision>((resolve) => {
      waiting.set(id, resolve);
      push(card);
    });
    if (d === "session" && !ALWAYS_ASK.has(name)) allowedThisSession.add(name);
    return d;
  }

  // Short description of what the user is looking at, shown on their chat bubble.
  function contextLabel(): string | undefined {
    const ed = host.editor();
    if (!ed) return undefined;
    if (ed.selection)
      return `${r(ed.path)}:${ed.selection.startLine}-${ed.selection.endLine}`;
    return `${r(ed.path)}:${ed.line}`;
  }

  async function ask(text: string, attach?: string): Promise<void> {
    const s = host.settings();
    if (chat.busy() || !text.trim()) return;
    if (!s.chat.model) return deps.needModel();
    stopped = false;
    deps.showChat?.();
    chat.setBusy(true);
    push({ id: uid(), role: "user", content: text, context: contextLabel() });
    const history: ChatMessage[] = [
      ...chat.history(),
      { role: "user", content: attach ? `${text}\n\n${attach}` : text },
    ];
    turnHistory = history;

    try {
      const provider = s.providers.find((p) => p.id === s.chat.providerId);
      // Claude and ChatGPT always support tools; the setting is only for weaker API models
      if (provider?.kind && provider.kind !== "openai")
        return await subscriptionTurn(ctx, history, true);
      await apiTurn(ctx, history, s);
    } catch (e) {
      if (!stopped)
        push({
          id: uid(),
          role: "error",
          content: String((e as Error)?.message || e),
        });
      chat.setEntries(settle(chat.entries()));
    } finally {
      // keep history bounded: drop the oldest turns but never split a tool exchange
      let h = history;
      while (h.length > 60) {
        const next = h.findIndex((m, i) => i > 0 && m.role === "user");
        if (next <= 0) break;
        h = h.slice(next);
      }
      chat.setHistory(settleHistory(h));
      chat.setBusy(false);
    }
  }

  // Run one tool call from the model: ask first where needed, then show it in the chat.
  async function runCall(
    call: ToolCall,
  ): Promise<{ result: string; ok: boolean }> {
    if (call.function.name === "ask_user") return askUser(call);
    if (call.function.name === "delegate") return delegate(ctx, call);
    const needsOk =
      NEEDS_OK.has(call.function.name) ||
      (!!host.mcp?.owns(call.function.name) &&
        host.mcp.needsOk(call.function.name));
    if (needsOk && !stopped) {
      const d = await confirm(call);
      if (d === "denied") {
        push({
          id: uid(),
          role: "tool",
          name: call.function.name,
          label:
            call.function.name === "run_file"
              ? "You skipped running the code"
              : call.function.name === "run_command"
                ? "You skipped the command"
                : call.function.name === "edit_file"
                  ? "You skipped the edit"
                  : `You skipped ${host.mcp?.describe(call.function.name)?.title ?? call.function.name}`,
          ok: false,
        });
        return {
          ok: false,
          result:
            "Not done: the user clicked Skip, choosing not to allow this. Nothing went wrong, but you have NOT seen any output, so do not say the code compiles or runs, and do not mark plan steps complete because of it. Say briefly that they skipped it, do not retry, and suggest what they could do themselves (e.g. press F5).",
        };
      }
    }
    if (stopped) return { ok: false, result: "Stopped by the user." };
    const out = await runTool(
      host,
      call.function.name,
      call.function.arguments,
    );
    push({
      id: uid(),
      role: "tool",
      name: call.function.name,
      label: out.label,
      ok: out.ok,
      path: out.path,
      line: out.line,
    });
    return { ok: out.ok, result: out.result };
  }

  return { ask, stop, answerConfirm, answerQuestion };
}
