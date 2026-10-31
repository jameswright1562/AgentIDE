// The VS Code side of the tutor's Host interface (src/core/host.ts): the VS Code API for the editor,
// our own store for notes and plans, and the integrated terminal for running code.
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "./commands";
import type {
  Diag,
  EditorSnapshot,
  Host,
  OpenOptions,
} from "../../src/core/host";
import { existsSync, promises as fsp } from "fs";
import { folderOf, rel, uniqueNames } from "../../src/core/paths";
import { listAllFiles, search } from "../../src/core/files";

import type { ExtStore } from "./store";
import type { Flash } from "./flash";
import { memoryEnabled, type MemoryStore } from "./memory";
import { Runner } from "./run";
import type { SettingsStore } from "./settings";
import type { WorkspaceFolder } from "../../src/core/types";
import { createHash } from "crypto";
import { log } from "../../src/core/log";
import { dirname } from "path";

const EXT_LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescriptreact",
  js: "javascript",
  mjs: "javascript",
  swift: "swift",
  py: "python",
  go: "go",
  rb: "ruby",
  rs: "rust",
  c: "c",
  cpp: "cpp",
  java: "java",
  kt: "kotlin",
  php: "php",
  lua: "lua",
  sh: "shellscript",
  json: "json",
  md: "markdown",
};
const lf = (s: string) => s.replace(/\r\n/g, "\n");
const isFile = (d: vscode.TextDocument) => d.uri.scheme === "file";

export class VsHost implements Host {
  readonly product = "AgentIDE, the tutor extension inside Visual Studio Code";
  mcp?: Host["mcp"]; // tools from the Connections screen's MCP servers

  // The tutor's memory, unless agentide.memory.enabled is off.
  get memory(): Host["memory"] {
    return memoryEnabled() ? this.memoryStore : undefined;
  }
  // The editor the user was last in: the chat view takes focus away from the active one.
  private lastEditor: vscode.TextEditor | undefined;

  constructor(
    private settingsStore: SettingsStore,
    readonly store: ExtStore,
    readonly runner: Runner,
    private flash?: Flash,
    private memoryStore?: MemoryStore,
  ) {
    this.lastEditor = vscode.window.activeTextEditor;
  }

