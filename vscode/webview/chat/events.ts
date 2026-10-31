// Everything that reacts: messages from the extension (a new state, new entries, a draft...), clicks
// anywhere on the page, and the keyboard.
import type { ToWebview, ViewState } from "../../src/protocol";
import type { Reasoning } from "../../../src/shared/types";
import {
  autosize,
  mention,
  renderQueue,
  saveDraft,
  setBusy,
  showMentions,
  submit,
  updateSend,
} from "./composer";
import { closeMenu, findMatches, renderMenu, renderUsage, toggleFind } from "./menus";
import {
  $,
  copies,
  drafts,
  esc,
  findBar,
  flash,
  historyQuery,
  icon,
  input,
  list,
  menu,
  rendered,
  send,
  ui,
  updateLatest,
  vscode,
} from "./page";
import { renderEntries } from "./render";

// ---------- state ----------

function applyState(s: ViewState): void {
  const switched = ui.state?.chatId !== s.chatId;
  if (switched) saveDraft();
  ui.state = s;
  if (switched) {
    input.value = typeof drafts[s.chatId] === "string" ? drafts[s.chatId] : "";
    autosize();
    ui.stick = true;
    ui.currentMatch = "";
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
    if (!ui.state || m.chatId !== ui.state.chatId) return;
    ui.state.entries = m.entries;
    ui.state.busy = m.busy;
    ui.state.activity = m.activity;
    const listChanged =
      JSON.stringify(m.sessions) !== JSON.stringify(ui.state.sessions);
    ui.state.sessions = m.sessions;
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

// ---------- clicks ----------

let copyId = 0;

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
    const entry = ui.state?.entries.find(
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
    ui.stick = true;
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
    if (!ui.busy) send({ type: "ask", text: ask.dataset.ask! });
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
      if (del.dataset.delete === ui.state?.chatId) {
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
  } else if (chat && !ui.busy) {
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
