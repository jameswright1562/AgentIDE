// The tutor's Settings, read from VS Code's configuration (agentide.*) and SecretStorage (API keys).
// Same shape as the app's settings.json, so the shared code can't tell the difference.
import * as vscode from "vscode";

import type {
  Provider,
  Reasoning,
  Settings,
  Strictness,
} from "../../src/shared/types";

import {
  builtinChatProviders,
  defaultSettings,
  fimProvider,
  mergeProviders,
} from "../../src/core/defaults";

const secretKey = (id: string) => `agentide.apiKey.${id}`;
const CONCEPTS = "agentide.concepts";

export class SettingsStore {
  current: Settings = defaultSettings();
  readonly onDidChange = new vscode.EventEmitter<void>();

  constructor(private ctx: vscode.ExtensionContext) {
    ctx.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration(
        (e) => e.affectsConfiguration("agentide") && void this.reload(),
      ),
      ctx.secrets.onDidChange(
        (e) => e.key.startsWith("agentide.apiKey.") && void this.reload(),
      ),
    );
  }

  // Reloads start on every settings or key change and await the keychain, so they can finish out of
  // order. Only the newest applies; an older caller gets the newest result.
  private seq = 0;
  private newest: Promise<Settings> = Promise.resolve(this.current);

  reload(): Promise<Settings> {
    const seq = ++this.seq;
    const run = this.read().then((next) => {
      if (seq !== this.seq) return this.newest;
      this.current = next;
      this.onDidChange.fire();
      return next;
    });
    this.newest = run;
    return run;
  }

  private async read(): Promise<Settings> {
    const cfg = vscode.workspace.getConfiguration("agentide");
    const d = defaultSettings();
    // Your list adds to the built-ins (same id: your fields win), so adding one provider never hides
    // the Claude / ChatGPT / OpenCode Go / NanoGPT ones.
    const listed = mergeProviders(
      [...builtinChatProviders(), fimProvider()],
      cfg.get<Partial<Provider>[]>("providers") ?? [],
    );
    const providers = await Promise.all(
      listed.map(async (p) => ({
        ...p,
        apiKey:
          p.kind && p.kind !== "openai"
            ? "" // subscriptions sign in their own way; the FIM server needs no key
            : ((await this.ctx.secrets.get(secretKey(p.id))) ?? ""),
      })),
    );
    return {
      ...d,
      providers,
      chat: {
        providerId: cfg.get("chat.provider", d.chat.providerId),
        model: cfg.get("chat.model", d.chat.model),
        temperature: cfg.get("chat.temperature", d.chat.temperature),
        maxTokens: cfg.get("chat.maxTokens", d.chat.maxTokens),
        useTools: cfg.get("chat.useTools", d.chat.useTools),
        allowAllCommands: cfg.get("chat.allowAllCommands", false),
        allowAllActions: cfg.get("chat.allowAllActions", false),
        reasoning: cfg.get<Reasoning>("chat.reasoning", "default"),
      },
      learning: {
        enabled: cfg.get("learning.enabled", d.learning.enabled),
        language: cfg.get("learning.language", d.learning.language),
        background: cfg.get("learning.background", d.learning.background),
        goal: cfg.get("learning.goal", d.learning.goal),
        strictness: cfg.get<Strictness>(
          "learning.strictness",
          d.learning.strictness,
        ),
      },
      concepts: this.ctx.globalState.get(CONCEPTS, []),
    };
  }

  async saveConcepts(concepts: Settings["concepts"]): Promise<void> {
    this.current = { ...this.current, concepts };
    await this.ctx.globalState.update(CONCEPTS, concepts);
  }

  provider(id = this.current.chat.providerId): Provider | undefined {
    return this.current.providers.find((p) => p.id === id);
  }

  async setKey(id: string, key: string): Promise<void> {
    if (key) await this.ctx.secrets.store(secretKey(id), key);
    else await this.ctx.secrets.delete(secretKey(id));
  }

  async pick(providerId: string, model: string): Promise<void> {
    const cfg = vscode.workspace.getConfiguration("agentide");
    await cfg.update(
      "chat.provider",
      providerId,
      vscode.ConfigurationTarget.Global,
    );
    await cfg.update("chat.model", model, vscode.ConfigurationTarget.Global);
  }

  async setReasoning(level: Reasoning): Promise<void> {
    await vscode.workspace
      .getConfiguration("agentide")
      .update("chat.reasoning", level, vscode.ConfigurationTarget.Global);
  }
}

// "Claude (your subscription) · haiku"
export function modelLabel(s: Settings): string {
  const p = s.providers.find((x) => x.id === s.chat.providerId);
  return `${p?.name ?? s.chat.providerId} · ${s.chat.model || "no model"}`;
}

export const needsKey = (s: Settings): boolean => {
  const p = s.providers.find((x) => x.id === s.chat.providerId);
  return (
    !!p &&
    (!p.kind || p.kind === "openai") &&
    !p.apiKey &&
    !/localhost|127\.0\.0\.1/.test(p.baseUrl)
  );
};
