import "./connections.css";

import type {
  ConnectionCard,
  ConnectionsState,
  FromConnections,
  PresetCard,
  ToConnections,
} from "../src/protocol";
import type { McpAsk } from "../../src/shared/types";

// The Connections screen: one card per MCP server. Plain DOM, like the chat.
declare function acquireVsCodeApi(): { postMessage(m: FromConnections): void };
const vscode = acquireVsCodeApi();
const send = (m: FromConnections) => vscode.postMessage(m);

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

const LOGOS = {
  figma: `<svg viewBox="0 0 38 57" aria-hidden="true"><path fill="#1abcfe" d="M19 28.5a9.5 9.5 0 1 1 19 0 9.5 9.5 0 0 1-19 0z"/><path fill="#0acf83" d="M0 47.5A9.5 9.5 0 0 1 9.5 38H19v9.5a9.5 9.5 0 1 1-19 0z"/><path fill="#ff7262" d="M19 0v19h9.5a9.5 9.5 0 1 0 0-19H19z"/><path fill="#f24e1e" d="M0 9.5A9.5 9.5 0 0 0 9.5 19H19V0H9.5A9.5 9.5 0 0 0 0 9.5z"/><path fill="#a259ff" d="M0 28.5A9.5 9.5 0 0 0 9.5 38H19V19H9.5A9.5 9.5 0 0 0 0 28.5z"/></svg>`,
  atlassian: `<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#0052cc" d="M9.6 15.1c-.4-.5-1.1-.4-1.4.2L2 28c-.3.6.1 1.3.8 1.3h8.7c.3 0 .6-.2.8-.5 1.9-3.9.8-10-2.7-13.7z"/><path fill="#2684ff" d="M14.2 3.5c-3.5 5.5-3.3 11.6-1 16.2l4.2 8.6c.2.3.5.5.8.5h8.8c.7 0 1.1-.7.8-1.3L15.7 3.5c-.3-.6-1.2-.6-1.5 0z"/></svg>`,
};
const brandMark = `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M24 22 14 32l10 10m16-20 10 10-10 10" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="m32 20 2.6 7.4 7.4 2.6-7.4 2.6-2.6 7.4-2.6-7.4-7.4-2.6 7.4-2.6z" fill="currentColor"/></svg>`;

const ASK: { value: McpAsk; label: string; title: string }[] = [
  { value: "writes", label: "Changes", title: "Ask before tools that may change something (reads go ahead)" },
  { value: "always", label: "Every call", title: "Ask before every tool call" },
  { value: "never", label: "Never", title: "Never ask: the tutor uses every tool freely" },
];

const app = document.getElementById("app")!;
let state: ConnectionsState | null = null;
const open = new Set<string>(); // cards whose tool list is expanded
let opening = ""; // the card whose tool list was just expanded (it animates in)
let drawn = false;

function pill(c: ConnectionCard | undefined): string {
  if (!c) return "";
  const text =
    c.state === "connected"
      ? `Connected · ${c.tools.length} tool${c.tools.length === 1 ? "" : "s"}`
      : c.state === "connecting"
        ? "Connecting…"
        : c.state === "signin"
          ? c.auth === "basic" || c.auth === "bearer"
            ? "Needs a token"
            : "Sign-in needed"
          : c.state === "error"
            ? "Can't connect"
            : "Off";
  return `<span class="pill" data-state="${c.state}"><span class="pill-dot"></span><span class="${c.state === "connecting" ? "shimmer" : ""}">${text}</span></span>`;
}

function toggle(c: ConnectionCard): string {
  return `<button class="switch" role="switch" aria-checked="${c.enabled}" aria-label="${c.enabled ? "Turn off" : "Turn on"} ${esc(c.name)}" data-act="toggle" data-id="${esc(c.id)}"><span></span></button>`;
}

function actions(c: ConnectionCard | undefined, p?: PresetCard): string {
  const b = (act: string, label: string, ico: string, kind = "") =>
    `<button class="btn ${kind}" data-act="${act}" data-id="${esc(c?.id ?? "")}"${p ? ` data-preset="${esc(p.preset)}"` : ""}>${icon(ico)}<span>${label}</span></button>`;
  if (!c)
    return (
      b("addPreset", "Connect", "plug", "primary") +
      (p?.tokenHelp ? b("addPresetToken", "Use an API token", "key") : "")
    );
  const out: string[] = [];
  if (c.enabled && c.state === "signin" && c.type === "http") {
    if (c.auth === "basic" || c.auth === "bearer")
      out.push(b("token", "Add token", "key", "primary"), b("signIn", "Sign in instead", "account"));
    else out.push(b("signIn", "Sign in", "account", "primary"), b("token", "Use a token", "key"));
  }
  if (c.enabled && c.state === "error") out.push(b("reconnect", "Try again", "refresh", "primary"));
  if (c.enabled && c.state === "connected") out.push(b("reconnect", "Refresh", "refresh"));
  if (c.auth !== "none" && c.state !== "signin") out.push(b("signOut", "Sign out", "sign-out"));
  out.push(b("remove", "Remove", "trash", "quiet"));
  return out.join("");
}

