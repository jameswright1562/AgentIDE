import "./webview.css";

import type { FromWebview, ToWebview, ViewState } from "../src/protocol";

import type { ChatEntry } from "../../src/core/types";
// The tutor chat inside the sidebar webview. Plain DOM: the extension sends the conversation, this
// draws it (Markdown, tool rows, OK cards) and sends back what the user does.
import MarkdownIt from "markdown-it";
import type { Reasoning } from "../../src/shared/types";

interface SavedState {
  drafts: Record<string, string>;
}
declare function acquireVsCodeApi(): {
  postMessage(m: FromWebview): void;
  getState(): SavedState | undefined;
  setState(state: SavedState): void;
};
const vscode = acquireVsCodeApi();
const send = (m: FromWebview) => vscode.postMessage(m);

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const icon = (name: string) =>
  `<i class="codicon codicon-${name}" aria-hidden="true"></i>`;
const brandMark = `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M24 22 14 32l10 10m16-20 10 10-10 10" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="m32 20 2.6 7.4 7.4 2.6-7.4 2.6-2.6 7.4-2.6-7.4-7.4-2.6 7.4-2.6z" fill="currentColor"/></svg>`;

// ---------- Markdown ----------

const FILE_REF = /^([\w./@()+~ -]+\.[A-Za-z0-9]{1,12})(?::(\d+))?$/;
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

md.renderer.rules.fence = (tokens, i) => {
  const t = tokens[i];
  const lang = t.info.trim().split(/\s+/)[0];
  return codeBlock(t.content.replace(/\n$/, ""), lang, true);
};
md.renderer.rules.code_inline = (tokens, i) => {
  const raw = tokens[i].content;
  return FILE_REF.test(raw)
    ? `<code class="file-ref" data-ref="${esc(raw)}" role="link" tabindex="0">${esc(raw)}</code>`
    : `<code>${esc(raw)}</code>`;
};
const linkOpen =
  md.renderer.rules.link_open ||
  ((t, i, o, _e, self) => self.renderToken(t, i, o));
md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
  tokens[i].attrSet("rel", "noreferrer");
  return linkOpen(tokens, i, opts, env, self);
};

function codeBlock(code: string, lang: string, actions: boolean): string {
  const bar = actions
    ? `<div class="codeblock-bar"><span class="lang">${esc(lang || "text")}</span><span class="sp"></span>` +
      `<button data-act="insert" title="Insert at cursor">${icon("insert")} Insert</button><button data-act="copy" title="Copy">${icon("copy")} Copy</button></div>`
    : "";
  return `<div class="codeblock">${bar}<pre><code>${esc(code)}</code></pre></div>`;
}

const markdown = (text: string) => `<div class="md">${md.render(text)}</div>`;

// ---------- streamed text ----------

// A streaming reply fades in word by word. Each update re-renders its Markdown, so for every update
// we note how much text there was and when; only words from the last FADE_MS get a fade, and a
// negative delay resumes it where it was, so earlier words never flicker or restart.
const FADE_MS = 380;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const streams = new Map<string, { len: number; at: number }[]>();

function fadeIn(box: HTMLElement, id: string, streaming: boolean): void {
  let marks = streams.get(id);
  if (!marks) {
    if (!streaming) return; // a finished reply, e.g. from history: no animation
    streams.set(id, (marks = []));
  }
  if (!streaming) setTimeout(() => streams.delete(id), FADE_MS);
  // the text to animate, without the code blocks' toolbars
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement?.closest(".codeblock-bar")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  let total = 0;
  while (walker.nextNode()) {
    nodes.push(walker.currentNode as Text);
    total += (walker.currentNode as Text).length;
  }
  const now = performance.now();
  if (!marks.length || total > marks[marks.length - 1].len)
    marks.push({ len: total, at: now });
  // forget updates that have finished fading, keeping the newest of them as the settled base
  while (marks.length > 1 && now - marks[1].at > FADE_MS) marks.shift();
  if (reduceMotion.matches) return;
  const settled = now - marks[0].at > FADE_MS ? marks[0].len : 0;
  const arrived = (offset: number) =>
    (marks!.find((m) => m.len > offset) ?? marks![marks!.length - 1]).at;
  let offset = 0;
  for (const node of nodes) {
    const start = offset;
    offset += node.length;
    if (offset <= settled) continue;
    const keep = Math.max(0, settled - start);
    const frag = document.createDocumentFragment();
    if (keep) frag.append(node.data.slice(0, keep));
    for (const w of node.data.slice(keep).matchAll(/\S+\s*|\s+/g)) {
      const span = document.createElement("span");
      span.className = "fresh";
      span.textContent = w[0];
      const age = now - arrived(start + keep + w.index!);
      span.style.animationDelay = `${-Math.min(age, FADE_MS)}ms`;
      frag.append(span);
    }
    node.replaceWith(frag);
  }
}

