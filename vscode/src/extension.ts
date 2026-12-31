// AgentIDE Tutor for VS Code. The tutor's brain (src/core, src/main/agents.ts and the MCP bridge) is
// the same code the Electron app runs; this file connects it to VS Code.
import * as vscode from "vscode";
import { existsSync, chmodSync, statSync } from "fs";
import { join } from "path";
import {
  claudeBin,
  claudeExecutable,
  codexBin,
  codexExecutable,
  loginCommand,
  sessionOf,
  subStatus,
  type SubKind,
} from "../../src/main/agents";
import { modelsFor } from "../../src/main/chat-stream";
import { runTool } from "../../src/core/tools";
import { clearNotes } from "../../src/core/notes";
import { ChatController, proposedContent, proposedScheme } from "./chat";
import { COMMANDS, executeCommand, registerCommand } from "./commands";
import { VsHost } from "./host";
import { TutorLog } from "./log";
import { log } from "../../src/core/log";
import { NotesView } from "./notes";
import { PlanTree } from "./plan";
import { Runner } from "./run";
import { SettingsStore } from "./settings";
import { ExtStore } from "./store";
import { Flash, useSmoothEditor } from "./flash";
import { McpManager, savedServers } from "./mcp";
import { ConnectionsPanel } from "./connections";
import { MemoryStore, MemoryView } from "./memory";
import { InlineSuggestions } from "./inline";
import { journalMarkdown } from "../../src/core/journal";
import { AgentServer } from "./agent-link/server";
import { connectAgents, refreshShim, runtimeFor } from "./agent-link/setup";

// What the integration tests drive. Nothing else uses it.
export interface TutorApi {
  host: VsHost;
  store: ExtStore;
  mcp: McpManager;
  agentServer: AgentServer; // the MCP server other agents (Claude Code, OpenCode…) make plans through
  memory: MemoryStore;
  inline: InlineSuggestions;
  chat: ChatController;
  notes: NotesView;
  plan: PlanTree;
  settings: SettingsStore;
  binaries: { claude?: string; codex?: string }; // the agent SDKs' bundled executables
  sessionOf(chatId: string): string | undefined; // the Claude / Codex session a chat resumes
  runTool(
    name: string,
    args: Record<string, unknown>,
  ): ReturnType<typeof runTool>;
}

// The SDKs' bundled binaries must be executable; a .vsix can lose the mode bits.
// For the log: the binary the agent runs will start, and whether it came with the extension.
const describeBinary = (found: string | undefined, bundled: string | undefined) =>
  found ? `${found}${bundled ? " (bundled)" : ""}` : "not found";

function ensureExecutable(file: string | undefined): void {
  try {
    if (file && existsSync(file) && !(statSync(file).mode & 0o111))
      chmodSync(file, 0o755);
  } catch {
    /* read-only install: the SDK reports it when it fails to start */
  }
}