function details(c: ConnectionCard, examples: string[] = []): string {
  if (c.state !== "connected") return "";
  const expanded = open.has(c.id);
  const tools = c.tools
    .map(
      (t) =>
        `<li><span class="tool-name">${esc(t.title)}</span><span class="tag ${t.readOnly ? "read" : "write"}">${t.readOnly ? "reads" : "may change"}</span><span class="tool-desc">${esc(t.description)}</span></li>`,
    )
    .join("");
  const seg = ASK.map(
    (a) =>
      `<button role="radio" aria-checked="${c.ask === a.value}" title="${esc(a.title)}" data-act="ask" data-id="${esc(c.id)}" data-ask="${a.value}">${a.label}</button>`,
  ).join("");
  return `<div class="row ask-row"><span class="row-label">${icon("shield")} Ask before</span><div class="segmented" role="radiogroup" aria-label="When to ask before a tool call">${seg}</div></div>
${examples.length ? `<div class="examples">${examples.map((e) => `<button class="chip" data-act="try" data-text="${esc(e)}">${icon("sparkle")}${esc(e)}</button>`).join("")}</div>` : ""}
<button class="tools-toggle" data-act="tools" data-id="${esc(c.id)}" aria-expanded="${expanded}">${icon(expanded ? "chevron-down" : "chevron-right")} ${c.tools.length} tools</button>
${expanded ? `<ul class="tools${opening === c.id ? " opening" : ""}">${tools}</ul>` : ""}`;
}

function card(c: ConnectionCard | undefined, p?: PresetCard): string {
  const title = p?.title ?? c!.name;
  const sub = p?.subtitle ?? (c!.type === "http" ? c!.where : `Runs ${c!.where}`);
  const logo = p
    ? `<div class="logo brand-${p.brand}">${LOGOS[p.brand]}</div>`
    : `<div class="logo generic">${icon(c!.type === "http" ? "globe" : "server-process")}</div>`;
  const help =
    !c || c.state === "signin" || c.state === "error" || c.state === "off"
      ? `<p class="help">${esc(p?.help ?? (c?.type === "stdio" ? "Started on this Mac when you turn it on." : "An MCP server you added."))}${p?.tokenHelp && (!c || c.state === "signin") ? ` ${esc(p.tokenHelp)}` : ""}${p ? ` <a href="#" data-act="docs" data-url="${esc(p.docs)}">Learn more</a>` : ""}</p>`
      : "";
  return `<article class="card${c ? ` state-${c.enabled ? c.state : "off"}` : " new"}" data-id="${esc(c?.id ?? p!.preset)}">
  <div class="card-head">${logo}<div class="titles"><h3>${esc(title)}</h3><span class="sub" title="${esc(sub)}">${esc(sub)}</span></div>${c ? toggle(c) : ""}</div>
  ${c ? `<div class="status">${pill(c.enabled ? c : { ...c, state: "off" })}</div>` : ""}
  ${help}${c?.error && c.enabled ? `<p class="error">${icon("warning")} ${esc(c.error)}</p>` : ""}
  ${c && c.enabled ? details(c, p?.examples) : ""}
  <div class="actions">${actions(c, p)}</div>
</article>`;
}