// The body of a reply: its Markdown, or "thinking" dots until the first words arrive.
function replyBody(e: Extract<ChatEntry, { role: "assistant" }>): Node {
  if (!e.content) {
    if (!e.streaming) return document.createTextNode("");
    const t = document.createElement("div");
    t.className = "typing";
    t.setAttribute("role", "status");
    t.setAttribute("aria-label", "Tutor is thinking");
    t.innerHTML = `<i></i><i></i><i></i><span class="shimmer">${esc(state?.activity || "Thinking")}…</span>`;
    return t;
  }
  const box = document.createElement("div");
  box.className = "md";
  box.innerHTML = md.render(e.content);
  fadeIn(box, e.id, !!e.streaming);
  return box;
}

// @file:… @selection @errors @terminal in a sent message, shown as chips
const withMentions = (html: string) =>
  html.replace(
    /(^|\s)@(file:\S+|selection|errors|problems|terminal)(?=$|[\s.,;:!?)])/g,
    '$1<span class="mention">@$2</span>',
  );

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

const $ = <T extends HTMLElement>(sel: string) => app.querySelector<T>(sel)!;
const list = $(".list");
const input = $<HTMLTextAreaElement>("textarea");
const menu = $(".menu");
const findBar = $(".find-bar");
const query = $<HTMLInputElement>(".find-query");
const historyQuery = $<HTMLInputElement>(".history-query");
const drafts = Object.assign(
  Object.create(null) as Record<string, string>,
  vscode.getState()?.drafts ?? {},
);

let state: ViewState | null = null;
let busy = false;
let stick = true;
let currentMatch = "";
let copyId = 0;
const copies = new Map<string, HTMLElement>();
// What each entry was drawn from. A streaming reply ("live") is updated in place as it grows.
const rendered = new Map<
  string,
  { json: string; el: HTMLElement; live?: string }
>();

// ---------- entries ----------

const SUGGESTIONS_LEARN = (lang: string) => [
  {
    icon: "lightbulb",
    title: "Understand a concept",
    detail: "Make the unfamiliar click",
    prompt: `What's the difference between let and var in ${lang}?`,
  },
  {
    icon: "debug",
    title: "Work through a bug",
    detail: "Find the why, not just the fix",
    prompt: "Why does my code not compile? Show me where to fix it.",
  },
  {
    icon: "check-all",
    title: "Review my exercises",
    detail: "A fresh pair of eyes on your code",
    prompt: "Check my exercises in this file",
  },
  {
    icon: "mortar-board",
    title: "Learn something new",
    detail: `Take the next step with ${lang}`,
    prompt: `Give me my next ${lang} lesson`,
  },
];
const SUGGESTIONS = [
  {
    icon: "code",
    title: "Explain this file",
    detail: "See how the pieces fit together",
    prompt: "Explain this file",
  },
  {
    icon: "debug",
    title: "Find a bug",
    detail: "Get notes right where they matter",
    prompt: "Find bugs in this file and leave notes",
  },
  {
    icon: "beaker",
    title: "Write unit tests",
    detail: "Build a little more confidence",
    prompt: "Write unit tests for this file",
  },
  {
    icon: "wand",
    title: "Refine my code",
    detail: "Find a clearer way to write it",
    prompt: "How can I make this code more idiomatic?",
  },
];

function empty(): HTMLElement {
  const learning = state?.learning;
  const el = document.createElement("div");
  el.className = "empty";
  const tips = learning?.enabled
    ? SUGGESTIONS_LEARN(learning.language)
    : SUGGESTIONS;
  el.innerHTML = `<div class="logo">${brandMark}</div><div class="eyebrow">A little guidance. A lot of possibility.</div><h3>${learning?.enabled ? `Your ${esc(learning.language)} tutor` : "AI assistant"}</h3>
<p>Think it through. Build it together.<br>Guidance in your chat. Notes in your code.</p>
<div class="suggestions">${tips.map((t) => `<button data-ask="${esc(t.prompt)}"><span class="suggestion-icon">${icon(t.icon)}</span><span class="suggestion-copy"><strong>${esc(t.title)}</strong><span>${esc(t.detail)}</span></span>${icon("arrow-up-right")}</button>`).join("")}</div>
<button class="theme-link" data-act="theme">${icon("color-mode")} Try the AgentIDE Midnight theme ${icon("arrow-right")}</button>`;
  return el;
}

