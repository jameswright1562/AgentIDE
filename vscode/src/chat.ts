// The tutor chat: the conversation (kept per workspace), the sidebar webview that shows it, and
// the glue between them and the shared tutor loop in src/core/agent.ts.
import * as vscode from "vscode";
import { randomBytes } from "crypto";
import type { ChatMessage, ChatStreamEvent } from "../../src/shared/types";
import { createTutor, type ChatStore, type Tutor } from "../../src/core/agent";
import {
  MAX_CHATS,
  chatMeta,
  chatTitle,
  settle,
  settleHistory,
  withSnapshot,
} from "../../src/core/chats";
import { rel } from "../../src/core/paths";
import {
  uid,
  type ChatEntry,
  type ChatMeta,
  type ChatSession,
} from "../../src/core/types";
import type { VsHost } from "./host";
import { log } from "../../src/core/log";
import type { FromWebview, ToWebview, UsageInfo, ViewState } from "./protocol";
import { modelLabel, needsKey, type SettingsStore } from "./settings";
import { COMMANDS, executeCommand } from "./commands";
import { expandMentions } from "./mentions";
import { saveChatAsMarkdown } from "./chat/editor";
import { handleMessage, type MessageTarget } from "./chat/messages";
import { chatTransport, nextUsage } from "./chat/transport";

// The edit card's diff provider and the tools' status wording live in ./chat/;
// the extension still imports them from here.
export { proposedContent, proposedScheme } from "./chat/editor";
export { activityFor } from "./chat/transport";

const CHATS = "agentide.chats";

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
  private readonly target: MessageTarget; // what the webview's messages can reach

  constructor(
    private ctx: vscode.ExtensionContext,
    private host: VsHost,
    private settings: SettingsStore,
  ) {
    const transport = chatTransport(settings, {
      setActivity: (activity) => this.setActivity(activity),
      setUsage: (e, model) => this.setUsage(e, model),
    });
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
    this.target = {
      host,
      settings,
      tutor: this.tutor,
      entries: () => this._entries,
      post: (m) => this.post(m),
      onReady: () => {
        this.ready++;
        this.viewReady = true;
        this.postState();
      },
      onRendered: (m) => {
        this.rendered = m;
      },
      ask: (text) => this.ask(text),
      newChat: () => this.newChat(),
      switchChat: (id) => this.switchChat(id),
      deleteChat: (id) => this.deleteChat(id),
      exportChat: () => this.exportChat(),
    };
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
    return saveChatAsMarkdown(this._entries);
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
    this.usage = nextUsage(this.usage, e, model);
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
    handleMessage(this.target, m);
  }
}
