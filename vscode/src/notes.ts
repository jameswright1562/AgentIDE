// Tutor notes as VS Code comment threads: one thread per open note, pinned to its lines, with the
// message, the suggestion as a code block, and buttons for Apply / Check my work / Ask / Dismiss.
import * as vscode from "vscode";

import {
  checkMyWorkPrompt,
  hintsLeft,
  kindMeta,
  noteLines,
  openNotes,
  solutionShown,
  suggestionText,
  updateAnnotation,
} from "../../src/core/notes";

import type { Annotation } from "../../src/core/types";
import type { ExtStore } from "./store";
import type { SettingsStore } from "./settings";
import type { VsHost } from "./host";
import type { Flash } from "./flash";
import { basename } from "path";

interface Live {
  thread: vscode.CommentThread;
  sig: string;
}

export interface NoteActions {
  ask(text: string): void; // send a question to the tutor straight away
  draft(text: string): void; // put text in the chat box and focus it
}

// "Reply" box contents, a thread, or a note id: whatever VS Code (or a test) hands a command
type NoteArg =
  | string
  | vscode.CommentThread
  | { thread?: vscode.CommentThread; text?: string }
  | undefined;

export class NotesView implements vscode.Disposable {
  private controller: vscode.CommentController;
  private live = new Map<string, Live>();
  private disposables: vscode.Disposable[] = [];

  constructor(
    private host: VsHost,
    private store: ExtStore,
    private settings: SettingsStore,
    private actions: NoteActions,
    private flash?: Flash,
  ) {
    this.controller = vscode.comments.createCommentController(
      "agentide",
      "AgentIDE Tutor",
    );
    this.controller.options = {
      placeHolder: "Ask the tutor about this note…",
      prompt: "Ask the tutor about this note, or use a button below",
    };
    this.disposables.push(
      this.controller,
      this.store.onNotes.event(() => this.sync()),
      this.settings.onDidChange.event(() => this.sync()),
      vscode.workspace.onDidChangeTextDocument((e) => this.followEdits(e)),
    );
    this.sync();
  }

  dispose(): void {
    this.live.forEach((l) => l.thread.dispose());
    this.disposables.forEach((d) => d.dispose());
  }

  // --- threads

  private body(note: Annotation): vscode.MarkdownString {
    const shown = solutionShown(this.settings.current, note);
    const md = new vscode.MarkdownString(note.message);
    (note.hints ?? [])
      .slice(0, note.hintsShown ?? 0)
      .forEach((h, i) => md.appendMarkdown(`\n\n> 💡 **Hint ${i + 1}:** ${h}`));
    const left = hintsLeft(note);
    if (left)
      md.appendMarkdown(
        `\n\n_${left} hint${left > 1 ? "s" : ""} left. Choose **Next hint** when you're stuck._`,
      );
    else if (note.suggestion !== undefined && shown) {
      const fence = note.suggestion.includes("```") ? "````" : "```";
      md.appendMarkdown(
        `\n\n**${note.kind === "edit" ? "Proposed code" : "One way to write it"}**\n\n${fence}${this.host.languageOf(note.path)}\n${note.suggestion.replace(/\n$/, "")}\n${fence}`,
      );
    } else if (note.suggestion !== undefined)
      md.appendMarkdown(
        "\n\n_Try it yourself first. Choose **Reveal solution** when you want to see one way to write it._",
      );
    return md;
  }

  private contextValue(note: Annotation): string {
    const shown = solutionShown(this.settings.current, note);
    const flags = ["agentide.note", `kind:${note.kind}`];
    if (hintsLeft(note)) flags.push("canHint");
    else if (note.suggestion !== undefined && !shown) flags.push("canReveal");
    if (note.suggestion !== undefined && shown) flags.push("canApply");
    if (["change", "hint", "warning"].includes(note.kind))
      flags.push("canCheck");
    return flags.join(";");
  }

  sync(): void {
    const visible = new Map(openNotes(this.store).map((n) => [n.id, n]));
    for (const [id, l] of [...this.live]) {
      if (visible.has(id)) continue;
      l.thread.dispose();
      this.live.delete(id);
    }
    for (const note of visible.values()) this.show(note);
  }

  private show(note: Annotation): void {
    const meta = kindMeta[note.kind];
    const sig = JSON.stringify([
      note.title,
      note.message,
      note.suggestion,
      note.kind,
      note.startLine,
      note.endLine,
      note.collapsed,
      note.hintsShown,
      this.contextValue(note),
    ]);
    const existing = this.live.get(note.id);
    if (existing?.sig === sig) return;
    const range = new vscode.Range(note.startLine - 1, 0, note.endLine - 1, 0);
    const comment: vscode.Comment = {
      body: this.body(note),
      mode: vscode.CommentMode.Preview,
      author: { name: `AgentIDE Tutor · ${meta.label}` },
    };
    const thread =
      existing?.thread ??
      this.controller.createCommentThread(vscode.Uri.file(note.path), range, [
        comment,
      ]);
    thread.range = range;
    thread.comments = [comment];
    thread.label = note.title;
    thread.contextValue = this.contextValue(note);
    thread.canReply = true;
    if (!existing) {
      thread.collapsibleState = note.collapsed
        ? vscode.CommentThreadCollapsibleState.Collapsed
        : vscode.CommentThreadCollapsibleState.Expanded;
      // a note the tutor just pinned glows briefly (not ones restored when VS Code starts)
      if (Date.now() - note.createdAt < 10_000)
        this.flash?.lines(note.path, note.startLine, note.endLine);
    }
    this.live.set(note.id, { thread, sig });
  }