function build(e: ChatEntry): HTMLElement {
  const el = document.createElement("div");
  switch (e.role) {
    case "user":
      el.className = "msg user";
      el.innerHTML = `<div class="message-heading user-heading">You</div><div class="bubble">${withMentions(esc(e.content))}</div>${e.context ? `<div class="msg-ctx">@ ${esc(e.context)}</div>` : ""}`;
      break;
    case "assistant":
      el.className = "msg assistant" + (e.streaming ? " streaming" : "");
      el.innerHTML = `<div class="message-heading"><span class="assistant-avatar">${brandMark}</span>AgentIDE<span class="message-badge">${state?.learning.enabled ? "TUTOR" : "ASSISTANT"}</span></div>`;
      el.append(replyBody(e));
      if (e.content && !e.streaming) {
        el.dataset.entry = e.id;
        el.insertAdjacentHTML(
          "beforeend",
          `<div class="message-actions"><button class="btn small" data-act="copyReply" title="Copy reply as Markdown">${icon("copy")} Copy reply</button></div>`,
        );
      }
      break;
    case "tool": {
      const ic =
        e.name === "annotate_code"
          ? "comment"
          : e.name.includes("__")
            ? "plug" // a connected MCP server's tool
            : e.name.includes("file")
              ? "file"
              : "tools";
      const row = document.createElement("button");
      row.className = `msg tool${e.ok ? "" : " failed"}`;
      row.innerHTML = `${icon(ic)}<span>${esc(e.label)}</span>`;
      if (e.path) {
        row.dataset.path = e.path;
        if (e.line) row.dataset.line = String(e.line);
      } else row.setAttribute("disabled", "");
      return row;
    }
    case "error":
      el.className = "msg error";
      el.innerHTML = `${icon("warning")}<div>${markdown(e.content)}${/HTTP 401|api key|unauthor/i.test(e.content) ? '<button class="btn small" data-act="setKey">Check your API key</button>' : ""}</div>`;
      break;
    case "notice":
      el.className = "msg notice";
      el.innerHTML = `${icon("debug-disconnect")}<div><p>${esc(e.content)}</p><div class="actions"><button class="btn small primary" data-ask="Continue exactly where you stopped."${busy ? " disabled" : ""}>Continue</button>${e.limit === "steps" ? "" : '<button class="btn small" data-act="settings">Raise the limit</button>'}</div></div>`;
      break;
    case "confirm": {
      const mcp = e.tool === "mcp";
      const run = e.tool === "run_file" || e.tool === "run_command" || mcp;
      el.className = "msg confirm" + (e.status === "pending" ? " pending" : "");
      const why = e.reason ? `<div class="reason">${esc(e.reason)}</div>` : "";
      const where = e.cwd ? `<div class="cwd">in ${esc(e.cwd)}</div>` : "";
      const body = run
        ? why + codeBlock(e.command || "", mcp ? "json" : "shell", false) + where
        : `<div class="diff">${e.before ? codeBlock(e.before, e.lang || "", false) + '<div class="arrow">becomes</div>' : ""}${codeBlock(e.after || "", e.lang || "", false)}</div>`;
      const foot =
        e.status === "pending"
          ? `<div class="actions"><button class="btn small primary" data-answer="approved">${mcp ? "Allow" : run ? "Run" : "Apply edit"}</button>${e.tool === "edit_file" && e.path ? `<button class="btn small" data-act="diff" title="Open the change side by side in VS Code's diff view">${icon("diff")} Compare</button>` : ""}${e.tool === "run_command" ? "" : '<button class="btn small" data-answer="session">Always allow until restart</button>'}<button class="btn small" data-answer="denied">Skip</button></div>`
          : `<div class="status">${e.status === "denied" ? "Skipped" : e.status === "session" ? "Allowed until restart" : "Allowed"}</div>`;
      el.dataset.id = e.id;
      el.innerHTML = `<div class="confirm-title">${icon(mcp ? "plug" : run ? "play" : "edit")} ${esc(e.title)}</div>${body}${foot}`;
      break;
    }
    case "question": {
      // reuses the OK card's look; the answer goes back through [data-option] / the text box
      el.className =
        "msg confirm question" + (e.status === "pending" ? " pending" : "");
      el.dataset.id = e.id;
      const choices =
        e.status === "pending" && e.options?.length
          ? `<div class="actions">${e.options.map((o) => `<button class="btn small" data-option="${esc(o)}">${esc(o)}</button>`).join("")}</div>`
          : "";
      const foot =
        e.status === "pending"
          ? `${choices}<div class="question-answer"><input class="question-input" type="text" aria-label="Your answer" placeholder="Or type your own answer…"><button class="btn small primary" data-act="answerQuestion">Answer</button></div>`
          : `<div class="status">${e.answer ? `You answered: ${esc(e.answer)}` : "No answer"}</div>`;
      el.innerHTML = `<div class="confirm-title">${icon("question")} ${esc(e.question)}</div>${foot}`;
      break;
    }
  }
  return el;
}

