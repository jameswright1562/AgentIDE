// The tutor chat: the conversation (kept per workspace), the sidebar webview that shows it, and
// the glue between them and the shared tutor loop in src/core/agent.ts.
import * as vscode from "vscode";
import { randomBytes } from "crypto";
import type { ChatMessage, ChatStreamEvent } from "../../src/shared/types";
import {
  createTutor,
  type ChatStore,
  type ChatTransport,
  type Tutor,
} from "../../src/core/agent";
import {
  MAX_CHATS,
  chatMarkdown,
  chatMeta,
  chatTitle,
  settle,
  settleHistory,
  withSnapshot,
} from "../../src/core/chats";
import { rel, resolvePath } from "../../src/core/paths";
import {
  uid,
  type ChatEntry,
  type ChatMeta,
  type ChatSession,
} from "../../src/core/types";
import { abortChat, streamChatTo } from "../../src/main/chat-stream";
import { toolResult } from "../../src/main/mcp-bridge";
import type { VsHost } from "./host";
import { clip, log } from "../../src/core/log";
import type { FromWebview, ToWebview, UsageInfo, ViewState } from "./protocol";
import { modelLabel, needsKey, type SettingsStore } from "./settings";
import { COMMANDS, executeCommand } from "./commands";
import { expandMentions, fileMatches } from "./mentions";
import { fileList } from "../../src/core/context";

const CHATS = "agentide.chats";

// The right-hand side of an edit card's diff: the file as it would be, served from memory.
const PROPOSED = "agentide-proposed";
const proposals = new Map<string, string>();
export const proposedContent: vscode.TextDocumentContentProvider = {
  provideTextDocumentContent: (uri) => proposals.get(uri.query) ?? "",
};
function proposedUri(path: string, id: string, text: string): vscode.Uri {
  proposals.set(id, text);
  if (proposals.size > 20) proposals.delete(proposals.keys().next().value!);
  return vscode.Uri.from({ scheme: PROPOSED, path, query: id });
}
export const proposedScheme = PROPOSED;

// What the chat's status line says while a tool runs.
const ACTIVITY: Record<string, string> = {
  read_file: "Reading the code",
  search_code: "Searching the code",
  list_files: "Looking through the files",
  open_file: "Opening a file",
  annotate_code: "Pinning notes on your code",
  create_plan: "Writing a plan",
  complete_step: "Checking off a step",
  clear_notes: "Tidying up notes",
  create_file: "Creating a file",
  edit_file: "Editing your code",
  run_file: "Running your code",
  run_command: "Running a command",
  record_concept: "Noting what you learned",
  ask_user: "Waiting for your answer",
  delegate: "Researching the project",
  remember: "Saving a memory",
  recall: "Checking its memory",
};
export function activityFor(tool: string): string {
  const server = /^(?:mcp__)?(.+?)__/.exec(tool)?.[1]; // a connected MCP server's tool: <server>__<tool>
  return (
    ACTIVITY[tool] ?? `Using ${server ?? tool.replace(/_/g, " ")}`
  );
}