  // For tests: what the user would see.
  describe(): {
    id: string;
    path: string;
    startLine: number;
    endLine: number;
    label: string;
    contextValue: string;
    body: string;
  }[] {
    return [...this.live].map(([id, l]) => ({
      id,
      path: l.thread.uri.fsPath,
      startLine: l.thread.range!.start.line + 1,
      endLine: l.thread.range!.end.line + 1,
      label: l.thread.label ?? "",
      contextValue: l.thread.contextValue ?? "",
      body: (l.thread.comments[0].body as vscode.MarkdownString).value,
    }));
  }

  threadOf(id: string): vscode.CommentThread | undefined {
    return this.live.get(id)?.thread;
  }

  // Keep stored line numbers in step with edits so notes follow their code.
  private followEdits(e: vscode.TextDocumentChangeEvent): void {
    if (!e.contentChanges.length || e.document.uri.scheme !== "file") return;
    const path = e.document.uri.fsPath;
    const changes = [...e.contentChanges].sort(
      (a, b) => b.range.start.line - a.range.start.line,
    );
    let changed = false;
    const notes = this.store.notes().map((n) => {
      if (n.path !== path || n.status !== "open") return n;
      let s = n.startLine - 1;
      let end = n.endLine - 1;
      for (const c of changes) {
        const delta =
          c.text.split("\n").length -
          1 -
          (c.range.end.line - c.range.start.line);
        if (!delta) continue;
        const pushesDown =
          c.range.end.line < s ||
          (c.range.isEmpty &&
            c.range.start.line === s &&
            c.range.start.character === 0 &&
            c.text.endsWith("\n"));
        if (pushesDown) {
          s += delta;
          end += delta;
        } else if (c.range.start.line <= end) {
          // A deletion can cover the note's first line as well as its last line.
          // Anchor removed text at the replacement, rather than beyond the document.
          if (c.range.start.line < s)
            s =
              c.range.start.line +
              (c.range.end.line === s && c.range.end.character === 0
                ? c.text.split("\n").length - 1
                : 0);
          end =
            c.range.end.line < end
              ? end + delta
              : c.range.start.line + c.text.split("\n").length - 1;
        }
      }
      s = Math.max(0, Math.min(s, e.document.lineCount - 1));
      end = Math.max(s, Math.min(end, e.document.lineCount - 1));
      if (s + 1 === n.startLine && end + 1 === n.endLine) return n;
      changed = true;
      return { ...n, startLine: s + 1, endLine: end + 1 };
    });
    if (changed) this.store.setNotes(notes);
  }

  // --- the buttons

  private resolve(
    arg: NoteArg,
  ): { note: Annotation; text: string } | undefined {
    const thread =
      typeof arg === "object" && arg && "thread" in arg
        ? arg.thread
        : (arg as vscode.CommentThread | undefined);
    const text =
      typeof arg === "object" && arg && "text" in arg
        ? (arg.text ?? "").trim()
        : "";
    const id =
      typeof arg === "string"
        ? arg
        : [...this.live].find(([, l]) => l.thread === thread)?.[0];
    const note = id ? this.store.notes().find((n) => n.id === id) : undefined;
    return note ? { note, text } : undefined;
  }

  private where = (n: Annotation) => `${basename(n.path)} ${noteLines(n)}`;

  async apply(arg: NoteArg): Promise<void> {
    const r = this.resolve(arg);
    const suggestion = r?.note.suggestion;
    if (
      !r ||
      suggestion === undefined ||
      r.note.status !== "open" ||
      !solutionShown(this.settings.current, r.note)
    )
      return;
    const { note } = r;
    const doc = await vscode.workspace.openTextDocument(
      vscode.Uri.file(note.path),
    );
    const start = Math.max(1, Math.min(note.startLine, doc.lineCount));
    const end = Math.max(start, Math.min(note.endLine, doc.lineCount));
    const range = new vscode.Range(
      start - 1,
      0,
      end - 1,
      doc.lineAt(end - 1).range.end.character,
    );
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      doc.uri,
      range,
      suggestionText(suggestion, doc.lineAt(start - 1).text),
    );
    if (await vscode.workspace.applyEdit(edit)) {
      updateAnnotation(this.store, note.id, { status: "applied" });
      this.flash?.lines(
        note.path,
        start,
        start + suggestionText(suggestion, "").split("\n").length - 1,
      );
    }
    else
      void vscode.window.showErrorMessage(
        "Could not apply the suggestion. The note is still open; please try again.",
      );
  }

  check(arg: NoteArg): void {
    const r = this.resolve(arg);
    if (!r) return;
    updateAnnotation(this.store, r.note.id, { status: "applied" });
    this.actions.ask(checkMyWorkPrompt(r.note, this.where(r.note)));
  }

  ask(arg: NoteArg): void {
    const r = this.resolve(arg);
    if (!r) return;
    const prefix = `About your note on ${this.where(r.note)} ("${r.note.title}"): `;
    if (r.text) this.actions.ask(prefix + r.text);
    else this.actions.draft(prefix);
  }

  hint(arg: NoteArg): void {
    const r = this.resolve(arg);
    if (r && hintsLeft(r.note))
      updateAnnotation(this.store, r.note.id, {
        hintsShown: (r.note.hintsShown ?? 0) + 1,
      });
  }

  reveal(arg: NoteArg): void {
    const r = this.resolve(arg);
    if (r) updateAnnotation(this.store, r.note.id, { revealed: true });
  }

  dismiss(arg: NoteArg): void {
    const r = this.resolve(arg);
    if (r) updateAnnotation(this.store, r.note.id, { status: "dismissed" });
  }
}