function renderEntries(entries: ChatEntry[]): void {
  const seen = new Set<string>();
  let prev: Element | null = null;
  if (entries.length) list.querySelector(".empty")?.remove();
  for (const e of entries) {
    seen.add(e.id);
    let cur = rendered.get(e.id);
    const live = e.role === "assistant" && e.streaming ? e : undefined;
    if (cur?.live !== undefined && live) {
      // still streaming: swap in the new text only (no full rebuild, the fade carries on)
      const label = cur.el.querySelector(".typing .shimmer");
      if (label && label.textContent !== `${state?.activity || "Thinking"}…`)
        label.textContent = `${state?.activity || "Thinking"}…`;
      if (cur.live !== live.content) {
        cur.el
          .querySelector(":scope > .md, :scope > .typing")
          ?.replaceWith(replyBody(live));
        if (!cur.el.querySelector(":scope > .md, :scope > .typing"))
          cur.el.append(replyBody(live));
        cur.live = live.content;
      }
    } else {
      const json = live ? "" : JSON.stringify(e) + busy;
      if (!cur || live || cur.json !== json) {
        const el = build(e);
        if (!cur) {
          el.classList.add("arriving");
          el.addEventListener("animationend", (ev) => {
            if (ev.target === el) el.classList.remove("arriving");
          });
        }
        if (cur) cur.el.replaceWith(el);
        cur = { json, el, live: live?.content };
        rendered.set(e.id, cur);
      }
    }
    if (cur.el.previousElementSibling !== prev || !cur.el.parentElement)
      list.insertBefore(cur.el, prev ? prev.nextSibling : list.firstChild);
    prev = cur.el;
  }
  for (const [id, r] of rendered)
    if (!seen.has(id)) (r.el.remove(), rendered.delete(id));
  showWorking(entries);
  if (!entries.length && !list.querySelector(".empty"))
    list.appendChild(empty());
  $('[data-act="export"]').toggleAttribute("disabled", !entries.length);
  const pending = entries.some(
    (e) => e.role === "confirm" && e.status === "pending",
  );
  const asking = entries.some(
    (e) => e.role === "question" && e.status === "pending",
  );
  const activity = pending || asking ? "approval" : busy ? "thinking" : "ready";
  $(".activity").dataset.state = activity;
  const activityLabel = asking
    ? "Your answer"
    : pending
      ? "Your approval"
      : busy
        ? "Thinking"
        : "Ready";
  if ($(".activity-label").textContent !== activityLabel)
    $(".activity-label").textContent = activityLabel;
  const status = asking
    ? "Waiting for your answer"
    : pending
      ? "Waiting for your approval"
      : busy
        ? "Tutor is working… Enter queues your message · ⌘/Ctrl+Enter sends it now"
        : "Enter to send · Shift+Enter for a new line";
  $(".composer-status").textContent =
    status + (state?.allowAll ? " · Auto-approving all actions" : "");
  if (query.value.trim()) findMatches();
  if (stick && entries.length) list.scrollTop = list.scrollHeight;
  updateLatest();
  report();
}

// While the tutor works between replies (running a tool, waiting for the model), a status row at the
// end of the chat says what it is doing. Kept as one element so its shimmer runs on smoothly.
function showWorking(entries: ChatEntry[]): void {
  const last = entries[entries.length - 1];
  const waiting = entries.some(
    (e) =>
      (e.role === "confirm" || e.role === "question") && e.status === "pending",
  );
  const show =
    busy && !waiting && !(last?.role === "assistant" && last.streaming);
  let row = list.querySelector<HTMLElement>(":scope > .working");
  if (!show) return void row?.remove();
  if (!row) {
    row = document.createElement("div");
    row.className = "working";
    row.setAttribute("role", "status");
    row.innerHTML = `<span class="working-mark" aria-hidden="true">${brandMark}</span><span class="shimmer"></span>`;
  }
  if (row !== list.lastElementChild) list.append(row);
  const label = `${state?.activity || "Working"}…`;
  const text = row.querySelector(".shimmer")!;
  if (text.textContent !== label) text.textContent = label;
}

// Tells the extension what the page drew (the integration tests read it): straight away, then at most
// every 80 ms while text streams, using textContent so it never forces a layout of the whole chat.
let reportTimer = 0;
let reportDue = false;
function report(): void {
  if (reportTimer) return void (reportDue = true);
  send({
    type: "rendered",
    messages: list.querySelectorAll(".msg").length,
    confirmButtons: list.querySelectorAll("[data-answer]").length,
    codeBlocks: list.querySelectorAll(".codeblock").length,
    text: (list.textContent ?? "").replace(/\s+/g, " ").slice(-400),
  });
  reportTimer = window.setTimeout(() => {
    reportTimer = 0;
    if (reportDue) {
      reportDue = false;
      report();
    }
  }, 80);
}

function setBusy(b: boolean): void {
  if (b === busy && state) return updateSend();
  busy = b;
  $(".chat").classList.toggle("is-busy", b);
  // while the tutor works, Send queues the message and Steer interrupts with it
  const sendBtn = $<HTMLButtonElement>('[data-act="send"]');
  sendBtn.title = b ? "Queue this message (Enter)" : "Send";
  sendBtn.setAttribute("aria-label", b ? "Queue message" : "Send");
  $('[data-act="steer"]').hidden = !b;
  $('[data-act="stop"]').hidden = !b;
  updateSend();
  renderMenu();
}