export async function activate(
  ctx: vscode.ExtensionContext,
): Promise<TutorApi> {
  const tutorLog = new TutorLog();
  ctx.subscriptions.push(tutorLog);
  log.info(
    "ext",
    `activating AgentIDE Tutor ${ctx.extension.packageJSON.version} (VS Code ${vscode.version})`,
  );
  log.debug(
    "ext",
    `claude binary: ${describeBinary(claudeExecutable(), claudeBin())}; codex binary: ${describeBinary(codexExecutable(), codexBin())}`,
  );
  ensureExecutable(claudeBin());
  ensureExecutable(codexBin());

  const settings = new SettingsStore(ctx);
  await settings.reload();
  ctx.subscriptions.push(
    settings.onDidChange.event(() => {
      tutorLog.apply();
      const c = settings.current.chat;
      log.debug(
        "settings",
        `reloaded: provider ${c.providerId}, model ${c.model || "none"}, reasoning ${c.reasoning ?? "default"}, tools ${c.useTools}`,
      );
    }),
  );
  const store = new ExtStore(ctx.workspaceState);
  const runner = new Runner(ctx);
  const flash = new Flash();
  const mcp = new McpManager(ctx);
  ctx.subscriptions.push(flash, mcp);
  const memory = new MemoryStore(ctx);
  const host = new VsHost(settings, store, runner, flash, memory);
  host.mcp = mcp.asHostTools();
  const chat = new ChatController(ctx, host, settings);
  const agentServer = await startAgentServer(ctx, host, () => chat.busy());
  const actions = {
    ask: (text: string) => {
      void executeCommand(COMMANDS.chatFocus);
      void chat.ask(text);
    },
    draft: (text: string) => chat.draft(text),
  };
  chat.useConnections(
    () => ({
      connected: savedServers().filter(
        (s) => mcp.hub.status(s.id).state === "connected",
      ).length,
      total: savedServers().length,
    }),
    mcp.onDidChange.event,
  );
  const notes = new NotesView(host, store, settings, actions, flash);
  const plan = new PlanTree(host, store, actions, () => chat.busy());
  const memoryView = new MemoryView(memory);
  const inline = new InlineSuggestions(settings, host, () => chat.busy());
  ctx.subscriptions.push(
    chat,
    notes,
    plan,
    memoryView,
    inline,
    vscode.window.registerWebviewViewProvider("agentide.chat", chat, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.registerTextDocumentContentProvider(
      proposedScheme,
      proposedContent,
    ),
  );

  ctx.subscriptions.push(
    registerCommand(COMMANDS.logShow, () => tutorLog.show()),
    registerCommand(COMMANDS.chatNew, () => chat.newChat()),
    registerCommand(COMMANDS.chatStop, () => chat.tutor.stop()),
    registerCommand(COMMANDS.chatPickModel, () => pickModel(settings)),
    registerCommand(COMMANDS.chatHistory, () => pickChat(chat)),
    registerCommand(COMMANDS.chatExport, () => chat.exportChat()),
    registerCommand(COMMANDS.chatAskSelection, () => {
      const ed = host.editorNow();
      const what = ed && !ed.selection.isEmpty ? "this selection" : "this code";
      chat.draft(`Explain ${what}: `);
    }),
    registerCommand(COMMANDS.setApiKey, () => setApiKey(settings)),
    registerCommand(COMMANDS.clearApiKey, () => setApiKey(settings, true)),
    registerCommand(COMMANDS.signIn, () => signIn(settings, runner)),
    registerCommand(COMMANDS.checkSignIn, () => checkSignIn(settings)),
    registerCommand(COMMANDS.themeApply, async () => {
      try {
        await vscode.workspace
          .getConfiguration("workbench")
          .update(
            "colorTheme",
            "AgentIDE Midnight",
            vscode.ConfigurationTarget.Global,
          );
        await useSmoothEditor(); // the desktop app's animated cursor and smooth scrolling
      } catch (e) {
        void vscode.window.showErrorMessage(
          `Could not apply AgentIDE Midnight: ${String((e as Error).message || e)}`,
        );
      }
    }),
    registerCommand(COMMANDS.inlineConfigure, () => inline.configure()),
    registerCommand(COMMANDS.journalExport, () =>
      exportJournal(host, settings, memory),
    ),
    registerCommand(COMMANDS.memoryAdd, () => memoryView.add()),
    registerCommand(COMMANDS.memoryEdit, (n) => memoryView.edit(n)),
    registerCommand(COMMANDS.memoryDelete, (n) => memoryView.delete(n)),
    registerCommand(COMMANDS.memoryClear, () => memoryView.clear()),
    registerCommand(COMMANDS.connections, () =>
      ConnectionsPanel.show(ctx, mcp, actions.ask),
    ),
    registerCommand(COMMANDS.agentsConnect, () => connectAgentCommand(ctx)),
    registerCommand(COMMANDS.smoothEditor, async () => {
      await useSmoothEditor();
      vscode.window.setStatusBarMessage(
        "Smooth cursor and scrolling are on",
        3000,
      );
    }),
    registerCommand(COMMANDS.noteApply, (a) => notes.apply(a)),
    registerCommand(COMMANDS.noteCheck, (a) => notes.check(a)),
    registerCommand(COMMANDS.noteAsk, (a) => notes.ask(a)),
    registerCommand(COMMANDS.noteHint, (a) => notes.hint(a)),
    registerCommand(COMMANDS.noteReveal, (a) => notes.reveal(a)),
    registerCommand(COMMANDS.noteDismiss, (a) => notes.dismiss(a)),
    registerCommand(COMMANDS.notesClear, () =>
      vscode.window.setStatusBarMessage(
        `Cleared ${clearNotes(store)} notes`,
        3000,
      ),
    ),
    registerCommand(COMMANDS.planActivate, (id) => plan.activate(id)),
    registerCommand(COMMANDS.planGoToStep, (i, id) => plan.go(i, id)),
    registerCommand(COMMANDS.planNext, () => plan.next()),
    registerCommand(COMMANDS.planBack, () => plan.back()),
    registerCommand(COMMANDS.planShowMe, () => plan.showMe()),
    registerCommand(COMMANDS.planCheck, () => plan.check()),
    registerCommand(COMMANDS.planMake, () => plan.make()),
    registerCommand(COMMANDS.planExport, () => plan.export()),
    registerCommand(COMMANDS.planDelete, () => plan.delete()),
    registerCommand(COMMANDS.planOpenFile, (p) => host.openFile(p)),
  );

  return {
    host,
    store,
    mcp,
    agentServer,
    memory,
    inline,
    chat,
    notes,
    plan,
    settings,
    binaries: { claude: claudeBin(), codex: codexBin() },
    sessionOf,
    runTool: (name, args) => runTool(host, name, JSON.stringify(args)),
  };
}

export function deactivate(): void {}

// --- other agents (Claude Code, OpenCode…)

const shimPath = (ctx: vscode.ExtensionContext) =>
  join(ctx.extensionPath, "dist", "agentide-mcp.js");

// The MCP server those agents make plans through. A window that can't start it still works as before.
// `busy`: the tutor is mid-turn (agents then leave the open plan alone).
async function startAgentServer(
  ctx: vscode.ExtensionContext,
  host: VsHost,
  busy: () => boolean,
): Promise<AgentServer> {
  const server = new AgentServer(host, busy);
  try {
    await server.start();
  } catch (e) {
    log.error("ext", `agent MCP server did not start: ${String((e as Error).message ?? e)}`);
  }
  try {
    refreshShim(shimPath(ctx)); // an update brings a new launcher script
  } catch {
    /* the next update tries again */
  }
  ctx.subscriptions.push(
    { dispose: () => server.dispose() },
    vscode.workspace.onDidChangeWorkspaceFolders(() => server.publish()),
  );
  return server;
}

async function connectAgentCommand(ctx: vscode.ExtensionContext): Promise<void> {
  const steps = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Connecting Claude Code and OpenCode…",
    },
    () => connectAgents({ shim: shimPath(ctx), ...runtimeFor(process.execPath) }),
  );
  for (const s of steps)
    log.info("agent-link", `${s.name}: ${s.ok ? "ok" : "FAILED"}: ${s.detail}`);
  const failed = steps.filter((s) => !s.ok);
  if (failed.length)
    void vscode.window.showWarningMessage(
      `Not everything connected: ${failed.map((s) => `${s.name} (${s.detail})`).join("; ")}`,
    );
  else
    void vscode.window.showInformationMessage(
      "Claude Code and OpenCode can now make plans that show up here. Start a new session in each to pick it up.",
    );
}