  watch(ctx: vscode.ExtensionContext, onChange: () => void): void {
    const track = (e?: vscode.TextEditor) => {
      if (e && isFile(e.document)) this.lastEditor = e;
      onChange();
    };
    ctx.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor(track),
      vscode.window.onDidChangeTextEditorSelection(
        (e) => e.textEditor === this.lastEditor && onChange(),
      ),
    );
  }

  // Same-named folders get "-2", "-3"… so each has its own path prefix for the tutor.
  folders(): WorkspaceFolder[] {
    return uniqueNames(
      (vscode.workspace.workspaceFolders ?? [])
        .filter((f) => f.uri.scheme === "file")
        .map((f) => ({ path: f.uri.fsPath, name: f.name })),
    );
  }

  key(): string | null {
    const f = this.folders();
    return f.length
      ? createHash("sha1")
          .update(f.map((x) => x.path).join("|"))
          .digest("hex")
          .slice(0, 16)
      : null;
  }

  settings = () => this.settingsStore.current;
  saveConcepts = (c: Parameters<SettingsStore["saveConcepts"]>[0]) =>
    this.settingsStore.saveConcepts(c);

  // --- files

  private openDoc = (path: string) =>
    vscode.workspace.textDocuments.find(
      (d) => isFile(d) && d.uri.fsPath === path,
    );

  async exists(path: string): Promise<boolean> {
    return !!this.openDoc(path) || existsSync(path);
  }

  async readText(path: string): Promise<string> {
    const doc = this.openDoc(path);
    return lf(doc ? doc.getText() : await fsp.readFile(path, "utf8"));
  }

  async createFile(path: string, content: string): Promise<void> {
    await fsp.mkdir(dirname(path), { recursive: true });
    await fsp.writeFile(path, content, { encoding: "utf8", flag: "wx" });
  }

  async listFiles(): Promise<string[]> {
    const lists = await Promise.all(
      this.folders().map((f) =>
        listAllFiles(f.path)
          .then((files) =>
            files.map((x) => rel(this.folders(), f.path + "/" + x)),
          )
          .catch(() => [] as string[]),
      ),
    );
    return lists.flat();
  }

  async search(query: string) {
    return (
      await Promise.all(this.folders().map((f) => search(f.path, query, {})))
    ).flat();
  }

  // --- the editor

  async openFile(path: string, opts: OpenOptions = {}): Promise<boolean> {
    try {
      const doc = await vscode.workspace.openTextDocument(
        vscode.Uri.file(path),
      );
      const editor = await vscode.window.showTextDocument(doc, {
        viewColumn: this.lastEditor?.viewColumn ?? vscode.ViewColumn.One,
        preserveFocus: opts.focus === false,
        preview: false,
      });
      this.lastEditor = editor;
      if (opts.line) {
        const line = Math.max(1, Math.min(opts.line, doc.lineCount));
        const end = Math.max(
          line,
          Math.min(opts.endLine || line, doc.lineCount),
        );
        editor.selection = new vscode.Selection(
          line - 1,
          Math.max(0, (opts.col || 1) - 1),
          line - 1,
          Math.max(0, (opts.col || 1) - 1),
        );
        editor.revealRange(
          new vscode.Range(line - 1, 0, end - 1, 0),
          vscode.TextEditorRevealType.InCenterIfOutsideViewport,
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  async lineCount(path: string): Promise<number> {
    return (await vscode.workspace.openTextDocument(vscode.Uri.file(path)))
      .lineCount;
  }

  async replaceLines(
    path: string,
    s: number,
    e: number,
    text: string,
  ): Promise<string> {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path));
    log.debug(
      "host",
      `edit ${rel(this.folders(), path)}: ${e < s ? `insert before line ${s}` : `lines ${s}-${e}`}, ${text.length} chars`,
    );
    const edit = new vscode.WorkspaceEdit();
    if (e < s)
      edit.insert(
        doc.uri,
        new vscode.Position(s - 1, 0),
        text.endsWith("\n") ? text : text + "\n",
      );
    else {
      const last = Math.min(e, doc.lineCount);
      edit.replace(
        doc.uri,
        new vscode.Range(
          s - 1,
          0,
          last - 1,
          doc.lineAt(last - 1).range.end.character,
        ),
        text.replace(/\n$/, ""),
      );
    }
    if (!(await vscode.workspace.applyEdit(edit)))
      throw new Error("VS Code could not apply the edit.");
    await doc.save();
    this.flash?.lines(
      path,
      s,
      s + text.replace(/\n$/, "").split("\n").length - 1,
    );
    return lf(doc.getText());
  }

  editorNow(): vscode.TextEditor | undefined {
    const active = vscode.window.activeTextEditor;
    if (active && isFile(active.document)) return active;
    const last = this.lastEditor;
    return last && vscode.window.visibleTextEditors.includes(last)
      ? last
      : vscode.window.visibleTextEditors.find((e) => isFile(e.document));
  }

  activePath = () => this.editorNow()?.document.uri.fsPath ?? null;

  languageOf(path: string): string {
    return (
      this.openDoc(path)?.languageId ??
      EXT_LANG[path.split(".").pop()?.toLowerCase() || ""] ??
      "plaintext"
    );
  }

  // Where the cursor is, without copying the document (for the chat's context label).
  cursor(): { path: string; line: number; selected: number } | null {
    const ed = this.editorNow();
    if (!ed) return null;
    const { document: doc, selection: sel } = ed;
    return {
      path: doc.uri.fsPath,
      line: sel.active.line + 1,
      selected: sel.isEmpty ? 0 : doc.offsetAt(sel.end) - doc.offsetAt(sel.start),
    };
  }

  editor(): EditorSnapshot | null {
    const ed = this.editorNow();
    if (!ed) return null;
    const sel = ed.selection;
    return {
      path: ed.document.uri.fsPath,
      languageId: ed.document.languageId,
      line: sel.active.line + 1,
      column: sel.active.character + 1,
      selection: sel.isEmpty
        ? undefined
        : {
            startLine: sel.start.line + 1,
            endLine: sel.end.line + 1,
            text: lf(ed.document.getText(sel)),
          },
      dirty: ed.document.isDirty,
      text: lf(ed.document.getText()),
    };
  }

  openTabs(): string[] {
    return vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .flatMap((t) =>
        t.input instanceof vscode.TabInputText && t.input.uri.scheme === "file"
          ? [t.input.uri.fsPath]
          : [],
      );
  }

  diagnostics(path: string): Diag[] {
    const sev = (s: vscode.DiagnosticSeverity): Diag["severity"] =>
      s === vscode.DiagnosticSeverity.Error
        ? "error"
        : s === vscode.DiagnosticSeverity.Warning
          ? "warning"
          : "info";
    return vscode.languages
      .getDiagnostics(vscode.Uri.file(path))
      .slice(0, 30)
      .map((d) => ({
        line: d.range.start.line + 1,
        severity: sev(d.severity),
        message: d.message,
      }));
  }

  // --- running

  private root = (path: string) =>
    folderOf(this.folders(), path)?.path ?? this.folders()[0]?.path;

  describeRun = async (path: string) => ({
    command: this.runner.describe(path, this.root(path)).command,
  });
  run = (path: string) => {
    log.debug("host", `run ${rel(this.folders(), path)}`);
    return this.runner.run(path, this.root(path));
  };
  lastRun = () => this.runner.last;
  runCommand = (command: string, cwd: string) => {
    log.debug("host", `command in ${rel(this.folders(), cwd)}: ${command}`);
    return this.runner.command(command, cwd);
  };

  // --- extras

  planCreated = () => void executeCommand(COMMANDS.planFocus);
  toast = (text: string) => void vscode.window.setStatusBarMessage(text, 4000);
}