function updateSend(): void {
  const none = !state || !input.value.trim();
  $<HTMLButtonElement>('[data-act="send"]').disabled = none;
  $<HTMLButtonElement>('[data-act="steer"]').disabled = none;
}

function renderQueue(): void {
  const queued = state?.queued ?? [];
  const box = $(".queue");
  box.hidden = !queued.length;
  box.innerHTML = queued
    .map(
      (t, i) =>
        `<div class="queued" role="listitem">${icon("clock")}<span class="queued-text" title="${esc(t)}">${esc(t)}</span><button class="icon" data-act="unqueue" data-index="${i}" title="Remove from the queue" aria-label="Remove queued message: ${esc(t)}">${icon("close")}</button></div>`,
    )
    .join("");
}

function saveDraft(): void {
  if (!state) return;
  delete drafts[state.chatId];
  if (input.value) drafts[state.chatId] = input.value;
  // Empty chats are not in session metadata yet. Keep their drafts too, with a fixed limit.
  for (const id of Object.keys(drafts).slice(0, -50)) delete drafts[id];
  vscode.setState({ drafts });
}

function closeMenu(): void {
  menu.hidden = true;
  $('[data-act="history"]').setAttribute("aria-expanded", "false");
}

function toggleFind(open: boolean): void {
  findBar.hidden = !open;
  $('[data-act="find"]').setAttribute("aria-expanded", String(open));
  if (open) {
    query.focus();
    query.select();
  } else {
    query.value = "";
    currentMatch = "";
    input.focus();
  }
  findMatches();
}

function findMatches(move = 0, reveal = false): void {
  const text = query.value.trim().toLocaleLowerCase();
  const matches: { id: string; el: HTMLElement }[] = [];
  for (const [id, r] of rendered) {
    const entry = state?.entries.find((e) => e.id === id);
    const content =
      entry &&
      ("content" in entry
        ? entry.content
        : entry.role === "tool"
          ? entry.label
          : entry.role === "question"
            ? entry.question
            : entry.title);
    const found = !!text && !!content?.toLocaleLowerCase().includes(text);
    r.el.classList.toggle("search-hit", found);
    r.el.classList.remove("search-current");
    if (found) matches.push({ id, el: r.el });
  }
  let index = matches.findIndex((m) => m.id === currentMatch);
  index = matches.length
    ? (Math.max(0, index) + move + matches.length) % matches.length
    : -1;
  currentMatch = matches[index]?.id ?? "";
  const el = matches[index]?.el;
  el?.classList.add("search-current");
  $(".find-count").textContent = !text
    ? ""
    : matches.length
      ? `${index + 1} of ${matches.length}`
      : "No matches";
  $('[data-act="find-prev"]').toggleAttribute("disabled", !matches.length);
  $('[data-act="find-next"]').toggleAttribute("disabled", !matches.length);
  if (reveal && el) {
    stick = false;
    el.scrollIntoView({ block: "center" });
    updateLatest();
  }
}

function updateLatest(): void {
  $(".latest").hidden = stick || !rendered.size;
}

// ---------- state ----------

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
};

function renderMenu(): void {
  if (!state) return;
  const sessions = state.sessions.filter((c) =>
    c.title
      .toLocaleLowerCase()
      .includes(historyQuery.value.toLocaleLowerCase()),
  );
  $(".history-items").innerHTML =
    (sessions.length
      ? ""
      : `<div class="menu-empty">${state.sessions.length ? "No matching chats." : "No saved chats yet."}</div>`) +
    sessions
      .map(
        (c) =>
          `<div class="menu-item${c.id === state!.chatId ? " current" : ""}"><button class="chat-choice" data-chat="${esc(c.id)}"${busy ? " disabled" : ""}${c.id === state!.chatId ? ' aria-current="true"' : ""}><span class="t">${esc(c.title)}</span><span class="when">${ago(c.updatedAt)}</span></button><button class="icon" data-delete="${esc(c.id)}" title="Delete chat" aria-label="Delete chat: ${esc(c.title)}"${busy ? " disabled" : ""}>${icon("trash")}</button></div>`,
      )
      .join("");
}

