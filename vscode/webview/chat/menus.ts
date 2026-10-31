// The header's menus and bars: the past-chats menu, find in chat, and the usage ring's tooltip.
import type { ViewState } from "../../src/protocol";
import {
  $,
  esc,
  findBar,
  historyQuery,
  icon,
  input,
  menu,
  query,
  rendered,
  ui,
  updateLatest,
} from "./page";

// ---------- past chats ----------

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
};

export function renderMenu(): void {
  if (!ui.state) return;
  const sessions = ui.state.sessions.filter((c) =>
    c.title
      .toLocaleLowerCase()
      .includes(historyQuery.value.toLocaleLowerCase()),
  );
  $(".history-items").innerHTML =
    (sessions.length
      ? ""
      : `<div class="menu-empty">${ui.state.sessions.length ? "No matching chats." : "No saved chats yet."}</div>`) +
    sessions
      .map(
        (c) =>
          `<div class="menu-item${c.id === ui.state!.chatId ? " current" : ""}"><button class="chat-choice" data-chat="${esc(c.id)}"${ui.busy ? " disabled" : ""}${c.id === ui.state!.chatId ? ' aria-current="true"' : ""}><span class="t">${esc(c.title)}</span><span class="when">${ago(c.updatedAt)}</span></button><button class="icon" data-delete="${esc(c.id)}" title="Delete chat" aria-label="Delete chat: ${esc(c.title)}"${ui.busy ? " disabled" : ""}>${icon("trash")}</button></div>`,
      )
      .join("");
}

export function closeMenu(): void {
  menu.hidden = true;
  $('[data-act="history"]').setAttribute("aria-expanded", "false");
}

historyQuery.addEventListener("input", renderMenu);

// ---------- find in chat ----------

export function toggleFind(open: boolean): void {
  findBar.hidden = !open;
  $('[data-act="find"]').setAttribute("aria-expanded", String(open));
  if (open) {
    query.focus();
    query.select();
  } else {
    query.value = "";
    ui.currentMatch = "";
    input.focus();
  }
  findMatches();
}

export function findMatches(move = 0, reveal = false): void {
  const text = query.value.trim().toLocaleLowerCase();
  const matches: { id: string; el: HTMLElement }[] = [];
  for (const [id, r] of rendered) {
    const entry = ui.state?.entries.find((e) => e.id === id);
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
  let index = matches.findIndex((m) => m.id === ui.currentMatch);
  index = matches.length
    ? (Math.max(0, index) + move + matches.length) % matches.length
    : -1;
  ui.currentMatch = matches[index]?.id ?? "";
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
    ui.stick = false;
    el.scrollIntoView({ block: "center" });
    updateLatest();
  }
}

query.addEventListener("input", () => {
  ui.currentMatch = "";
  findMatches(0, true);
});
query.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    findMatches(e.shiftKey ? -1 : 1, true);
  }
});

// ---------- usage ring ----------

// The usage ring: how full the model's context is after the latest answer. The tooltip (hover or
// keyboard focus) has the numbers. Colour comes from data-level in the CSS; the arc length is an
// SVG attribute, because the page's content security policy blocks inline style="" attributes.
const nf = new Intl.NumberFormat();
// 182,400 -> "182k"
const short = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : nf.format(n);
export function renderUsage(u: ViewState["usage"]): void {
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
