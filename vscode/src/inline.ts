// Inline suggestions: grey "ghost text" as you type, Tab to accept, like the desktop app. They come from
// your own llama.cpp fill-in-the-middle model (fast and private), or from a chat model on any
// OpenAI-compatible provider. Only one request runs at a time, recent answers are cached, and after
// an error suggestions pause instead of retrying on every keystroke.
import * as vscode from "vscode";

import type { Provider } from "../../src/shared/types";
import { STOP, cleanFim, fimWindow } from "../../src/shared/fim";
import { fimRequest, fimStatus } from "../../src/core/fim-client";
import { completeOpenAI } from "../../src/core/openai";
import {
  INLINE_PREFIX,
  INLINE_SUFFIX,
  SuggestionCache,
  cleanCompletion,
  inlineMessages,
  inlineWanted,
} from "../../src/core/inline";
import { log } from "../../src/core/log";
import { rel } from "../../src/core/paths";
import type { SettingsStore } from "./settings";
import type { VsHost } from "./host";

export type InlineMode = "off" | "line" | "block";
const LINE_TOKENS = 64; // a line of code rarely needs more
const PAUSE_MS = 30_000;
const isLocal = (url: string) => /localhost|127\.0\.0\.1|\[::1\]/.test(url);

interface InlineConfig {
  mode: InlineMode;
  providerId: string;
  model: string;
  debounceMs: number;
  maxTokens: number;
}

export function inlineConfig(): InlineConfig {
  const c = vscode.workspace.getConfiguration("agentide.inline");
  return {
    mode: c.get<InlineMode>("mode", "line"),
    providerId: c.get("provider", "llamacpp-fim"),
    model: c.get("model", ""),
    debounceMs: c.get("debounceMs", 120),
    maxTokens: c.get("maxTokens", 128),
  };
}