// The usage ring: how full the model's context is after the latest answer. The tooltip (hover or
// keyboard focus) has the numbers. Colour comes from data-level in the CSS; the arc length is an
// SVG attribute, because the page's content security policy blocks inline style="" attributes.
const nf = new Intl.NumberFormat();
// 182,400 -> "182k"
const short = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : nf.format(n);
function renderUsage(u: ViewState["usage"]): void {
  const el = $(".usage");
  el.hidden = !u;
  if (!u) return;
  const pct = u.window ? Math.min(100, (u.used / u.window) * 100) : 0;
  const ring = el.querySelector(".ring-fill")!;
  ring.setAttribute("stroke-dashoffset", String(100 - pct));
  // unknown window: a dashed outline instead of a filled arc
  el.dataset.known = u.window ? "true" : "false";
  el.dataset.level = !u.window
    ? "unknown"
    : pct >= 90
      ? "high"
      : pct >= 70
        ? "mid"
        : "low";
  const headline = u.window
    ? `${nf.format(u.used)} / ${nf.format(u.window)} tokens (${Math.round(pct)}%)`
    : `${nf.format(u.used)} tokens (context size not reported)`;
  const rows = [
    ["Prompt", u.input],
    ["of which cached", u.cached],
    ["Reply", u.output],
  ]
    .map(([k, v]) => `<span>${k}</span><b>${nf.format(Number(v))}</b>`)
    .join("");
  const t = u.total;
  const chatRows = t
    ? `<div class="usage-total"><span>This chat</span><b>${short(t.input)} in · ${short(t.output)} out${t.cost !== undefined ? ` · $${t.cost < 0.01 ? t.cost.toFixed(4) : t.cost.toFixed(2)}` : ""}</b></div>`
    : "";
  const tip = el.querySelector(".usage-tip")!;
  tip.innerHTML = `<strong>${esc(headline)}</strong><span class="usage-model">${esc(u.model)}</span><div class="usage-grid">${rows}</div>${chatRows}`;
  el.setAttribute("aria-label", `Context used: ${headline}`);
}

function applyState(s: ViewState): void {
  const switched = state?.chatId !== s.chatId;
  if (switched) saveDraft();
  state = s;
  if (switched) {
    input.value = typeof drafts[s.chatId] === "string" ? drafts[s.chatId] : "";
    autosize();
    stick = true;
    currentMatch = "";
    closeMenu();
  }
  setBusy(s.busy);
  $(".title").textContent = s.learning.enabled
    ? "Your coding tutor"
    : "Your coding companion";
  $(".pill-text").textContent = s.model;
  $(".pill").title = `Switch the tutor's model (now ${s.model})`;
  $<HTMLSelectElement>(".reasoning").value = s.reasoning;
  renderUsage(s.usage);
  const conn = s.connections ?? { connected: 0, total: 0 };
  const badge = $(".connections .badge");
  badge.hidden = !conn.connected;
  badge.textContent = String(conn.connected);
  $(".connections").title = conn.total
    ? `Connections: ${conn.connected} of ${conn.total} connected`
    : "Connections: add Figma, Jira and other MCP servers";
  $(".banner").hidden = !s.needsKey;
  $(".context").innerHTML = s.context
    ? `${icon("file")} ${esc(s.context)}`
    : "";
  input.placeholder = s.learning.enabled
    ? "Ask your tutor… (@ to attach a file or your errors)"
    : "Ask about your code… (@ to attach a file or your errors)";
  renderQueue();
  renderMenu();
  if (switched) {
    rendered.clear();
    list.replaceChildren();
  }
  list.querySelector(".empty")?.remove();
  renderEntries(s.entries);
}

window.addEventListener("message", (ev: MessageEvent<ToWebview>) => {
  const m = ev.data;
  if (m.type === "state") applyState(m.state);
  else if (m.type === "entries") {
    if (!state || m.chatId !== state.chatId) return;
    state.entries = m.entries;
    state.busy = m.busy;
    state.activity = m.activity;
    const listChanged =
      JSON.stringify(m.sessions) !== JSON.stringify(state.sessions);
    state.sessions = m.sessions;
    setBusy(m.busy);
    if (listChanged && !menu.hidden) renderMenu();
    renderEntries(m.entries);
  } else if (m.type === "context")
    $(".context").innerHTML = m.context
      ? `${icon("file")} ${esc(m.context)}`
      : "";
  else if (m.type === "draft") {
    input.value = m.text;
    autosize();
    saveDraft();
    updateSend();
  } else if (m.type === "focus") {
    input.focus();
    input.selectionStart = input.selectionEnd = input.value.length;
  } else if (m.type === "files") {
    if (mention?.file && m.query === mention.query) showMentions(
      m.files.map((f) => ({ insert: `file:${/\s/.test(f) ? `"${f}"` : f} `, label: f.split("/").pop()!, detail: f, icon: "file" })),
    );
  } else if (m.type === "copied") {
    const button = copies.get(m.id);
    copies.delete(m.id);
    if (button?.isConnected) flash(button, "Copied");
  }
});

// ---------- input ----------

function autosize(): void {
  input.style.height = "auto";
  input.style.height = Math.min(220, input.scrollHeight) + "px";
}

function submit(steer = false): void {
  const text = input.value.trim();
  if (!state || !text) return;
  input.value = "";
  autosize();
  saveDraft();
  stick = true;
  if (busy) {
    // the tutor is already working: queue the message, or (steer) interrupt and answer it now
    send({ type: steer ? "steer" : "ask", text });
    return;
  }
  setBusy(true);
  if (state) renderEntries(state.entries);
  send({ type: "ask", text });
}

