// The tutor chat loop: stream a reply, run any tool calls, feed results back, repeat.
// It runs against a Host (the editor) and a ChatStore (where the conversation is kept), so the
// Electron app and the VS Code extension behave the same.
import type {
  ChatMessage,
  ChatRequest,
  ChatStreamEvent,
  ToolCall,
  ToolDef,
} from "../shared/types";
import { fileList, systemPrompt, turnContext } from "./context";
import { settle, settleHistory } from "./chats";
import type { Host } from "./host";
import { NOTE_KINDS, addAnnotation } from "./notes";
import { folderOf, rel, resolvePath } from "./paths";
import {
  commandDir,
  editRange,
  extractNoteTags,
  makeToolDefs,
  runTool,
} from "./tools";
import { uid, type ChatEntry, type Decision, type NoteKind } from "./types";

const MAX_STEPS = 14;

// Actions that wait for the user's OK, unless allowed for the rest of this session.
const NEEDS_OK = new Set(["run_file", "edit_file", "run_command"]);
// asked about every time, never "always allow"
const ALWAYS_ASK = new Set(["run_command"]);
// The researcher helper (delegate tool): what it may use and how long it may work.
const READ_ONLY = new Set(["read_file", "search_code", "list_files"]);
const RESEARCHER_STEPS = 8;
const RESEARCHER_PROMPT = `You are a read-only research helper for a coding tutor. Answer the task you are given by reading the project, then reply with a concise summary: what you found, with path:line references, and nothing else. You can only use read_file, search_code and list_files. You cannot edit files, run anything or ask the user questions. Read what you need, then stop and reply in under about 300 words.`;

// Where the conversation lives: the app's zustand store, or the extension's chat view.
export interface ChatStore {
  id?(): string; // the open chat, sent to providers that route or cache per conversation
  entries(): ChatEntry[];
  setEntries(entries: ChatEntry[]): void;
  history(): ChatMessage[];
  setHistory(history: ChatMessage[]): void;
  busy(): boolean;
  setBusy(busy: boolean): void;
}

// How a request reaches the model. Events arrive through `onEvent` until 'done' or 'error'.
export interface ChatTransport {
  start(
    requestId: string,
    req: ChatRequest,
    onEvent: (e: ChatStreamEvent) => void,
  ): void;
  abort(requestId: string): void;
  toolResult(
    requestId: string,
    callId: string,
    text: string,
    ok: boolean,
  ): void;
}

export interface TutorDeps {
  host: Host;
  chat: ChatStore;
  transport: ChatTransport;
  needModel(): void; // no model chosen yet: send the user to settings
  showChat?(): void;
  onQueueChange?(): void; // the list of waiting messages changed
}

export interface Tutor {
  // Send a message. If the tutor is already working, it waits in the queue and runs next.
  // `attach`: context only the model sees (e.g. a file the user @-mentioned), not the chat bubble.
  ask(text: string, attach?: string): Promise<void>;
  // Interrupt the current turn and answer this message right away. Anything queued still follows.
  steer(text: string, attach?: string): Promise<void>;
  queued(): readonly string[];
  unqueue(index: number): void;
  // Stop the current turn and clear the queue.
  stop(): void;
  answerConfirm(id: string, d: Decision): void;
  // Reply to an ask_user question card (an option's text or free text).
  answerQuestion(id: string, text: string): void;
}

// One running turn (the part of a Tutor that belongs to a single message).
type Turn = Pick<Tutor, "ask" | "stop" | "answerConfirm" | "answerQuestion">;

interface StreamResult {
  toolCalls: ToolCall[];
  error?: string;
  finish?: string | null;
}

type ToolRequest = (call: ToolCall, requestId: string) => void;

