// The page's foundations: the VS Code webview API, small HTML helpers, the static markup inside #app
// with handles to its elements, and the state every other module shares.
import type { FromWebview, ViewState } from "../../src/protocol";

// ---------- the VS Code API ----------

interface SavedState {
  drafts: Record<string, string>;
}
declare function acquireVsCodeApi(): {
  postMessage(m: FromWebview): void;
  getState(): SavedState | undefined;
  setState(state: SavedState): void;
};
export const vscode = acquireVsCodeApi();
export const send = (m: FromWebview) => vscode.postMessage(m);

// ---------- HTML helpers ----------

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const icon = (name: string) =>
  `<i class="codicon codicon-${name}" aria-hidden="true"></i>`;
export const brandMark = `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M24 22 14 32l10 10m16-20 10 10-10 10" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="m32 20 2.6 7.4 7.4 2.6-7.4 2.6-2.6 7.4-2.6-7.4-7.4-2.6 7.4-2.6z" fill="currentColor"/></svg>`;

export function flash(el: HTMLElement, text: string): void {
  const old = el.innerHTML;
  el.textContent = text;
  setTimeout(() => (el.innerHTML = old), 1200);
}

// ---------- the page ----------

const app = document.getElementById("app")!;
app.innerHTML = `
<div class="chat">
  <div class="header">
    <div class="brand-row">
      <span class="brand-logo">${brandMark}</span>
      <div class="brand-copy"><span class="brand-name">AgentIDE<span class="brand-dot">.</span></span><span class="title">Your coding companion</span></div>
      <span class="activity" data-state="ready" role="status"><span class="activity-dot" aria-hidden="true"></span><span class="activity-label">Ready</span></span>
    </div>
    <div class="toolbar">
    <button class="pill" title="Switch the tutor's model">${icon("sparkle")}<span class="pill-text"></span>${icon("chevron-down")}</button>
    <select class="reasoning" title="Reasoning effort: how hard the model thinks before answering" aria-label="Reasoning effort"><option value="default">Auto</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
    <span class="usage" tabindex="0" role="img" aria-label="Context usage" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><circle class="ring-track" cx="12" cy="12" r="9" fill="none" stroke-width="3"/><circle class="ring-fill" cx="12" cy="12" r="9" fill="none" stroke-width="3" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90 12 12)"/></svg><span class="usage-tip" role="tooltip"></span></span>
    <button class="icon connections" data-act="connections" title="Connections: Figma, Jira and other MCP servers" aria-label="Connections">${icon("plug")}<span class="badge" hidden></span></button>
    <button class="icon" data-act="find" title="Find in chat (Ctrl+F)" aria-label="Find in chat" aria-expanded="false">${icon("search")}</button>
    <button class="icon" data-act="export" title="Export chat as Markdown" aria-label="Export chat as Markdown">${icon("export")}</button>
    <div class="history"><button class="icon" data-act="history" title="Past chats" aria-label="Past chats" aria-expanded="false">${icon("history")}</button><div class="menu" hidden>
      <div class="menu-head">Chats in this workspace</div><input class="history-query" type="search" aria-label="Filter past chats" placeholder="Filter chats…"><div class="history-items"></div>
    </div></div>
    <button class="icon" data-act="new" title="New chat" aria-label="New chat">${icon("add")}</button>
    <button class="icon" data-act="settings" title="Settings" aria-label="Settings">${icon("gear")}</button>
    </div>
  </div>
  <div class="find-bar" hidden>
    <input class="find-query" type="search" aria-label="Find in chat" placeholder="Find in chat…">
    <span class="find-count" role="status"></span>
    <button class="icon" data-act="find-prev" title="Previous match" aria-label="Previous match">${icon("chevron-up")}</button>
    <button class="icon" data-act="find-next" title="Next match" aria-label="Next match">${icon("chevron-down")}</button>
    <button class="icon" data-act="find-close" title="Close search" aria-label="Close search">${icon("close")}</button>
  </div>
  <div class="banner" hidden>${icon("key")}<span>This provider needs an API key.</span><button data-act="setKey">Set API key</button></div>
  <div class="list" tabindex="-1" role="region" aria-label="Conversation"></div>
  <button class="latest btn small" data-act="latest" hidden>${icon("arrow-down")} Jump to latest</button>
  <div class="footer">
    <div class="quick-actions"><button class="btn small" data-prompt="Explain this file">${icon("code")} Explain file</button><button class="btn small" data-prompt="Make a step-by-step plan for: ">${icon("list-tree")} Make a plan</button><button class="btn small" data-prompt="Check my changes in this file and leave notes on any bugs.">${icon("check-all")} Check work</button></div>
    <div class="context"></div>
    <div class="queue" hidden role="list" aria-label="Queued messages"></div>
    <div class="mention-menu" role="listbox" aria-label="Attach to your message" hidden></div>
    <div class="input">
      <textarea rows="1" aria-label="Ask the tutor"></textarea>
      <button class="send" data-act="send" title="Send" aria-label="Send" disabled>${icon("arrow-up")}</button>
      <button class="send steer" data-act="steer" title="Send now: interrupt the tutor and answer this (⌘/Ctrl+Enter)" aria-label="Send now" hidden disabled>${icon("zap")}</button>
      <button class="send stop" data-act="stop" title="Stop (also clears the queue)" aria-label="Stop" hidden>${icon("debug-stop")}</button>
    </div>
    <div class="composer-status" role="status"></div>
  </div>
</div>`;

export const $ = <T extends HTMLElement>(sel: string) => app.querySelector<T>(sel)!;
export const list = $(".list");
export const input = $<HTMLTextAreaElement>("textarea");
export const menu = $(".menu");
export const findBar = $(".find-bar");
export const query = $<HTMLInputElement>(".find-query");
export const historyQuery = $<HTMLInputElement>(".history-query");
export const drafts = Object.assign(
  Object.create(null) as Record<string, string>,
  vscode.getState()?.drafts ?? {},
);

// ---------- shared state ----------

// The values that change live on one object, because an imported `let` can't be reassigned by the
// modules that import it.
export const ui = {
  state: null as ViewState | null, // the latest state the extension sent
  busy: false, // the tutor is working
  stick: true, // the list follows the newest message
  currentMatch: "", // the entry the find bar is on
};

export const copies = new Map<string, HTMLElement>();
// What each entry was drawn from. A streaming reply ("live") is updated in place as it grows.
export const rendered = new Map<
  string,
  { json: string; el: HTMLElement; live?: string }
>();

export function updateLatest(): void {
  $(".latest").hidden = ui.stick || !rendered.size;
}
list.addEventListener("scroll", () => {
  ui.stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  updateLatest();
});