function render(): void {
  if (!state) return;
  const byPreset = new Map(
    state.servers.filter((s) => s.preset).map((s) => [s.preset!, s]),
  );
  const own = state.servers.filter(
    (s) => !s.preset || !state!.presets.some((p) => p.preset === s.preset),
  );
  const connected = state.servers.filter((s) => s.enabled && s.state === "connected");
  const tools = connected.reduce((n, s) => n + s.tools.length, 0);
  const focus = document.activeElement as HTMLElement | null;
  const focusKey = focus?.dataset.act ? `[data-act="${focus.dataset.act}"][data-id="${focus.dataset.id ?? ""}"]${focus.dataset.ask ? `[data-ask="${focus.dataset.ask}"]` : ""}` : "";
  const draft = {
    name: app.querySelector<HTMLInputElement>("#custom-name")?.value ?? "",
    target: app.querySelector<HTMLInputElement>("#custom-target")?.value ?? "",
  };
  app.innerHTML = `
<header class="hero">
  <div class="hero-mark">${brandMark}</div>
  <div class="hero-copy">
    <h1>Connections</h1>
    <p>Give the tutor tools from the apps you design and plan in. It reads freely and asks before anything that could change your work.</p>
  </div>
  <div class="hero-stat${connected.length ? " live" : ""}"><span class="pill-dot"></span>${connected.length ? `${connected.length} connected · ${tools} tools` : "Nothing connected yet"}</div>
</header>
<section>
  <h2>Design and planning</h2>
  <div class="grid">${state.presets.map((p) => card(byPreset.get(p.preset), p)).join("")}</div>
</section>
${own.length ? `<section><h2>Your servers</h2><div class="grid">${own.map((c) => card(c)).join("")}</div></section>` : ""}
${
  state.found.length
    ? `<section><h2>Found on this Mac</h2><p class="section-note">Set up for Claude Code, Codex or opencode. Add one to use it with every provider here.</p><div class="found">${state.found
        .map(
          (f) =>
            `<div class="found-row">${icon(f.type === "http" ? "globe" : "server-process")}<span class="found-name">${esc(f.name)}</span><span class="found-where" title="${esc(f.where)}">${esc(f.where)}</span><button class="btn" data-act="addFound" data-name="${esc(f.name)}">${icon("add")}<span>Add</span></button></div>`,
        )
        .join("")}</div></section>`
    : ""
}
<section>
  <h2>Add your own</h2>
  <form class="custom" autocomplete="off">
    <label><span>Name</span><input id="custom-name" placeholder="e.g. Linear" value="${esc(draft.name)}"></label>
    <label class="grow"><span>Server URL, or the command that starts it</span><input id="custom-target" placeholder="https://mcp.example.com/mcp  ·  npx -y @scope/server" value="${esc(draft.target)}"></label>
    <button class="btn primary" type="submit">${icon("add")}<span>Add server</span></button>
  </form>
</section>`;
  opening = "";
  if (!drawn) {
    drawn = true;
    app.classList.add("intro");
    setTimeout(() => app.classList.remove("intro"), 900);
  }
  if (focusKey) app.querySelector<HTMLElement>(focusKey)?.focus();
  // keep typing in the form when a status update redraws the page
  if (focus instanceof HTMLInputElement && focus.id) {
    const input = app.querySelector<HTMLInputElement>(`#${focus.id}`);
    input?.focus();
    input?.setSelectionRange(focus.selectionStart, focus.selectionEnd);
  }
}

window.addEventListener("message", (ev: MessageEvent<ToConnections>) => {
  if (ev.data.type !== "state") return;
  state = ev.data.state;
  render();
});

app.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!el || (el as HTMLButtonElement).disabled) return;
  const id = el.dataset.id ?? "";
  switch (el.dataset.act) {
    case "addPreset":
      return send({ type: "addPreset", preset: el.dataset.preset! });
    case "addPresetToken":
      return send({ type: "addPreset", preset: el.dataset.preset!, via: "token" });
    case "addFound":
      return send({ type: "addFound", name: el.dataset.name! });
    case "toggle":
      return send({ type: "toggle", id, enabled: el.getAttribute("aria-checked") !== "true" });
    case "signIn":
      return send({ type: "signIn", id });
    case "signOut":
      return send({ type: "signOut", id });
    case "token":
      return send({ type: "token", id });
    case "reconnect":
      return send({ type: "reconnect", id });
    case "remove":
      return send({ type: "remove", id });
    case "ask":
      return send({ type: "setAsk", id, ask: el.dataset.ask as McpAsk });
    case "try":
      return send({ type: "ask", text: el.dataset.text! });
    case "docs":
      e.preventDefault();
      return send({ type: "openDocs", url: el.dataset.url! });
    case "tools":
      if (open.has(id)) open.delete(id);
      else (open.add(id), (opening = id));
      return render();
  }
});

app.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = app.querySelector<HTMLInputElement>("#custom-name")!;
  const target = app.querySelector<HTMLInputElement>("#custom-target")!;
  if (!target.value.trim()) return target.focus();
  send({ type: "addCustom", name: name.value, target: target.value });
  name.value = target.value = "";
});

send({ type: "ready" });