// --- the learning journal

async function exportJournal(
  host: VsHost,
  settings: SettingsStore,
  memory: MemoryStore,
): Promise<void> {
  const markdown = journalMarkdown({
    concepts: settings.current.concepts,
    notes: host.store.notes(),
    memories: [...memory.list("user"), ...memory.list("project")],
    plans: host.store.planState(),
    folders: host.folders(),
  });
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  const uri = await vscode.window.showSaveDialog({
    title: "Export your learning journal",
    defaultUri: root ? vscode.Uri.joinPath(root, "LEARNING-JOURNAL.md") : undefined,
    filters: { Markdown: ["md"] },
  });
  if (!uri) return;
  await vscode.workspace.fs.writeFile(uri, Buffer.from(markdown, "utf8"));
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
}

// --- pickers

async function pickModel(settings: SettingsStore): Promise<void> {
  const providers = settings.current.providers;
  const p = await vscode.window.showQuickPick(
    providers.filter((x) => x.kind !== "llamacpp-fim").map((x) => ({
      label: x.name,
      description: x.id === settings.current.chat.providerId ? "current" : "",
      provider: x,
    })),
    {
      title: "AgentIDE: choose a provider",
      placeHolder: "Where should the tutor get its answers?",
    },
  );
  if (!p) return;
  let models: string[] = [];
  let failure = "";
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Loading models from ${p.provider.name}…`,
    },
    async () => {
      try {
        models = await modelsFor(p.provider);
      } catch (e) {
        failure = (e as Error).message;
      }
    },
  );
  const custom = "$(edit) Type a model name…";
  const items = [
    ...models.map((m) => ({
      label: m,
      description:
        m === settings.current.chat.model &&
        p.provider.id === settings.current.chat.providerId
          ? "current"
          : "",
    })),
    {
      label: custom,
      description: failure
        ? `couldn't list models: ${failure.slice(0, 80)}`
        : "",
    },
  ];
  const choice = await vscode.window.showQuickPick(items, {
    title: `Models on ${p.provider.name}`,
    matchOnDescription: true,
  });
  if (!choice) return;
  const model =
    choice.label === custom
      ? await vscode.window.showInputBox({
          title: "Model name",
          value: settings.current.chat.model,
        })
      : choice.label;
  if (model) await settings.pick(p.provider.id, model);
}

