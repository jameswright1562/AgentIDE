// What each message from the chat webview does: the one place that turns a click or keystroke in the
// page into a call on the tutor, the settings, the editor or a VS Code command.
import * as vscode from "vscode";
import type { Tutor } from "../../../src/core/agent";
import { fileList } from "../../../src/core/context";
import { log } from "../../../src/core/log";
import { resolvePath } from "../../../src/core/paths";
import type { ChatEntry } from "../../../src/core/types";
import { COMMANDS, executeCommand } from "../commands";
import type { VsHost } from "../host";
import { expandMentions, fileMatches } from "../mentions";
import type { FromWebview, ToWebview } from "../protocol";
import type { SettingsStore } from "../settings";
import { showDiff } from "./editor";

// What a webview message can reach. ChatController hands one of these to handleMessage.
export interface MessageTarget {
  host: VsHost;
  settings: SettingsStore;
  tutor: Tutor;
  entries(): ChatEntry[];
  post(m: ToWebview): void;
  onReady(): void; // the webview has loaded: count it and send it the state
  onRendered(m: Extract<FromWebview, { type: "rendered" }>): void;
  ask(text: string): Promise<void>;
  newChat(): void;
  switchChat(id: string): void;
  deleteChat(id: string): void;
  exportChat(): Promise<void>;
}

export function handleMessage(t: MessageTarget, m: FromWebview): void {
  switch (m.type) {
    case "ready":
      return t.onReady();
    case "rendered":
      return t.onRendered(m);
    case "ask":
      return void t.ask(m.text);
    case "steer":
      log.debug("chat", "steer: interrupting the current turn");
      return void expandMentions(m.text, t.host).then((attach) =>
        t.tutor.steer(m.text, attach),
      );
    case "diff":
      return void showDiff(t.host, t.entries(), m.id).catch((e) =>
        vscode.window.showErrorMessage(
          `Could not show the change: ${String(e?.message || e)}`,
        ),
      );
    case "files":
      return void fileList(t.host).then((files) =>
        t.post({
          type: "files",
          query: m.query,
          files: fileMatches(files, m.query),
        }),
      );
    case "unqueue":
      return t.tutor.unqueue(m.index);
    case "stop":
      return t.tutor.stop();
    case "answer":
      log.debug("chat", `approval card ${m.id}: ${m.decision}`);
      return t.tutor.answerConfirm(m.id, m.decision);
    case "answerQuestion":
      log.debug("chat", `question ${m.id} answered`);
      return t.tutor.answerQuestion(m.id, m.text);
    case "setReasoning":
      return void t.settings.setReasoning(m.level);
    case "newChat":
      return t.newChat();
    case "pickModel":
      return void executeCommand(COMMANDS.chatPickModel);
    case "switchChat":
      return t.switchChat(m.id);
    case "deleteChat":
      return t.deleteChat(m.id);
    case "exportChat":
      return void t.exportChat().catch((e) => {
        void vscode.window.showErrorMessage(
          `Could not export chat: ${String(e?.message || e)}`,
        );
      });
    case "copy":
      void vscode.env.clipboard.writeText(m.text).then(
        () => t.post({ type: "copied", id: m.id }),
        () => {
          void vscode.window.showErrorMessage(
            "Could not copy to the clipboard. Please try again.",
          );
        },
      );
      return;
    case "openRef": {
      const [, file, line] = /^(.*?)(?::(\d+))?$/.exec(m.ref) ?? [];
      return void t.host.openFile(resolvePath(t.host.folders(), file), {
        line: line ? +line : undefined,
      });
    }
    case "openFile":
      return void t.host.openFile(m.path, { line: m.line });
    case "openLink":
      if (/^https?:\/\//.test(m.href))
        void vscode.env.openExternal(vscode.Uri.parse(m.href));
      return;
    case "insert": {
      const ed = t.host.editorNow();
      if (ed) void ed.edit((b) => b.replace(ed.selection, m.code));
      return;
    }
    case "setKey":
      return void executeCommand(COMMANDS.setApiKey);
    case "openSettings":
      return void executeCommand(COMMANDS.openSettings, "agentide");
    case "applyTheme":
      return void executeCommand(COMMANDS.themeApply);
    case "openConnections":
      return void executeCommand(COMMANDS.connections);
  }
}
