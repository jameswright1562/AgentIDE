// Keeps the conversation list in step with the entries the extension sends: builds new entries,
// updates a streaming reply in place, and refreshes the status text around it.
import type { ChatEntry } from "../../../src/core/types";
import { build, empty, replyBody } from "./entries";
import { findMatches } from "./menus";
import { $, brandMark, list, query, rendered, send, ui, updateLatest } from "./page";

export function renderEntries(entries: ChatEntry[]): void {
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
      if (label && label.textContent !== `${ui.state?.activity || "Thinking"}…`)
        label.textContent = `${ui.state?.activity || "Thinking"}…`;
      if (cur.live !== live.content) {
        cur.el
          .querySelector(":scope > .md, :scope > .typing")
          ?.replaceWith(replyBody(live));
        if (!cur.el.querySelector(":scope > .md, :scope > .typing"))
          cur.el.append(replyBody(live));
        cur.live = live.content;
      }
    } else {
      const json = live ? "" : JSON.stringify(e) + ui.busy;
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
  const activity = pending || asking ? "approval" : ui.busy ? "thinking" : "ready";
  $(".activity").dataset.state = activity;
  const activityLabel = asking
    ? "Your answer"
    : pending
      ? "Your approval"
      : ui.busy
        ? "Thinking"
        : "Ready";
  if ($(".activity-label").textContent !== activityLabel)
    $(".activity-label").textContent = activityLabel;
  const status = asking
    ? "Waiting for your answer"
    : pending
      ? "Waiting for your approval"
      : ui.busy
        ? "Tutor is working… Enter queues your message · ⌘/Ctrl+Enter sends it now"
        : "Enter to send · Shift+Enter for a new line";
  $(".composer-status").textContent =
    status + (ui.state?.allowAll ? " · Auto-approving all actions" : "");
  if (query.value.trim()) findMatches();
  if (ui.stick && entries.length) list.scrollTop = list.scrollHeight;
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
    ui.busy && !waiting && !(last?.role === "assistant" && last.streaming);
  let row = list.querySelector<HTMLElement>(":scope > .working");
  if (!show) return void row?.remove();
  if (!row) {
    row = document.createElement("div");
    row.className = "working";
    row.setAttribute("role", "status");
    row.innerHTML = `<span class="working-mark" aria-hidden="true">${brandMark}</span><span class="shimmer"></span>`;
  }
  if (row !== list.lastElementChild) list.append(row);
  const label = `${ui.state?.activity || "Working"}…`;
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
