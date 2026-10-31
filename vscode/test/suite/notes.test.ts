// Notes (comment threads): annotate_code, Apply, Dismiss, hints-first mode and how notes follow edits to the code.
import * as assert from "assert";
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "../../src/commands";
import { MAIN, api, note, p, reset, waitFor } from "./util";

import type { TutorApi } from "../../src/extension";

describe("the extension", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  describe("notes", () => {
    it("annotate_code opens the file and creates a comment thread at the right lines", async () => {
      const r = await a.runTool("annotate_code", note);
      assert.ok(r.ok, r.result);
      assert.strictEqual(
        vscode.window.activeTextEditor?.document.uri.fsPath,
        p(MAIN),
      );
      const threads = a.notes.describe();
      assert.strictEqual(threads.length, 1);
      const t = threads[0];
      assert.strictEqual(t.path, p(MAIN));
      assert.deepStrictEqual([t.startLine, t.endLine], [3, 3]);
      assert.strictEqual(t.label, "Wrong operator");
      assert.match(t.body, /This should add, not subtract\./);
      assert.match(t.body, /One way to write it/);
      assert.match(t.body, /```swift\n {4}return a \+ b\n```/);
      assert.match(t.contextValue, /kind:change/);
      assert.match(t.contextValue, /canApply/);
      assert.match(t.contextValue, /canCheck/);
      assert.ok(
        vscode.window.activeTextEditor!.visibleRanges.some((v) =>
          v.contains(new vscode.Position(2, 0)),
        ),
      );
    });

    it("annotate_code on several lines clamps to the file and a new note on the same lines replaces the old one", async () => {
      await a.runTool("annotate_code", {
        ...note,
        start_line: 2,
        end_line: 999,
      });
      let [t] = a.notes.describe();
      assert.deepStrictEqual([t.startLine, t.endLine], [2, 12]); // 11 lines plus VS Code's empty last line
      await a.runTool("annotate_code", {
        ...note,
        start_line: 2,
        end_line: 999,
        title: "Second",
      });
      assert.strictEqual(a.notes.describe().length, 1);
      [t] = a.notes.describe();
      assert.strictEqual(t.label, "Second");
    });

    it("Apply suggestion edits the text and clears the thread", async () => {
      await a.runTool("annotate_code", note);
      const id = a.notes.describe()[0].id;
      await executeCommand(COMMANDS.noteApply, {
        thread: a.notes.threadOf(id),
        text: "",
      });
      const doc = vscode.window.activeTextEditor!.document;
      assert.strictEqual(doc.lineAt(2).text, "    return a + b");
      assert.strictEqual(
        doc.lineAt(1).text,
        "func add(_ a: Int, _ b: Int) -> Int {",
      );
      assert.strictEqual(a.notes.describe().length, 0);
      assert.strictEqual(
        a.store.notes().find((n) => n.id === id)?.status,
        "applied",
      );
      assert.ok(
        doc.isDirty,
        "applying edits the buffer like in the app; saving is up to the user",
      );
    });

    it("Apply keeps the indentation when the model dropped it", async () => {
      await a.runTool("annotate_code", { ...note, suggestion: "return a + b" });
      const id = a.notes.describe()[0].id;
      await executeCommand(COMMANDS.noteApply, id);
      assert.strictEqual(
        vscode.window.activeTextEditor!.document.lineAt(2).text,
        "    return a + b",
      );
    });

    it("notes follow their code when lines are inserted above", async () => {
      await a.runTool("annotate_code", note);
      const ed = vscode.window.activeTextEditor!;
      await ed.edit((b) =>
        b.insert(new vscode.Position(0, 0), "// one\n// two\n"),
      );
      await waitFor(
        () => a.notes.describe()[0]?.startLine === 5,
        "the note to move down two lines",
      );
      assert.strictEqual(a.store.notes()[0].startLine, 5);
    });

    it("deleting across a note start anchors it inside the remaining document", async () => {
      await a.runTool("annotate_code", { ...note, start_line: 3, end_line: 7 });
      const ed = vscode.window.activeTextEditor!;
      await ed.edit((b) => b.delete(new vscode.Range(1, 0, 5, 0)));
      await waitFor(
        () => a.notes.describe()[0]?.startLine === 2,
        "the overlapped note to move to the deletion",
      );
      assert.strictEqual(a.notes.describe()[0].endLine, 3);
      assert.ok(a.store.notes()[0].endLine <= ed.document.lineCount);
    });

    it("deleting the entire document clamps note ranges and applying remains safe", async () => {
      await a.runTool("annotate_code", {
        ...note,
        start_line: 7,
        end_line: 10,
      });
      const ed = vscode.window.activeTextEditor!;
      await ed.edit((b) =>
        b.delete(
          new vscode.Range(
            new vscode.Position(0, 0),
            ed.document.positionAt(ed.document.getText().length),
          ),
        ),
      );
      await waitFor(
        () => a.notes.describe()[0]?.startLine === 1,
        "the note to clamp to line one",
      );
      assert.strictEqual(a.notes.describe()[0].endLine, 1);
      await a.notes.apply(a.notes.describe()[0].id);
      assert.strictEqual(ed.document.getText(), "    return a + b");
    });

    it("deleting up to a note boundary preserves its surviving code location", async () => {
      await a.runTool("annotate_code", note);
      const ed = vscode.window.activeTextEditor!;
      await ed.edit((b) =>
        b.replace(new vscode.Range(0, 0, 2, 0), "// replacement\n"),
      );
      await waitFor(
        () => a.notes.describe()[0]?.startLine === 2,
        "the note to follow its surviving line",
      );
      assert.strictEqual(
        ed.document.lineAt(a.notes.describe()[0].startLine - 1).text,
        "    return a - b",
      );
    });

    it("an already-applied suggestion cannot be applied twice by a stale action", async () => {
      await a.runTool("annotate_code", note);
      const id = a.notes.describe()[0].id;
      await a.notes.apply(id);
      const ed = vscode.window.activeTextEditor!;
      await ed.edit((b) =>
        b.replace(ed.document.lineAt(2).range, "    return 42"),
      );
      await a.notes.apply(id);
      assert.strictEqual(ed.document.lineAt(2).text, "    return 42");
    });

    it("Dismiss and clear_notes remove threads", async () => {
      await a.runTool("annotate_code", note);
      await a.runTool("annotate_code", {
        ...note,
        start_line: 7,
        title: "Other",
      });
      assert.strictEqual(a.notes.describe().length, 2);
      await executeCommand(COMMANDS.noteDismiss, a.notes.describe()[0].id);
      assert.strictEqual(a.notes.describe().length, 1);
      const r = await a.runTool("clear_notes", {});
      assert.match(r.result, /Cleared 1/);
      assert.strictEqual(a.notes.describe().length, 0);
    });

    it('"I\'ve done it" and "Ask about this" talk to the chat', async () => {
      const asked: string[] = [];
      const realAsk = a.chat.ask.bind(a.chat);
      const realDraft = a.chat.draft.bind(a.chat);
      const drafts: string[] = [];
      a.chat.ask = async (t: string) => void asked.push(t);
      a.chat.draft = (t: string) => void drafts.push(t);
      try {
        await a.runTool("annotate_code", note);
        const id = a.notes.describe()[0].id;
        await executeCommand(COMMANDS.noteAsk, {
          thread: a.notes.threadOf(id),
          text: "",
        });
        assert.match(
          drafts[0],
          /About your note on main\.swift line 3 \("Wrong operator"\): $/,
        );
        await executeCommand(COMMANDS.noteAsk, {
          thread: a.notes.threadOf(id),
          text: "why minus?",
        });
        assert.match(asked[0], /"Wrong operator"\): why minus\?$/);
        await executeCommand(COMMANDS.noteCheck, id);
        assert.match(
          asked[1],
          /I've had a go at the note "Wrong operator" on main\.swift line 3\. Can you check my change\?/,
        );
        assert.strictEqual(a.notes.describe().length, 0);
      } finally {
        a.chat.ask = realAsk;
        a.chat.draft = realDraft;
      }
    });

    it("hints-first mode hides the solution until revealed", async () => {
      const cfg = vscode.workspace.getConfiguration("agentide");
      await cfg.update(
        "learning.strictness",
        "hints",
        vscode.ConfigurationTarget.Global,
      );
      await a.settings.reload();
      try {
        await a.runTool("annotate_code", note);
        let t = a.notes.describe()[0];
        assert.ok(!t.body.includes("return a + b"));
        assert.match(t.body, /Try it yourself first/);
        assert.match(t.contextValue, /canReveal/);
        assert.ok(!/canApply/.test(t.contextValue));
        await a.notes.apply(t.id);
        assert.strictEqual(
          vscode.window.activeTextEditor!.document.lineAt(2).text,
          "    return a - b",
          "a hidden suggestion cannot be applied before reveal",
        );
        await executeCommand(COMMANDS.noteReveal, t.id);
        t = a.notes.describe()[0];
        assert.match(t.body, /return a \+ b/);
        assert.match(t.contextValue, /canApply/);
      } finally {
        await cfg.update(
          "learning.strictness",
          undefined,
          vscode.ConfigurationTarget.Global,
        );
        await a.settings.reload();
      }
    });
  });
});
