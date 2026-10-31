// The composer: the text box and its draft, sending a message (or queueing or steering one while the
// tutor works), the queue above the box, and @ mentions.
import { renderMenu } from "./menus";
import { $, drafts, esc, icon, input, send, ui, vscode } from "./page";
import { renderEntries } from "./render";

// ---------- input ----------

export function autosize(): void {
  input.style.height = "auto";
  input.style.height = Math.min(220, input.scrollHeight) + "px";
}

export function updateSend(): void {
  const none = !ui.state || !input.value.trim();
  $<HTMLButtonElement>('[data-act="send"]').disabled = none;
  $<HTMLButtonElement>('[data-act="steer"]').disabled = none;
}

export function saveDraft(): void {
  if (!ui.state) return;
  delete drafts[ui.state.chatId];
  if (input.value) drafts[ui.state.chatId] = input.value;
  // Empty chats are not in session metadata yet. Keep their drafts too, with a fixed limit.
  for (const id of Object.keys(drafts).slice(0, -50)) delete drafts[id];
  vscode.setState({ drafts });
}

export function setBusy(b: boolean): void {
  if (b === ui.busy && ui.state) return updateSend();
  ui.busy = b;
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

export function renderQueue(): void {
  const queued = ui.state?.queued ?? [];
  const box = $(".queue");
  box.hidden = !queued.length;
  box.innerHTML = queued
    .map(
      (t, i) =>
        `<div class="queued" role="listitem">${icon("clock")}<span class="queued-text" title="${esc(t)}">${esc(t)}</span><button class="icon" data-act="unqueue" data-index="${i}" title="Remove from the queue" aria-label="Remove queued message: ${esc(t)}">${icon("close")}</button></div>`,
    )
    .join("");
}

export function submit(steer = false): void {
  const text = input.value.trim();
  if (!ui.state || !text) return;
  input.value = "";
  autosize();
  saveDraft();
  ui.stick = true;
  if (ui.busy) {
    // the tutor is already working: queue the message, or (steer) interrupt and answer it now
    send({ type: steer ? "steer" : "ask", text });
    return;
  }
  setBusy(true);
  if (ui.state) renderEntries(ui.state.entries);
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
input.addEventListener("keydown", (e) => {
  if (mention && mentionKey(e)) return;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    // while the tutor is working: Enter queues the message, ⌘/Ctrl+Enter interrupts and sends it now
    submit(e.metaKey || e.ctrlKey);
  }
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
export let mention: { start: number; query: string; file: boolean; items: MentionItem[]; index: number } | null = null;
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

export function showMentions(items: MentionItem[]): void {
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
