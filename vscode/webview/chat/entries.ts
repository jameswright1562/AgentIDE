// What the conversation shows: Markdown for replies, the fade for streamed text, and one element per
// entry (a message, a tool row, an error, an OK card or a question), plus the empty chat.
import MarkdownIt from "markdown-it";
import type { ChatEntry } from "../../../src/core/types";
import { brandMark, esc, icon, ui } from "./page";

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
export function replyBody(e: Extract<ChatEntry, { role: "assistant" }>): Node {
  if (!e.content) {
    if (!e.streaming) return document.createTextNode("");
    const t = document.createElement("div");
    t.className = "typing";
    t.setAttribute("role", "status");
    t.setAttribute("aria-label", "Tutor is thinking");
    t.innerHTML = `<i></i><i></i><i></i><span class="shimmer">${esc(ui.state?.activity || "Thinking")}…</span>`;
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

export function empty(): HTMLElement {
  const learning = ui.state?.learning;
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

export function build(e: ChatEntry): HTMLElement {
  const el = document.createElement("div");
  switch (e.role) {
    case "user":
      el.className = "msg user";
      el.innerHTML = `<div class="message-heading user-heading">You</div><div class="bubble">${withMentions(esc(e.content))}</div>${e.context ? `<div class="msg-ctx">@ ${esc(e.context)}</div>` : ""}`;
      break;
    case "assistant":
      el.className = "msg assistant" + (e.streaming ? " streaming" : "");
      el.innerHTML = `<div class="message-heading"><span class="assistant-avatar">${brandMark}</span>AgentIDE<span class="message-badge">${ui.state?.learning.enabled ? "TUTOR" : "ASSISTANT"}</span></div>`;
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
      el.innerHTML = `${icon("debug-disconnect")}<div><p>${esc(e.content)}</p><div class="actions"><button class="btn small primary" data-ask="Continue exactly where you stopped."${ui.busy ? " disabled" : ""}>Continue</button>${e.limit === "steps" ? "" : '<button class="btn small" data-act="settings">Raise the limit</button>'}</div></div>`;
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