input.addEventListener("input", () => {
  autosize();
  saveDraft();
  updateSend();
  updateMentions();
});
input.addEventListener("click", () => updateMentions());
input.addEventListener("blur", () => setTimeout(closeMentions, 150));
query.addEventListener("input", () => {
  currentMatch = "";
  findMatches(0, true);
});
query.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    findMatches(e.shiftKey ? -1 : 1, true);
  }
});
historyQuery.addEventListener("input", renderMenu);
input.addEventListener("keydown", (e) => {
  if (mention && mentionKey(e)) return;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    // while the tutor is working: Enter queues the message, ⌘/Ctrl+Enter interrupts and sends it now
    submit(e.metaKey || e.ctrlKey);
  }
});
list.addEventListener("scroll", () => {
  stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  updateLatest();
});

// ---------- @ mentions ----------

interface MentionItem {
  insert: string; // what replaces the typed "@…" (after the @)
  label: string;
  detail: string;
  icon: string;
}
const MENTIONS: MentionItem[] = [
  { insert: "file:", label: "@file", detail: "a file's contents", icon: "file" },
  { insert: "selection ", label: "@selection", detail: "the code you have selected", icon: "selection" },
  { insert: "errors ", label: "@errors", detail: "errors and warnings in the Problems panel", icon: "error" },
  { insert: "terminal ", label: "@terminal", detail: "the output of the last run", icon: "terminal" },
];
// the "@…" being typed: where it starts, what follows the @, and the menu
let mention: { start: number; query: string; file: boolean; items: MentionItem[]; index: number } | null = null;
let filesTimer = 0;
const menuEl = $(".mention-menu");

function updateMentions(): void {
  const caret = input.selectionStart ?? input.value.length;
  const m = /(^|\s)@((?:file:"?)?[^\s"]*)$/.exec(input.value.slice(0, caret));
  if (!m) return closeMentions();
  const token = m[2];
  const start = caret - token.length - 1;
  if (token.startsWith("file:")) {
    const query = token.slice(5).replace(/^"/, "");
    mention = { start, query, file: true, items: mention?.file ? mention.items : [], index: 0 };
    clearTimeout(filesTimer);
    filesTimer = window.setTimeout(() => send({ type: "files", query }), 80);
    return;
  }
  mention = { start, query: token, file: false, items: [], index: 0 };
  showMentions(MENTIONS.filter((x) => x.label.slice(1).startsWith(token.toLowerCase())));
}

function showMentions(items: MentionItem[]): void {
  if (!mention) return;
  mention.items = items;
  mention.index = Math.min(mention.index, Math.max(0, items.length - 1));
  menuEl.hidden = !items.length;
  menuEl.innerHTML = items
    .map(
      (x, i) =>
        `<button type="button" role="option" class="mention-item${i === mention!.index ? " on" : ""}" aria-selected="${i === mention!.index}" data-mention="${i}">${icon(x.icon)}<span class="mention-label">${esc(x.label)}</span><span class="mention-detail">${esc(x.detail)}</span></button>`,
    )
    .join("");
}

function closeMentions(): void {
  mention = null;
  menuEl.hidden = true;
}

function acceptMention(i: number): void {
  const item = mention?.items[i];
  if (!mention || !item) return;
  const caret = input.selectionStart ?? input.value.length;
  input.value = input.value.slice(0, mention.start) + "@" + item.insert + input.value.slice(caret);
  const at = mention.start + 1 + item.insert.length;
  input.setSelectionRange(at, at);
  input.focus();
  closeMentions();
  autosize();
  saveDraft();
  updateSend();
  if (item.insert === "file:") updateMentions(); // straight on to choosing the file
}

// Arrow keys move through the menu, Enter or Tab picks, Escape closes. True when it used the key.
function mentionKey(e: KeyboardEvent): boolean {
  if (!mention || menuEl.hidden) return false;
  const n = mention.items.length;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    mention.index = (mention.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    showMentions(mention.items);
  } else if (e.key === "Enter" || e.key === "Tab") acceptMention(mention.index);
  else if (e.key === "Escape") closeMentions();
  else return false;
  e.preventDefault();
  e.stopPropagation(); // Escape here shouldn't also close the find bar
  return true;
}

menuEl.addEventListener("mousedown", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-mention]");
  if (!b) return;
  e.preventDefault(); // keep the focus in the text box
  acceptMention(Number(b.dataset.mention));
});

// ---------- clicks ----------