export function createTutor(deps: TutorDeps): Tutor {
  const allowedThisSession = new Set<string>();
  const queue: { text: string; attach?: string }[] = [];
  let active: Turn | undefined;

  // Run one message as its own turn. Each turn owns its state. A stopped turn may still receive
  // transport events, but it must never write into a new chat or clear a newer turn's busy flag.
  async function run(text: string, attach?: string): Promise<void> {
    const turn: Turn = createTurn(
      {
        ...deps,
        chat: {
          id: () => deps.chat.id?.() ?? "",
          entries: () => (active === turn ? deps.chat.entries() : []),
          history: () => deps.chat.history(),
          busy: () => deps.chat.busy(),
          setEntries: (entries) => {
            if (active === turn) deps.chat.setEntries(entries);
          },
          setHistory: (history) => {
            if (active === turn) deps.chat.setHistory(history);
          },
          setBusy: (busy) => {
            if (active === turn) deps.chat.setBusy(busy);
          },
        },
      },
      allowedThisSession,
    );
    active = turn;
    try {
      await turn.ask(text, attach);
    } finally {
      if (active === turn) active = undefined;
    }
  }

  // When a turn ends, start the next queued message (if nothing else has started meanwhile).
  async function drain(): Promise<void> {
    while (!deps.chat.busy() && queue.length) {
      if (!deps.host.settings().chat.model) {
        queue.length = 0;
        deps.onQueueChange?.();
        return deps.needModel();
      }
      const next = queue.shift()!;
      deps.onQueueChange?.();
      await run(next.text, next.attach);
    }
  }

  const tutor: Tutor = {
    async ask(text, attach) {
      if (!text.trim()) return;
      // Already working: line the message up to run when the current turn finishes.
      if (deps.chat.busy()) {
        queue.push({ text, attach });
        deps.onQueueChange?.();
        return;
      }
      await run(text, attach);
      await drain();
    },
    async steer(text, attach) {
      if (!text.trim()) return;
      if (!deps.chat.busy()) return tutor.ask(text, attach);
      // Redirect now: end the current turn (its progress is kept) and answer this message next.
      active?.stop();
      active = undefined;
      await run(text, attach);
      await drain();
    },
    queued: () => queue.map((q) => q.text),
    unqueue(index) {
      if (index < 0 || index >= queue.length) return;
      queue.splice(index, 1);
      deps.onQueueChange?.();
    },
    stop() {
      active?.stop();
      active = undefined;
      if (queue.length) {
        queue.length = 0;
        deps.onQueueChange?.();
      }
    },
    answerConfirm(id, decision) {
      active?.answerConfirm(id, decision);
    },
    answerQuestion(id, text) {
      active?.answerQuestion(id, text);
    },
  };
  return tutor;
}