export class ChatController
  implements ChatStore, vscode.WebviewViewProvider, vscode.Disposable
{
  private _entries: ChatEntry[] = [];
  private _history: ChatMessage[] = [];
  private _busy = false;
  private activity: string | undefined; // the status line: "Thinking", "Reading the code"…
  private usage: UsageInfo | undefined;
  private changedAt: number | undefined; // when the open chat last changed since it was opened
  private chatId = uid();
  private sessions: ChatSession[] = [];
  private view: vscode.WebviewView | undefined;
  private postTimer: NodeJS.Timeout | undefined;
  private saveTimer: NodeJS.Timeout | undefined;
  private pendingDraft: string | undefined;
  private viewReady = false;
  ready = 0; // times the webview has said it is ready (tests)
  rendered: Extract<FromWebview, { type: "rendered" }> | undefined; // the last thing the webview reported drawing (tests)
  readonly tutor: Tutor;
  readonly onEntries = new vscode.EventEmitter<ChatEntry[]>();

  constructor(
    private ctx: vscode.ExtensionContext,
    private host: VsHost,
    private settings: SettingsStore,
  ) {
    const transport: ChatTransport = {
      start: (id, req, onEvent) => {
        log.debug(
          "chat",
          `request ${id}: ${req.providerId} · ${req.model} · ${req.messages.length} messages, ${req.tools?.length ?? 0} tools`,
        );
        // Watch the stream on its way through: usage feeds the ring, the rest goes to the log.
        this.setActivity("Thinking");
        const watch = (e: ChatStreamEvent) => {
          if (e.type === "usage") this.setUsage(e, req.model);
          else if (e.type === "delta") this.setActivity("Writing");
          else if (e.type === "tool_request") {
            this.setActivity(activityFor(e.call.function.name));
            log.debug(
              "tool",
              () =>
                `${e.call.function.name} ${clip(e.call.function.arguments, 200)}`,
            );
          } else if (e.type === "tool_calls") {
            this.setActivity(activityFor(e.toolCalls[0].function.name));
            log.debug(
              "tool",
              `model asked for ${e.toolCalls.map((c) => c.function.name).join(", ")}`,
            );
          } else if (e.type === "error")
            log.warn("chat", `request ${id} failed: ${clip(e.message, 400)}`);
          else if (e.type === "done")
            log.debug("chat", `request ${id} done (${e.finishReason})`);
          onEvent(e);
        };
        streamChatTo(
          settings.provider(req.providerId),
          id,
          req,
          watch,
          true,
        ).catch((e) =>
          watch({ type: "error", message: String(e?.message || e) }),
        );
      },
      abort: (id) => {
        log.debug("chat", `abort ${id}`);
        abortChat(id);
      },
      toolResult: (requestId, callId, text, ok) => {
        log.debug(
          "tool",
          `result ${ok ? "ok" : "failed"}, ${text.length} chars`,
        );
        toolResult(requestId, callId, text, ok);
      },
    };
    this.tutor = createTutor({
      host,
      chat: this,
      transport,
      needModel: () => void executeCommand(COMMANDS.chatPickModel),
      showChat: () => void executeCommand(COMMANDS.chatFocus),
      onQueueChange: () => {
        log.debug("chat", `queue: ${this.tutor.queued().length} waiting`);
        this.postState();
      },
    });
    this.loadSessions();
    ctx.subscriptions.push(settings.onDidChange.event(() => this.postState()));
    host.watch(ctx, () => this.postContext());
  }

  dispose(): void {
    this.tutor.stop();
    clearTimeout(this.postTimer);
    clearTimeout(this.saveTimer);
    this.onEntries.dispose();
    void this.flush();
  }

  // --- ChatStore: what the tutor loop reads and writes

  id = () => this.chatId;
  entries = () => this._entries;
  history = () => this._history;
  busy = () => this._busy;

  setEntries(entries: ChatEntry[]): void {
    this._entries = entries;
    this.changedAt = Date.now();
    this.onEntries.fire(entries);
    this.schedulePost();
    this.scheduleSave();
  }
  setHistory(history: ChatMessage[]): void {
    this._history = history;
    this.changedAt = Date.now();
    this.scheduleSave();
  }
  setBusy(busy: boolean): void {
    this._busy = busy;
    if (!busy) this.activity = undefined;
    this.schedulePost();
    this.scheduleSave();
  }

  // --- chats saved per workspace

  private loadSessions(): void {
    const saved = this.ctx.workspaceState.get<{
      chats?: ChatSession[];
      activeId?: string;
    }>(CHATS);
    this.sessions = Array.isArray(saved?.chats) ? saved!.chats : [];
    const latest = saved?.activeId
      ? this.sessions.find((c) => c.id === saved.activeId)
      : this.sessions[0];
    if (saved?.activeId) this.chatId = saved.activeId;
    if (latest) {
      this.chatId = latest.id;
      this._entries = settle(latest.entries);
      this._history = settleHistory(latest.history);
      this.usage = latest.usage;
    }
  }

  private snapshot(): void {
    this.sessions = withSnapshot(this.sessions, {
      id: this.chatId,
      entries: this._entries,
      history: this._history,
      busy: this._busy,
      usage: this.usage,
    });
  }

  // The chat list as the webview shows it: titles and times only. Cheap enough for every streaming
  // update, unlike a snapshot, which settles and compares the whole conversation.
  private sessionList(): ChatMeta[] {
    if (!this._entries.length) return chatMeta(this.sessions);
    const others = this.sessions.filter((c) => c.id !== this.chatId);
    const updatedAt =
      this.changedAt ??
      this.sessions.find((c) => c.id === this.chatId)?.updatedAt ??
      Date.now();
    return [
      { id: this.chatId, title: chatTitle(this._entries), updatedAt },
      ...chatMeta(others),
    ]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CHATS);
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), 600);
  }

  async flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.snapshot();
    await this.ctx.workspaceState.update(CHATS, {
      version: 1,
      chats: this.sessions,
      activeId: this.chatId,
    });
  }

  newChat(): void {
    this.tutor.stop();
    this.snapshot();
    this.chatId = uid();
    this._entries = [];
    this._history = [];
    this._busy = false;
    this.usage = undefined;
    this.changedAt = undefined;
    this.pendingDraft = undefined;
    this.postState();
    this.scheduleSave();
  }

  switchChat(id: string): void {
    const s = this.sessions.find((c) => c.id === id);
    if (!s || id === this.chatId || this._busy) return;
    this.snapshot();
    this.chatId = id;
    this._entries = settle(s.entries);
    this._history = settleHistory(s.history);
    this.usage = s.usage;
    this.changedAt = undefined;
    this.pendingDraft = undefined;
    this.postState();
    this.scheduleSave();
  }

  deleteChat(id: string): void {
    if (id === this.chatId) this.tutor.stop();
    this.sessions = this.sessions.filter((c) => c.id !== id);
    if (id === this.chatId) {
      this.chatId = uid();
      this._entries = [];
      this._history = [];
      this._busy = false;
      this.usage = undefined;
      this.changedAt = undefined;
      this.pendingDraft = undefined;
    }
    this.postState();
    this.scheduleSave();
    void this.flush();
  }

  async exportChat(): Promise<void> {
    if (!this._entries.length) return;
    const markdown = chatMarkdown(this._entries);
    const slug =
      chatTitle(this._entries)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "chat";
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    const uri = await vscode.window.showSaveDialog({
      title: "Export tutor chat",
      defaultUri: root
        ? vscode.Uri.joinPath(root, `CHAT-${slug}.md`)
        : undefined,
      filters: { Markdown: ["md"] },
    });
    if (uri) {
      await vscode.workspace.fs.writeFile(uri, Buffer.from(markdown, "utf8"));
      await vscode.window.showTextDocument(
        await vscode.workspace.openTextDocument(uri),
      );
    }
  }

  // --- the webview

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.viewReady = false;
    const dist = vscode.Uri.joinPath(this.ctx.extensionUri, "dist");
    view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    view.webview.html = this.html(view.webview, dist);
    view.webview.onDidReceiveMessage(
      (m: FromWebview) => this.onMessage(m),
      undefined,
      this.ctx.subscriptions,
    );
    view.onDidDispose(
      () => {
        if (this.view === view) {
          this.view = undefined;
          this.viewReady = false;
        }
      },
      undefined,
      this.ctx.subscriptions,
    );
  }

  private html(webview: vscode.Webview, dist: vscode.Uri): string {
    const nonce = randomBytes(16).toString("base64");
    const uri = (f: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(dist, f));
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri("codicon.css")}"><link rel="stylesheet" href="${uri("webview.css")}">
<title>AgentIDE Tutor</title></head><body><div id="app"></div><script nonce="${nonce}" src="${uri("webview.js")}"></script></body></html>`;
  }

  private post(m: ToWebview): void {
    void this.view?.webview.postMessage(m);
  }

  state(): ViewState {
    const s = this.settings.current;
    return {
      entries: this._entries,
      busy: this._busy,
      model: modelLabel(s),
      learning: { enabled: s.learning.enabled, language: s.learning.language },
      sessions: this.sessionList(),
      chatId: this.chatId,
      context: this.contextLabel(),
      needsKey: needsKey(s),
      queued: [...this.tutor.queued()],
      allowAll: !!s.chat.allowAllActions,
      reasoning: s.chat.reasoning ?? "default",
      usage: this.usage,
      activity: this._busy ? this.activity : undefined,
      connections: this.connections(),
    };
  }

  // MCP servers for the header's plug button: how many are connected, out of how many added.
  private connections: () => ViewState["connections"] = () => ({
    connected: 0,
    total: 0,
  });
  useConnections(
    count: () => ViewState["connections"],
    changed: vscode.Event<void>,
  ): void {
    this.connections = count;
    this.ctx.subscriptions.push(changed(() => this.postState()));
  }

  private contextLabel(): string {
    const at = this.host.cursor();
    if (!at) return "";
    const where = at.selected
      ? `${at.selected} chars selected`
      : `line ${at.line}`;
    return `${rel(this.host.folders(), at.path)} · ${where}`;
  }

  postState(): void {
    this.post({ type: "state", state: this.state() });
    if (this.pendingDraft !== undefined && this.viewReady)
      this.draft(this.pendingDraft);
  }

  private postContext(): void {
    this.post({ type: "context", context: this.contextLabel() });
  }
  // A model call finished and told us how many tokens it used: remember it and update the ring.
  private setUsage(
    e: Extract<ChatStreamEvent, { type: "usage" }>,
    model: string,
  ): void {
    const before = this.usage?.total;
    const spent = e.spent ?? { input: e.input, output: e.output };
    this.usage = {
      used: e.input + e.output,
      input: e.input,
      output: e.output,
      cached: e.cached,
      window: e.window,
      model,
      total: {
        input: (before?.input ?? 0) + spent.input,
        output: (before?.output ?? 0) + spent.output,
        cost:
          before?.cost !== undefined || spent.cost !== undefined
            ? (before?.cost ?? 0) + (spent.cost ?? 0)
            : undefined,
      },
    };
    this.scheduleSave(); // the ring comes back with the chat
    log.info(
      "usage",
      `${model}: ${e.input} in (${e.cached} cached), ${e.output} out` +
        (e.window
          ? `, ${Math.round(((e.input + e.output) / e.window) * 100)}% of ${e.window}`
          : ", context size unknown"),
    );
    this.postState();
  }

  private setActivity(activity: string): void {
    if (activity === this.activity) return;
    this.activity = activity;
    this.schedulePost();
  }

  // An edit card's Compare: the file now on the left, the file with the tutor's edit on the right.
  private async showDiff(id: string): Promise<void> {
    const card = this._entries.find((e) => e.id === id);
    if (card?.role !== "confirm" || !card.path || card.startLine === undefined)
      return;
    const lines = (await this.host.readText(card.path)).split("\n");
    const s = card.startLine;
    const e = card.endLine ?? s - 1;
    const after = (card.after ?? "").replace(/\n$/, "").split("\n");
    const proposed = [
      ...lines.slice(0, s - 1),
      ...after,
      ...lines.slice(Math.max(e, s - 1)),
    ].join("\n");
    const right = proposedUri(card.path, id, proposed);
    await executeCommand(
      COMMANDS.diff,
      vscode.Uri.file(card.path),
      right,
      `${card.path.split("/").pop()}: now ↔ with the tutor's edit`,
    );
  }

  // streaming sends many small updates: send the latest at most every 40 ms
  private schedulePost(): void {
    if (this.postTimer) return;
    this.postTimer = setTimeout(() => {
      this.postTimer = undefined;
      this.post({
        type: "entries",
        entries: this._entries,
        busy: this._busy,
        chatId: this.chatId,
        sessions: this.sessionList(),
        activity: this._busy ? this.activity : undefined,
      });
    }, 40);
  }

  // Put text in the chat box and move to it (used by "Ask about this" and "Make a plan").
  draft(text: string): void {
    this.pendingDraft = text;
    void executeCommand(COMMANDS.chatFocus);
    if (this.viewReady) {
      this.post({ type: "draft", text });
      this.post({ type: "focus" });
      this.pendingDraft = undefined;
    }
  }

  async ask(text: string): Promise<void> {
    if (!this._busy && text.trim() && !this.settings.current.chat.model) {
      // The webview has already cleared its composer. Keep the question while the model picker opens.
      this.draft(text);
      this.postState();
    }
    // only a message with an @ waits for its attachments to be read
    const attach = text.includes("@")
      ? await expandMentions(text, this.host)
      : undefined;
    return this.tutor.ask(text, attach);
  }

  private onMessage(m: FromWebview): void {
    switch (m.type) {
      case "ready":
        this.ready++;
        this.viewReady = true;
        return this.postState();
      case "rendered":
        this.rendered = m;
        return;
      case "ask":
        return void this.ask(m.text);
      case "steer":
        log.debug("chat", "steer: interrupting the current turn");
        return void expandMentions(m.text, this.host).then((attach) =>
          this.tutor.steer(m.text, attach),
        );
      case "diff":
        return void this.showDiff(m.id).catch((e) =>
          vscode.window.showErrorMessage(
            `Could not show the change: ${String(e?.message || e)}`,
          ),
        );
      case "files":
        return void fileList(this.host).then((files) =>
          this.post({
            type: "files",
            query: m.query,
            files: fileMatches(files, m.query),
          }),
        );
      case "unqueue":
        return this.tutor.unqueue(m.index);
      case "stop":
        return this.tutor.stop();
      case "answer":
        log.debug("chat", `approval card ${m.id}: ${m.decision}`);
        return this.tutor.answerConfirm(m.id, m.decision);
      case "answerQuestion":
        log.debug("chat", `question ${m.id} answered`);
        return this.tutor.answerQuestion(m.id, m.text);
      case "setReasoning":
        return void this.settings.setReasoning(m.level);
      case "newChat":
        return this.newChat();
      case "pickModel":
        return void executeCommand(COMMANDS.chatPickModel);
      case "switchChat":
        return this.switchChat(m.id);
      case "deleteChat":
        return this.deleteChat(m.id);
      case "exportChat":
        return void this.exportChat().catch((e) => {
          void vscode.window.showErrorMessage(
            `Could not export chat: ${String(e?.message || e)}`,
          );
        });
      case "copy":
        void vscode.env.clipboard.writeText(m.text).then(
          () => this.post({ type: "copied", id: m.id }),
          () => {
            void vscode.window.showErrorMessage(
              "Could not copy to the clipboard. Please try again.",
            );
          },
        );
        return;
      case "openRef": {
        const [, file, line] = /^(.*?)(?::(\d+))?$/.exec(m.ref) ?? [];
        return void this.host.openFile(resolvePath(this.host.folders(), file), {
          line: line ? +line : undefined,
        });
      }
      case "openFile":
        return void this.host.openFile(m.path, { line: m.line });
      case "openLink":
        if (/^https?:\/\//.test(m.href))
          void vscode.env.openExternal(vscode.Uri.parse(m.href));
        return;
      case "insert": {
        const ed = this.host.editorNow();
        if (ed) void ed.edit((b) => b.replace(ed.selection, m.code));
        return;
      }
      case "setKey":
        return void executeCommand(COMMANDS.setApiKey);
      case "openSettings":
        return void executeCommand(COMMANDS.openSettings, "agentide");
      case "applyTheme":
        return void executeCommand(COMMANDS.themeApply);
      case "openConnections":
        return void executeCommand(COMMANDS.connections);
    }
  }
}