async function pickChat(chat: ChatController): Promise<void> {
  const list = chat.state().sessions;
  if (!list.length)
    return void vscode.window.showInformationMessage(
      "No saved chats in this workspace yet.",
    );
  const picked = await vscode.window.showQuickPick(
    list.map((c) => ({
      label: c.title,
      description: new Date(c.updatedAt).toLocaleString(),
      id: c.id,
    })),
    { title: "Chats in this workspace" },
  );
  if (picked) chat.switchChat(picked.id);
}

async function setApiKey(
  settings: SettingsStore,
  clear = false,
): Promise<void> {
  const withKeys = settings.current.providers.filter(
    (p) => !p.kind || p.kind === "openai",
  );
  const p = await vscode.window.showQuickPick(
    withKeys.map((x) => ({ label: x.name, description: x.baseUrl, id: x.id })),
    {
      title: clear
        ? "Remove the API key for which provider?"
        : "Set the API key for which provider?",
    },
  );
  if (!p) return;
  if (clear) {
    await settings.setKey(p.id, "");
    return void vscode.window.showInformationMessage(
      `Removed the saved key for ${p.label}.`,
    );
  }
  const key = await vscode.window.showInputBox({
    title: `API key for ${p.label}`,
    prompt:
      "Stored in VS Code’s secret storage (your OS keychain), never in settings.json.",
    password: true,
    ignoreFocusOut: true,
  });
  if (key) {
    await settings.setKey(p.id, key.trim());
    vscode.window.showInformationMessage(`Saved the key for ${p.label}.`);
  }
}

const SUBS: { label: string; sub: SubKind }[] = [
  { label: "Claude (your subscription)", sub: "claude-subscription" },
  { label: "ChatGPT (your subscription)", sub: "chatgpt-subscription" },
];

async function signIn(_settings: SettingsStore, runner: Runner): Promise<void> {
  const pick = await vscode.window.showQuickPick(SUBS, {
    title: "Sign in to which subscription?",
  });
  if (!pick) return;
  runner.runInTerminal(
    loginCommand(pick.sub),
    vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
  );
  vscode.window.showInformationMessage(
    "Finish signing in in the browser, then run “AgentIDE: Check Subscription Sign-in”.",
  );
}

async function checkSignIn(_settings: SettingsStore): Promise<void> {
  const pick = await vscode.window.showQuickPick(SUBS, {
    title: "Check which subscription?",
  });
  if (!pick) return;
  const s = await subStatus(pick.sub);
  const show = s.loggedIn
    ? vscode.window.showInformationMessage
    : vscode.window.showWarningMessage;
  void show(`${pick.label}: ${s.detail}`);
}