export class InlineSuggestions
  implements vscode.InlineCompletionItemProvider, vscode.Disposable
{
  private cache = new SuggestionCache(100);
  private inflight: AbortController | undefined;
  private pausedUntil = 0; // a chat provider failed: stay quiet until then
  private fim: { up: boolean | null; model: string } = { up: null, model: "" };
  private status = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    90,
  );
  private timer: NodeJS.Timeout | undefined;
  private disposables: vscode.Disposable[] = [];

  constructor(
    private settings: SettingsStore,
    private host: VsHost,
    private chatBusy: () => boolean,
  ) {
    this.status.command = "agentide.inline.configure";
    this.disposables.push(
      this.status,
      vscode.languages.registerInlineCompletionItemProvider(
        [{ scheme: "file" }, { scheme: "untitled" }],
        this,
      ),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration("agentide")) return;
        this.fim = { up: null, model: "" };
        this.pausedUntil = 0;
        void this.watchFim();
      }),
    );
    void this.watchFim();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.inflight?.abort();
    this.disposables.forEach((d) => d.dispose());
  }

  private provider(cfg = inlineConfig()): Provider | undefined {
    return this.settings.provider(cfg.providerId);
  }

  // While the local model's server is down, look again now and then, so suggestions come back by themselves.
  private async watchFim(): Promise<void> {
    clearTimeout(this.timer);
    const cfg = inlineConfig();
    const p = this.provider(cfg);
    if (cfg.mode !== "off" && p?.kind === "llamacpp-fim") {
      const st = await fimStatus(p.baseUrl);
      this.fim = { up: st.up, model: st.model };
      if (!st.up) this.timer = setTimeout(() => void this.watchFim(), 15_000);
    }
    this.showStatus();
  }

  showStatus(): void {
    const cfg = inlineConfig();
    const p = this.provider(cfg);
    const mode = cfg.mode === "block" ? "multi-line" : "line";
    if (cfg.mode === "off" || !p) {
      this.status.text = "$(circle-slash) Inline: off";
      this.status.tooltip = "AgentIDE inline suggestions are off. Click to turn them on.";
    } else if (p.kind === "llamacpp-fim") {
      this.status.text =
        this.fim.up === false
          ? "$(debug-disconnect) Inline: server off"
          : `$(sparkle) Inline: ${mode}${this.fim.model ? ` · ${this.fim.model}` : ""}`;
      this.status.tooltip =
        this.fim.up === false
          ? `No llama.cpp server at ${p.baseUrl || "http://127.0.0.1:8012"}. Start one (llama-server -m <model.gguf> --port 8012) and suggestions resume by themselves, or click to use a chat model instead.`
          : "Ghost text from your local fill-in-the-middle model. Tab accepts. Click to change.";
    } else {
      this.status.text = `$(sparkle) Inline: ${mode} · ${cfg.model || "no model"}`;
      this.status.tooltip = `Ghost text from ${p.name}. Tab accepts. Click to change.`;
    }
    this.status.show();
  }

  async provideInlineCompletionItems(
    doc: vscode.TextDocument,
    pos: vscode.Position,
    _ctx: vscode.InlineCompletionContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.InlineCompletionItem[]> {
    const cfg = inlineConfig();
    const p = this.provider(cfg);
    if (cfg.mode === "off" || !p) return [];
    const fim = p.kind === "llamacpp-fim";
    // subscription (CLI) providers take seconds per request: too slow for ghost text
    if (!fim && (!cfg.model || (p.kind && p.kind !== "openai"))) return [];
    const line = doc.lineAt(pos.line).text;
    const prefixLine = line.slice(0, pos.character);
    if (!inlineWanted(prefixLine, line.slice(pos.character))) return [];

    const text = doc.getText();
    const offset = doc.offsetAt(pos);
    const prefix = text.slice(Math.max(0, offset - INLINE_PREFIX), offset);
    const suffix = text.slice(offset, offset + INLINE_SUFFIX);
    const key = [doc.uri.toString(), p.id, cfg.model, cfg.mode, prefix.slice(-400), suffix.slice(0, 100)].join("|");
    const range = new vscode.Range(pos, pos);
    const hit = this.cache.get(key);
    if (hit !== undefined)
      return hit ? [new vscode.InlineCompletionItem(hit, range)] : [];
    if (fim ? this.fim.up === false : Date.now() < this.pausedUntil) return [];
    // A local server works through one request at a time; don't make the tutor's reply wait.
    if (
      !fim &&
      this.chatBusy() &&
      p.id === this.settings.current.chat.providerId &&
      isLocal(p.baseUrl)
    )
      return [];

    await new Promise((r) => setTimeout(r, cfg.debounceMs));
    if (token.isCancellationRequested) return [];
    this.inflight?.abort();
    const ctrl = (this.inflight = new AbortController());
    const cancel = token.onCancellationRequested(() => ctrl.abort());
    const mode = cfg.mode === "block" ? "block" : "line";
    try {
      let suggestion: string;
      if (fim) {
        const w = fimWindow(text, offset);
        const r = await fimRequest(
          p,
          {
            prefix: w.prefix,
            suffix: w.suffix,
            extra: [],
            maxTokens: mode === "line" ? Math.min(cfg.maxTokens, LINE_TOKENS) : cfg.maxTokens,
            stop: mode === "line" ? ["\n", ...STOP] : STOP,
          },
          ctrl.signal,
        );
        suggestion = cleanFim(r.text, { mode, suffix: w.suffix, cut: r.cut });
      } else {
        const raw = await completeOpenAI(
          p,
          {
            providerId: p.id,
            model: cfg.model,
            maxTokens: cfg.maxTokens,
            temperature: 0.1,
            messages: inlineMessages({
              path: rel(this.host.folders(), doc.uri.fsPath),
              languageId: doc.languageId,
              prefix,
              suffix,
              mode,
              learning: this.settings.current.learning,
            }),
          },
          ctrl.signal,
        );
        suggestion = cleanCompletion(raw, prefixLine, suffix, mode);
      }
      if (token.isCancellationRequested || ctrl.signal.aborted) return [];
      this.cache.set(key, suggestion);
      return suggestion ? [new vscode.InlineCompletionItem(suggestion, range)] : [];
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      log.debug("inline", `suggestion failed: ${msg}`);
      if (fim) {
        if (/Can't reach/.test(msg)) void this.watchFim();
      } else {
        if (Date.now() >= this.pausedUntil)
          vscode.window.setStatusBarMessage(
            `AgentIDE inline suggestions paused for 30 s: ${msg.slice(0, 120)}`,
            6000,
          );
        this.pausedUntil = Date.now() + PAUSE_MS;
      }
      return [];
    } finally {
      cancel.dispose();
      if (this.inflight === ctrl) this.inflight = undefined;
    }
  }

  // The status bar item's menu: mode, then where suggestions come from.
  async configure(): Promise<void> {
    const cfg = inlineConfig();
    const target = vscode.ConfigurationTarget.Global;
    const c = vscode.workspace.getConfiguration("agentide.inline");
    const pick = await vscode.window.showQuickPick(
      [
        { label: "$(symbol-string) Single line", value: "line", picked: cfg.mode === "line" },
        { label: "$(list-flat) Multi-line", value: "block", picked: cfg.mode === "block" },
        { label: "$(circle-slash) Off", value: "off", picked: cfg.mode === "off" },
        { label: "", kind: vscode.QuickPickItemKind.Separator, value: "" },
        { label: "$(server-process) Use my local llama.cpp model", value: "fim" },
        { label: "$(cloud) Use a chat model…", value: "chat", description: "OpenAI, OpenRouter, NanoGPT, OpenCode Go, Ollama…" },
      ],
      { title: "AgentIDE inline suggestions" },
    );
    if (!pick?.value) return;
    if (["line", "block", "off"].includes(pick.value))
      return c.update("mode", pick.value, target);
    if (pick.value === "fim") {
      await c.update("provider", "llamacpp-fim", target);
      if (cfg.mode === "off") await c.update("mode", "line", target);
      return;
    }
    const providers = this.settings.current.providers.filter(
      (p) => !p.kind || p.kind === "openai",
    );
    const p = await vscode.window.showQuickPick(
      providers.map((x) => ({ label: x.name, description: x.baseUrl, id: x.id })),
      { title: "Inline suggestions: which provider?", placeHolder: "A small, fast model works best" },
    );
    if (!p) return;
    const model = await vscode.window.showInputBox({
      title: `Inline suggestions: model on ${p.label}`,
      prompt: "A small, fast model, e.g. gpt-5-nano, qwen/qwen3-coder or a local coder model.",
      value: cfg.providerId === p.id ? cfg.model : "",
    });
    if (!model) return;
    await c.update("provider", p.id, target);
    await c.update("model", model.trim(), target);
    if (cfg.mode === "off") await c.update("mode", "line", target);
  }
}