document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const hit = (sel: string) => t.closest<HTMLElement>(sel);

  if (!hit(".history")) closeMenu();
  const act = hit("[data-act]")?.dataset.act;
  const ask = hit("[data-ask]");
  const answer = hit("[data-answer]");
  const ref = hit("[data-ref]");
  const toolRow = hit("button.msg.tool");
  const link = hit("a[href]");
  const del = hit("[data-delete]");
  const chat = hit("[data-chat]");
  const prompt = hit("[data-prompt]");
  if (hit("button:disabled")) return;

  const option = hit("[data-option]");
  if (option || act === "answerQuestion") {
    // an ask_user question: a suggested option, or whatever was typed in the box
    const card = hit(".question");
    const text = option
      ? option.dataset.option!
      : (card
          ?.querySelector<HTMLInputElement>(".question-input")
          ?.value.trim() ?? "");
    if (card?.dataset.id && text)
      send({ type: "answerQuestion", id: card.dataset.id, text });
  } else if (answer) {
    const id = hit(".confirm")?.dataset.id;
    if (id)
      send({
        type: "answer",
        id,
        decision: answer.dataset.answer as "approved" | "session" | "denied",
      });
  } else if (act === "copy" || act === "insert" || act === "copyReply") {
    const entry = state?.entries.find(
      (entry) => entry.id === hit("[data-entry]")?.dataset.entry,
    );
    const code =
      act === "copyReply" && entry?.role === "assistant"
        ? entry.content
        : (hit(".codeblock")?.querySelector("code")?.textContent ?? "");
    if (act === "insert") send({ type: "insert", code });
    else {
      const id = String(++copyId);
      copies.clear();
      copies.set(id, hit("[data-act]")!);
      send({ type: "copy", id, text: code });
    }
  } else if (act === "send") submit();
  else if (act === "steer") submit(true);
  else if (act === "unqueue")
    send({ type: "unqueue", index: Number(hit("[data-act]")!.dataset.index) });
  else if (act === "stop") send({ type: "stop" });
  else if (act === "new") send({ type: "newChat" });
  else if (act === "settings") send({ type: "openSettings" });
  else if (act === "theme") send({ type: "applyTheme" });
  else if (act === "connections") send({ type: "openConnections" });
  else if (act === "diff") {
    const id = hit(".confirm")?.dataset.id;
    if (id) send({ type: "diff", id });
  }
  else if (act === "setKey") send({ type: "setKey" });
  else if (act === "export") send({ type: "exportChat" });
  else if (act === "find") toggleFind(findBar.hidden);
  else if (act === "find-close") toggleFind(false);
  else if (act === "find-next" || act === "find-prev")
    findMatches(act === "find-next" ? 1 : -1, true);
  else if (act === "latest") {
    stick = true;
    list.scrollTop = list.scrollHeight;
    updateLatest();
  } else if (act === "history") {
    renderMenu();
    menu.hidden = !menu.hidden;
    $('[data-act="history"]').setAttribute(
      "aria-expanded",
      String(!menu.hidden),
    );
    if (!menu.hidden) historyQuery.focus();
  } else if (t.closest(".pill")) send({ type: "pickModel" });
  else if (prompt) {
    input.value = prompt.dataset.prompt!;
    autosize();
    saveDraft();
    updateSend();
    input.focus();
  } else if (ask) {
    if (!busy) send({ type: "ask", text: ask.dataset.ask! });
  } else if (ref) send({ type: "openRef", ref: ref.dataset.ref! });
  else if (toolRow?.dataset.path)
    send({
      type: "openFile",
      path: toolRow.dataset.path,
      line: toolRow.dataset.line ? +toolRow.dataset.line : undefined,
    });
  else if (del) {
    // webviews can't show confirm(): the first click arms the button, the second deletes
    if (del.classList.contains("armed")) {
      delete drafts[del.dataset.delete!];
      if (del.dataset.delete === state?.chatId) {
        input.value = "";
        autosize();
        updateSend();
      }
      vscode.setState({ drafts });
      send({ type: "deleteChat", id: del.dataset.delete! });
    } else {
      del.classList.add("armed");
      del.title = "Click again to delete";
    }
  } else if (chat && !busy) {
    send({ type: "switchChat", id: chat.dataset.chat! });
    closeMenu();
  } else if (link) {
    e.preventDefault();
    send({ type: "openLink", href: link.getAttribute("href") || "" });
  }
});

document.addEventListener("keydown", (e) => {
  const ref = (e.target as HTMLElement).closest<HTMLElement>("[data-ref]");
  if (ref && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    send({ type: "openRef", ref: ref.dataset.ref! });
  }
  const answerBox = (e.target as HTMLElement).closest<HTMLInputElement>(
    ".question-input",
  );
  if (answerBox && e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    answerBox
      .closest(".question")
      ?.querySelector<HTMLElement>('[data-act="answerQuestion"]')
      ?.click();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    toggleFind(true);
  }
  if (e.key === "Escape") {
    if (!menu.hidden) {
      closeMenu();
      $('[data-act="history"]').focus();
    } else if (!findBar.hidden) toggleFind(false);
  }
});

document.addEventListener("change", (e) => {
  const select = (e.target as HTMLElement).closest<HTMLSelectElement>(
    ".reasoning",
  );
  if (select) send({ type: "setReasoning", level: select.value as Reasoning });
});

function flash(el: HTMLElement, text: string): void {
  const old = el.innerHTML;
  el.textContent = text;
  setTimeout(() => (el.innerHTML = old), 1200);
}

send({ type: "ready" });