function createTurn(deps: TutorDeps, allowedThisSession: Set<string>): Turn {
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

  // delegate: a read-only research helper with its own short conversation. Only its
  // summary goes back into this chat's history, so reading many files doesn't fill the
  // tutor's context. One level deep: the helper has no delegate tool, and anything
  // other than the read tools is refused.
  async function delegate(
    call: ToolCall,
  ): Promise<{ result: string; ok: boolean }> {
    let a: any = {};
    try {
      a = JSON.parse(call.function.arguments || "{}");
    } catch {
      return { ok: false, result: "Error: arguments were not valid JSON." };
    }
    const task = String(a.task ?? "").trim();
    if (!task) return { ok: false, result: "Error: task is required." };
    if (stopped) return { ok: false, result: "Stopped by the user." };
    const short = task.length > 70 ? task.slice(0, 67) + "…" : task;
    const rowId = uid();
    const setRow = (label: string, ok = true) =>
      patch(rowId, (e) => (e.role === "tool" ? { ...e, label, ok } : e));
    push({
      id: rowId,
      role: "tool",
      name: "delegate",
      label: `Researching: ${short}`,
      ok: true,
    });
    const files = await fileList(host);
    const messages: ChatMessage[] = [
      {
        role: "system",
        content: `${RESEARCHER_PROMPT}\n\nFiles (${files.length}${files.length > 200 ? ", first 200" : ""}):\n${files.slice(0, 200).join("\n")}`,
      },
      { role: "user", content: task },
    ];
    const tools = toolDefs().filter((t) => READ_ONLY.has(t.function.name));
    let summary = "";
    let reads = 0;
    for (let step = 0; step < RESEARCHER_STEPS && !stopped; step++) {
      let text = "";
      const res = await stream(
        messages,
        true,
        (t) => (text += t),
        undefined,
        tools,
      );
      if (stopped) return { ok: false, result: "Stopped by the user." };
      if (res.error) {
        setRow(`Researcher failed: ${short}`, false);
        return {
          ok: false,
          result: `Error: the researcher failed: ${res.error}`,
        };
      }
      messages.push({
        role: "assistant",
        content: text || null,
        ...(res.toolCalls.length ? { tool_calls: res.toolCalls } : {}),
      });
      if (!res.toolCalls.length) {
        summary = text;
        break;
      }
      for (const c of res.toolCalls) {
        reads++;
        const out = READ_ONLY.has(c.function.name)
          ? await runTool(host, c.function.name, c.function.arguments)
          : {
              ok: false,
              result: `Error: ${c.function.name} is not available to a researcher. It can only use read_file, search_code and list_files.`,
            };
        messages.push({
          role: "tool",
          tool_call_id: c.id,
          name: c.function.name,
          content: out.result,
        });
      }
    }
    if (!summary.trim() && !stopped) {
      // out of steps: ask for what it has so far
      messages.push({
        role: "user",
        content: "You are out of steps. Summarise what you found so far.",
      });
      let text = "";
      await stream(messages, false, (t) => (text += t));
      summary = text;
    }
    if (stopped) return { ok: false, result: "Stopped by the user." };
    setRow(`Researched: ${short} (${reads} read${reads === 1 ? "" : "s"})`);
    return {
      ok: true,
      result:
        summary.trim().slice(0, 6000) ||
        "The researcher found nothing to report.",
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
    const path = a.path
      ? resolvePath(host.folders(), String(a.path))
      : host.activePath() || "";
    const id = uid();
    let card: ChatEntry;
    const mcp = host.mcp?.describe(name);
    if (mcp) {
      card = {
        id,
        role: "confirm",
        tool: "mcp",
        title: `Use ${mcp.server}: ${mcp.title}?`,
        command: JSON.stringify(a, null, 2),
        reason: mcp.description.slice(0, 240),
        status: "pending",
      };
    } else if (name === "run_command") {
      const dir = commandDir(host.folders(), a.cwd);
      const f = dir ? folderOf(host.folders(), dir) : null;
      const where = !dir
        ? String(a.cwd)
        : f && f.path === dir
          ? f.name
          : r(dir);
      card = {
        id,
        role: "confirm",
        tool: "run_command",
        title: `Run a command in ${where}?`,
        command: String(a.command ?? ""),
        cwd: dir ?? undefined,
        reason: a.reason ? String(a.reason) : undefined,
        status: "pending",
      };
    } else if (name === "run_file") {
      let title = `Run ${r(path) || "the current file"}?`;
      let command = `run ${r(path)}`;
      try {
        // shown relative to the project so it reads like what you'd type
        const d = await host.describeRun(path);
        command = d.command.split(path).join(r(path));
        if (d.title) title = d.title;
      } catch {
        /* show the generic label */
      }
      if (stopped) return "denied";
      card = {
        id,
        role: "confirm",
        tool: "run_file",
        title,
        command,
        status: "pending",
      };
    } else {
      // the same reading of the lines as the edit itself, so an insert never shows as a replacement
      const { start, end, insert } = editRange(a);
      let before = "";
      try {
        if (!insert)
          before = (await host.readText(path))
            .split("\n")
            .slice(start - 1, end)
            .join("\n");
      } catch {
        /* new content only */
      }
      if (stopped) return "denied";
      const range = insert ? `before line ${start}` : `lines ${start}–${end}`;
      card = {
        id,
        role: "confirm",
        tool: "edit_file",
        title: `Edit ${r(path)} (${range})?`,
        before,
        after: String(a.new_text ?? ""),
        lang: host.languageOf(path),
        path,
        startLine: start,
        endLine: end,
        status: "pending",
      };
    }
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
    const useTools = s.chat.useTools;

    try {
      const provider = s.providers.find((p) => p.id === s.chat.providerId);
      // Claude and ChatGPT always support tools; the setting is only for weaker API models
      if (provider?.kind && provider.kind !== "openai")
        return await agentTurn(history, true);
      let step = 0;
      for (; step < MAX_STEPS && !stopped; step++) {
        const sys: ChatMessage = {
          role: "system",
          content: await systemPrompt(host, useTools),
        };
        const entryId = uid();
        let content = "";
        push({ id: entryId, role: "assistant", content: "", streaming: true });
        const { toolCalls, error, finish } = await stream(
          [sys, ...history],
          useTools,
          (t) => {
            content += t;
            patch(
              entryId,
              (e) =>
                ({
                  ...e,
                  content: useTools
                    ? content
                    : extractNoteTags(content).clean.replace(
                        /<note[\s\S]*$/,
                        "…",
                      ),
                }) as ChatEntry,
            );
          },
        );
        if (stopped) break;

        if (error) {
          patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
          if (!content) drop(entryId);
          // Some local models choke on tools: retry once without them.
          if (
            useTools &&
            step === 0 &&
            /tool|function/i.test(error) &&
            !content
          ) {
            push({
              id: uid(),
              role: "error",
              content: `This model rejected tool calls, so I'll answer without editor actions. (Turn off "Use tools" in Settings to skip this.)\n\n${error}`,
            });
            const res = await stream(
              [
                { role: "system", content: await systemPrompt(host, false) },
                ...history,
              ],
              false,
              (t) => {
                content += t;
              },
            );
            if (stopped) break;
            if (!res.error) await finishWithoutTools(content, history);
            else push({ id: uid(), role: "error", content: res.error });
            break;
          }
          push({ id: uid(), role: "error", content: error });
          break;
        }

        // Hit the token limit: say so rather than stopping silently.
        if (finish && /length|max_tokens/i.test(finish)) {
          patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
          if (!content.trim()) drop(entryId);
          else if (!useTools)
            await finishWithoutTools(content, history, entryId);
          else history.push({ role: "assistant", content });
          push({
            id: uid(),
            role: "notice",
            action: "continue",
            content: toolCalls.length
              ? `The reply hit the ${s.chat.maxTokens}-token limit while preparing an editor action, so the action was skipped.`
              : content.trim()
                ? `The reply was cut off at the ${s.chat.maxTokens}-token limit.`
                : `The model used the whole ${s.chat.maxTokens}-token limit before writing anything (models that "think" first do this). Raise the limit and try again.`,
          });
          break;
        }

        if (!useTools) {
          await finishWithoutTools(content, history, entryId);
          break;
        }

        patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
        if (!content.trim()) drop(entryId);
        history.push({
          role: "assistant",
          content: content || null,
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        });
        if (!toolCalls.length) break;

        for (const call of toolCalls) {
          const out = await runCall(call);
          history.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: out.result,
          });
        }
      }
      // Out of tool rounds with work still going: say so, rather than going quiet mid-task.
      if (step === MAX_STEPS && !stopped)
        push({
          id: uid(),
          role: "notice",
          action: "continue",
          limit: "steps",
          content: `I stopped after ${MAX_STEPS} rounds of editor actions without finishing. Choose Continue to let me carry on from here.`,
        });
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
    if (call.function.name === "delegate") return delegate(call);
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

  // Claude / ChatGPT subscriptions: the agent SDK runs the tool loop in the main process
  // and asks us to run each IDE tool as it goes, so one stream covers the whole turn.
  async function agentTurn(
    history: ChatMessage[],
    useTools: boolean,
  ): Promise<void> {
    const sys: ChatMessage = {
      role: "system",
      content: await systemPrompt(host, useTools),
    };
    let entryId = "";
    let content = "";
    const open = () => {
      entryId = uid();
      content = "";
      push({ id: entryId, role: "assistant", content: "", streaming: true });
    };
    const close = (calls?: ToolCall[]) => {
      patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
      if (!content.trim()) drop(entryId);
      if (content.trim() || calls)
        history.push({
          role: "assistant",
          content: content || null,
          ...(calls ? { tool_calls: calls } : {}),
        });
    };
    open();
    let queue = Promise.resolve();
    const { error } = await stream(
      [sys, ...history],
      useTools,
      (t) => {
        content = (content + t).replace(/^\s+/, "");
        patch(entryId, (e) => ({ ...e, content }) as ChatEntry);
      },
      (call, requestId) => {
        queue = queue.then(async () => {
          close([call]);
          // Always answer: the agent waits (up to an hour) for every call it made.
          let out: { result: string; ok: boolean };
          try {
            out = await runCall(call);
          } catch (e) {
            out = {
              ok: false,
              result: `Error: ${String((e as Error)?.message ?? e)}`,
            };
          }
          history.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: out.result,
          });
          transport.toolResult(requestId, call.id, out.result, out.ok);
          open();
        });
      },
    );
    await queue;
    if (stopped) return;
    close();
    if (error) push({ id: uid(), role: "error", content: error });
  }

  async function finishWithoutTools(
    content: string,
    history: ChatMessage[],
    entryId?: string,
  ) {
    const { clean, notes } = extractNoteTags(content);
    if (entryId)
      patch(
        entryId,
        (e) => ({ ...e, content: clean, streaming: false }) as ChatEntry,
      );
    else push({ id: uid(), role: "assistant", content: clean });
    history.push({ role: "assistant", content });
    for (const n of notes) {
      if (stopped) break;
      const path = resolvePath(
        host.folders(),
        n.attrs.path || host.activePath() || "",
      );
      if (!(await host.openFile(path, { focus: false }))) continue;
      const count = await host.lineCount(path);
      if (stopped) break;
      const start = Math.max(1, Math.min(count, +n.attrs.line || 1));
      const end = Math.max(start, Math.min(count, +n.attrs.end_line || start));
      const sug = /<suggestion>\n?([\s\S]*?)\n?<\/suggestion>/.exec(n.body);
      const kind = (
        NOTE_KINDS.includes(n.attrs.kind as NoteKind) ? n.attrs.kind : "hint"
      ) as NoteKind;
      addAnnotation(host.store, {
        path,
        startLine: start,
        endLine: end,
        kind,
        title: n.attrs.title || "Note",
        message: n.body
          .replace(/<suggestion>[\s\S]*?<\/suggestion>/, "")
          .trim(),
        suggestion: sug?.[1],
      });
      await host.openFile(path, {
        line: start,
        endLine: end + 8,
        focus: false,
      });
      push({
        id: uid(),
        role: "tool",
        name: "annotate_code",
        label: `Note on ${r(path)}:${start} — ${n.attrs.title || ""}`,
        ok: true,
        path,
        line: start,
      });
    }
  }

  return { ask, stop, answerConfirm, answerQuestion };
}
