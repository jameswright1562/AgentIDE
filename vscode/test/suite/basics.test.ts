// Tools, notes (comment threads), plans and run_file, driven the way the tutor drives them.
import * as assert from "assert";
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "../../src/commands";
import { api, p, reset, text, waitFor, writeText } from "./util";
import { existsSync, readFileSync } from "fs";

import type { TutorApi } from "../../src/extension";

const MAIN = "Sources/main.swift";
const note = {
  path: MAIN,
  start_line: 3,
  kind: "change",
  title: "Wrong operator",
  message: "This should add, not subtract.\n\nUse `+`.",
  suggestion: "    return a + b",
};

describe("the extension", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  it("activates and registers its commands", async () => {
    assert.ok(
      vscode.extensions.getExtension("agentide.agentide-tutor")?.isActive,
    );
    const all = await vscode.commands.getCommands(true);
    for (const c of [
      "agentide.chat.new",
      "agentide.chat.pickModel",
      "agentide.chat.export",
      "agentide.theme.apply",
      "agentide.plan.next",
      "agentide.plan.back",
      "agentide.plan.export",
      "agentide.note.apply",
      "agentide.setApiKey",
      "agentide.chat.focus",
      "agentide.plan.focus",
    ])
      assert.ok(all.includes(c), `missing command ${c}`);
    assert.strictEqual(a.settings.current.chat.providerId, "openai");
    assert.ok(
      a.settings.current.providers.some(
        (x) => x.kind === "claude-subscription",
      ),
    );
  });

  it("bundles a valid theme and applies it only on request", async () => {
    const extension = vscode.extensions.getExtension(
      "agentide.agentide-tutor",
    )!;
    const contribution = extension.packageJSON.contributes.themes.find(
      (t: { id: string }) => t.id === "AgentIDE Midnight",
    );
    assert.strictEqual(contribution.label, "AgentIDE Midnight");
    assert.strictEqual(contribution.uiTheme, "vs-dark");
    const theme = JSON.parse(
      readFileSync(
        vscode.Uri.joinPath(extension.extensionUri, contribution.path).fsPath,
        "utf8",
      ),
    );
    assert.strictEqual(theme.colors["editor.background"], "#0f131b");
    assert.strictEqual(theme.colors["sideBar.background"], "#11151e");
    assert.strictEqual(theme.colors["charts.purple"], "#c792ea");
    assert.ok(theme.semanticHighlighting);
    assert.ok(theme.tokenColors.length > 10);
    for (const color of Object.values(theme.colors))
      assert.match(String(color), /^#[\da-f]{6}([\da-f]{2})?$/i);
    const config = vscode.workspace.getConfiguration("workbench");
    const previous = config.inspect<string>("colorTheme")?.globalValue;
    assert.notStrictEqual(
      config.get("colorTheme"),
      "AgentIDE Midnight",
      "activation must not replace the current theme",
    );
    try {
      await executeCommand(COMMANDS.themeApply);
      await waitFor(
        () =>
          vscode.workspace.getConfiguration("workbench").get("colorTheme") ===
          "AgentIDE Midnight",
        "the bundled theme to be selected",
      );
    } finally {
      await config.update(
        "colorTheme",
        previous,
        vscode.ConfigurationTarget.Global,
      );
    }
  });

  describe("tools and notes", () => {
    it("open_file switches to the file and reveals the line", async () => {
      const r = await a.runTool("open_file", { path: MAIN, line: 6 });
      assert.ok(r.ok, r.result);
      const ed = vscode.window.activeTextEditor!;
      assert.strictEqual(ed.document.uri.fsPath, p(MAIN));
      assert.strictEqual(ed.selection.active.line, 5);
      assert.ok(
        ed.visibleRanges.some((v) => v.contains(new vscode.Position(5, 0))),
      );
    });

    it("open_file reports a missing file", async () => {
      const r = await a.runTool("open_file", { path: "nope.swift" });
      assert.strictEqual(r.ok, false);
    });

    it("open_file reports a folder it can't open, rather than claiming it did", async () => {
      const r = await a.runTool("open_file", { path: "Sources" });
      assert.strictEqual(r.ok, false);
      assert.match(r.result, /couldn't be opened/);
    });

    it("run_command refuses a folder that doesn't exist and runs nothing", async () => {
      const r = await a.runTool("run_command", {
        command: "echo should-not-run",
        cwd: "no-such-folder",
      });
      assert.strictEqual(r.ok, false);
      assert.match(r.result, /does not exist, so nothing was run/);
      assert.strictEqual(a.host.lastRun(), null);
    });

    it("read_file numbers the lines, list_files and search_code see the project", async () => {
      const read = await a.runTool("read_file", {
        path: MAIN,
        start_line: 2,
        end_line: 3,
      });
      assert.match(read.result, /^ ?2\| func add/m);
      assert.match(read.result, /^ ?3\|     return a - b/m);
      const list = await a.runTool("list_files", {});
      assert.ok(list.result.split("\n").includes(MAIN), list.result);
      assert.ok(!list.result.includes("node_modules"));
      const hits = await a.runTool("search_code", { query: "greet" });
      assert.match(hits.result, /Sources\/main\.swift:6: func greet/);
    });

    it("read_file sees unsaved edits", async () => {
      await a.runTool("open_file", { path: MAIN });
      const ed = vscode.window.activeTextEditor!;
      await ed.edit((b) => b.insert(new vscode.Position(0, 0), "// unsaved\n"));
      assert.ok(ed.document.isDirty);
      const r = await a.runTool("read_file", {
        path: MAIN,
        start_line: 1,
        end_line: 1,
      });
      assert.match(r.result, /1\| \/\/ unsaved/);
    });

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

    it("create_file makes and opens a file; edit_file edits and saves it", async () => {
      const made = await a.runTool("create_file", {
        path: "lessons/01-intro.swift",
        content: "// TODO\nlet x = 1\n",
      });
      assert.ok(made.ok, made.result);
      assert.strictEqual(
        text("lessons/01-intro.swift"),
        "// TODO\nlet x = 1\n",
      );
      assert.strictEqual(
        vscode.window.activeTextEditor?.document.uri.fsPath,
        p("lessons/01-intro.swift"),
      );
      assert.strictEqual(
        (
          await a.runTool("create_file", {
            path: "lessons/01-intro.swift",
            content: "x",
          })
        ).ok,
        false,
      );

      const r = await a.runTool("edit_file", {
        path: MAIN,
        start_line: 3,
        end_line: 3,
        old_text: "    return a - b",
        new_text: "    return a + b",
      });
      assert.ok(r.ok, r.result);
      assert.match(r.result, /3\|     return a \+ b/);
      assert.strictEqual(text(MAIN).split("\n")[2], "    return a + b");
      const ins = await a.runTool("edit_file", {
        path: MAIN,
        start_line: 1,
        end_line: 0,
        old_text: "",
        new_text: "// header",
      });
      assert.ok(ins.ok, ins.result);
      assert.strictEqual(text(MAIN).split("\n")[0], "// header");
      assert.strictEqual(text(MAIN).split("\n")[1], "// A tiny calculator");
    });

    it("edit_file refuses a stale old_text and leaves the file unchanged", async () => {
      const before = text(MAIN);
      const stale = await a.runTool("edit_file", {
        path: MAIN,
        start_line: 3,
        end_line: 3,
        old_text: "    return a * 99",
        new_text: "    return a / b",
      });
      assert.strictEqual(stale.ok, false);
      assert.match(stale.result, /file changed/);
      assert.match(stale.result, /Lines \d+-\d+ now read:/);
      assert.strictEqual(text(MAIN), before, "a refused edit changes nothing");

      const missing = await a.runTool("edit_file", {
        path: MAIN,
        start_line: 3,
        end_line: 3,
        new_text: "    return a / b",
      });
      assert.strictEqual(missing.ok, false);
      assert.match(missing.result, /old_text is required/);
      assert.strictEqual(text(MAIN), before);
    });

    it("record_concept stores the concept", async () => {
      const r = await a.runTool("record_concept", {
        name: "Operators",
        summary: "plus and minus",
        confidence: 4,
      });
      assert.ok(r.ok);
      assert.strictEqual(a.settings.current.concepts.at(-1)?.name, "Operators");
      await a.settings.saveConcepts([]);
    });
  });

  describe("guided plans", () => {
    const steps = [
      {
        title: "Fix add",
        goal: "Make add add",
        details: "Change `-` to `+`.",
        files: [MAIN],
        verify: "It prints 5",
        phase: "Phase 1: bugs",
      },
      {
        title: "Add a double function",
        details: "In web/app.ts",
        files: ["web/app.ts"],
        verify: "double(2) is 4",
        phase: "Phase 1: bugs",
      },
      {
        title: "Celebrate",
        details: "Party",
        optional: true,
        phase: "Phase 2: later",
      },
    ];
    const setup = async () => {
      const r = await a.runTool("create_plan", {
        title: "Fix the calculator",
        summary: "## What we are building\nA working calculator",
        steps,
      });
      assert.ok(r.ok, r.result);
      await a.runTool("annotate_code", {
        ...note,
        step: 1,
        title: "Step one note",
      });
      await a.runTool("annotate_code", {
        path: "web/app.ts",
        start_line: 2,
        kind: "change",
        title: "Step two note",
        message: "Use 2",
        step: 2,
      });
    };

    it("create_plan builds steps; only the current step's notes show", async () => {
      await setup();
      const plan = a.store.plan()!;
      assert.strictEqual(plan.steps.length, 3);
      assert.strictEqual(plan.current, 0);
      assert.deepStrictEqual(
        plan.steps.map((s) => s.status),
        ["todo", "todo", "todo"],
      );
      assert.strictEqual(plan.steps[0].files[0], p(MAIN));
      assert.deepStrictEqual(
        a.notes.describe().map((t) => t.label),
        ["Step one note"],
      );
      assert.strictEqual(
        a.store.notes().length,
        2,
        "the step 2 note is saved, just hidden",
      );
      assert.strictEqual(
        vscode.window.activeTextEditor?.document.uri.fsPath,
        p(MAIN),
        "pinning a later step's note doesn't switch the editor to its file",
      );
    });

    it("the tree groups steps by phase with statuses", async () => {
      await setup();
      const plans = a.plan.getChildren() as any[];
      assert.strictEqual(plans.length, 1);
      assert.strictEqual(plans[0].kind, "plan");
      const roots = a.plan.getChildren(plans[0]) as any[];
      assert.deepStrictEqual(
        roots.map((n) => n.name),
        ["Phase 1: bugs", "Phase 2: later"],
      );
      const kids = a.plan.getChildren(roots[0]) as any[];
      assert.deepStrictEqual(
        kids.map((n) => n.index),
        [0, 1],
      );
      const item = a.plan.getTreeItem(kids[0]);
      assert.strictEqual(item.label, "1. Fix add");
      assert.strictEqual(item.description, "1 note");
      assert.strictEqual(
        item.collapsibleState,
        vscode.TreeItemCollapsibleState.Expanded,
        "the current step shows its details",
      );
      assert.ok(
        a.plan.getChildren(kids[0]).length >= 3,
        "goal, details, done-when, files",
      );
      assert.strictEqual(
        a.plan.getTreeItem(kids[1]).collapsibleState,
        vscode.TreeItemCollapsibleState.None,
      );
    });

    it("Next marks the step done, moves on and shows only that step's notes", async () => {
      await setup();
      await executeCommand(COMMANDS.planNext);
      const plan = a.store.plan()!;
      assert.strictEqual(plan.current, 1);
      assert.strictEqual(plan.steps[0].status, "done");
      assert.deepStrictEqual(
        a.notes.describe().map((t) => t.label),
        ["Step two note"],
      );
      await waitFor(
        () =>
          vscode.window.activeTextEditor?.document.uri.fsPath ===
          p("web/app.ts"),
        "the editor to show step 2's file",
      );
      assert.strictEqual(
        vscode.window.activeTextEditor!.selection.active.line,
        1,
      );
    });

    it("Back returns to the previous step and its notes", async () => {
      await setup();
      await executeCommand(COMMANDS.planNext);
      await executeCommand(COMMANDS.planBack);
      assert.strictEqual(a.store.plan()!.current, 0);
      assert.deepStrictEqual(
        a.notes.describe().map((t) => t.label),
        ["Step one note"],
      );
      await executeCommand(COMMANDS.planBack); // already first: stays
      assert.strictEqual(a.store.plan()!.current, 0);
    });

    it("going to a step by clicking it works, and complete_step marks it done", async () => {
      await setup();
      await executeCommand(COMMANDS.planGoToStep, 2);
      assert.strictEqual(a.store.plan()!.current, 2);
      assert.strictEqual(a.notes.describe().length, 0);
      const r = await a.runTool("complete_step", { step: 3 });
      assert.ok(r.ok);
      assert.strictEqual(a.store.plan()!.steps[2].status, "done");
      assert.strictEqual(
        (await a.runTool("complete_step", { step: 9 })).ok,
        false,
      );
    });

    it("Next on the last step finishes without going past the end", async () => {
      await setup();
      await executeCommand(COMMANDS.planGoToStep, 2);
      await executeCommand(COMMANDS.planNext);
      assert.strictEqual(a.store.plan()!.current, 2);
      assert.strictEqual(a.store.plan()!.steps[2].status, "done");
    });

    it("Show me where and Check my work ask the tutor", async () => {
      const asked: string[] = [];
      const real = a.chat.ask.bind(a.chat);
      a.chat.ask = async (t: string) => void asked.push(t);
      try {
        await setup();
        await executeCommand(COMMANDS.planShowMe);
        assert.match(
          asked[0],
          /Explain step 1 \("Fix add"\)/,
          "step 1 already has notes",
        );
        await executeCommand(COMMANDS.planNext);
        a.store.setNotes(
          a.store.notes().filter((n) => n.title !== "Step two note"),
        );
        await executeCommand(COMMANDS.planShowMe);
        assert.match(
          asked[1],
          /For step 2 \("Add a double function"\) of the plan, pin notes \(annotate_code with step 2\)/,
        );
        await executeCommand(COMMANDS.planCheck);
        assert.match(
          asked[2],
          /I've done step 2 .* call complete_step with step 2/,
        );
      } finally {
        a.chat.ask = real;
      }
    });

    it("Export writes PLAN-<slug>.md with steps and note locations", async () => {
      await setup();
      const path = await executeCommand(COMMANDS.planExport);
      assert.strictEqual(path, p("PLAN-fix-the-calculator.md"));
      assert.ok(existsSync(path));
      const md = readFileSync(path, "utf8");
      assert.match(md, /^# Fix the calculator/);
      assert.match(md, /## Phase 1: bugs/);
      assert.match(md, /### 1\. Fix add/);
      assert.match(md, /### 3\. Celebrate \(optional\)/);
      assert.match(md, /`Sources\/main\.swift:3` — Step one note/);
      assert.match(md, /\*\*Done when:\*\* It prints 5/);
      assert.strictEqual(
        vscode.window.activeTextEditor?.document.uri.fsPath,
        path,
      );
    });

    it("a new plan preserves earlier plans and notes across store reloads", async () => {
      await setup();
      await a.runTool("create_plan", {
        title: "Second",
        summary: "",
        steps: [{ title: "Only", details: "x" }],
      });
      assert.strictEqual(a.store.plan()!.title, "Second");
      assert.strictEqual(a.store.notes().filter((n) => n.stepId).length, 2);
      assert.strictEqual(a.store.planState().plans.length, 2);
      const { ExtStore } = await import("../../src/store");
      const again = new ExtStore((a as any).store["state"]);
      assert.strictEqual(again.plan()?.title, "Second");
      assert.strictEqual(again.planState().plans.length, 2);
    });
  });

  describe("multiple saved plans", () => {
    it("switches progress and same-range notes independently; deletes only the active plan", async () => {
      const { deletePlan } = await import("../../../src/core/plan");
      const make = async (title: string) => {
        await a.runTool("create_plan", {
          title,
          summary: "",
          steps: [{ title: "One" }, { title: "Two" }],
        });
        await a.runTool("annotate_code", { ...note, title, step: 1 });
        return a.store.plan()!;
      };
      const first = await make("First");
      await executeCommand(COMMANDS.planNext);
      const second = await make("Second");
      assert.strictEqual(
        a.store.notes().filter((n) => n.status === "open").length,
        2,
      );
      assert.deepStrictEqual(
        a.notes.describe().map((n) => n.label),
        ["Second"],
      );
      const roots = a.plan.getChildren();
      assert.strictEqual(roots.length, 2);
      const secondStep = a.plan.getChildren(roots[1])[0] as any;
      await executeCommand(COMMANDS.planActivate, first.id);
      assert.strictEqual(a.store.plan()?.current, 1);
      assert.strictEqual(a.store.plan()?.steps[0].status, "done");
      await executeCommand(COMMANDS.planGoToStep, 0, second.id);
      assert.strictEqual(
        a.store.plan()?.current,
        1,
        "stale step commands must be ignored",
      );
      await executeCommand(COMMANDS.planActivate, "missing");
      assert.strictEqual(a.store.plan()?.id, first.id);
      assert.deepStrictEqual(a.plan.getChildren(secondStep), []);
      await executeCommand(COMMANDS.planBack);
      assert.deepStrictEqual(
        a.notes.describe().map((n) => n.label),
        ["First"],
      );
      await executeCommand(COMMANDS.planActivate, second.id);
      await a.runTool("annotate_code", {
        ...note,
        title: "Replacement",
        step: 1,
      });
      assert.strictEqual(
        a.store.notes().filter((n) => n.status === "open").length,
        2,
      );
      deletePlan(a.host);
      assert.strictEqual(a.store.plan()?.id, first.id);
      assert.deepStrictEqual(
        a.store
          .notes()
          .filter((n) => n.status === "open")
          .map((n) => n.title),
        ["First"],
      );
      deletePlan(a.host);
      assert.deepStrictEqual(a.store.planState(), {
        plans: [],
        activePlanId: null,
      });
    });

    it("blocks user plan changes during a tutor turn", async () => {
      await a.runTool("create_plan", {
        title: "First",
        steps: [{ title: "One" }, { title: "Two" }],
      });
      const first = a.store.plan()!;
      await a.runTool("create_plan", {
        title: "Second",
        steps: [{ title: "One" }, { title: "Two" }],
      });
      const second = a.store.plan()!;
      a.chat.setBusy(true);
      try {
        await executeCommand(COMMANDS.planActivate, first.id);
        await executeCommand(COMMANDS.planNext);
        await executeCommand(COMMANDS.planGoToStep, 1);
        await executeCommand(COMMANDS.planDelete);
        assert.strictEqual(a.store.plan()?.id, second.id);
        assert.strictEqual(a.store.plan()?.current, 0);
        assert.strictEqual(a.store.plan()?.steps[0].status, "todo");
        assert.strictEqual(a.store.planState().plans.length, 2);
      } finally {
        a.chat.setBusy(false);
      }
    });

    it("migrates legacy state, persists selection and never resurrects a deleted plan", async () => {
      const { ExtStore } = await import("../../src/store");
      await a.runTool("create_plan", {
        title: "Legacy",
        steps: [{ title: "One" }],
      });
      await a.runTool("annotate_code", { ...note, step: 1 });
      const legacy = a.store.plan()!;
      const notes = a.store.notes();
      const values = new Map<string, unknown>([
        ["agentide.plan", legacy],
        ["agentide.notes", notes],
      ]);
      const state: vscode.Memento = {
        keys: () => [...values.keys()],
        get: ((key: string, fallback?: unknown) =>
          values.has(key)
            ? values.get(key)
            : fallback) as vscode.Memento["get"],
        update: async (key, value) => {
          values.set(key, value);
        },
      };
      const store = new ExtStore(state);
      assert.deepStrictEqual(store.plan(), legacy);
      assert.deepStrictEqual(store.notes(), notes);
      const second = { ...legacy, id: "second", title: "Second" };
      store.setPlan(second);
      store.setPlan({
        ...legacy,
        steps: legacy.steps.map((step) => ({
          ...step,
          status: "done" as const,
        })),
      });
      const again = new ExtStore(state);
      assert.strictEqual(again.planState().plans.length, 2);
      assert.strictEqual(again.plan()?.id, legacy.id);
      assert.strictEqual(again.plan()?.steps[0].status, "done");
      again.setPlan(null);
      assert.deepStrictEqual(new ExtStore(state).planState(), {
        plans: [],
        activePlanId: null,
      });
    });
  });

  describe("run_file", () => {
    it("runs a file and captures its output and exit code", async () => {
      const r = await a.runTool("run_file", { path: "hello.py" });
      assert.ok(r.ok, r.result);
      assert.match(r.result, /Exit code: 0/);
      assert.match(
        r.result,
        /Exit code: 0\nhello from python\n?$/,
        "no stray shell prompt marks",
      );
      assert.strictEqual(a.host.lastRun()?.state, "done");
      assert.strictEqual(
        a.host.lastRun()?.command,
        `python3 '${p("hello.py")}'`,
      );
      console.log(
        `      (captured through the ${a.host.runner.via === "terminal" ? "integrated terminal with shell integration" : "child-process fallback"})`,
      );
    });

    it("the child-process fallback captures output and exit codes too", async () => {
      a.host.runner.forceProcess = true;
      try {
        const ok = await a.runTool("run_file", { path: "hello.py" });
        assert.strictEqual(a.host.runner.via, "process");
        assert.match(ok.result, /Exit code: 0\nhello from python/);
        const bad = await a.runTool("run_file", { path: "fail.py" });
        assert.match(bad.result, /Exit code: 3/);
        assert.match(bad.result, /boom/);
      } finally {
        a.host.runner.forceProcess = false;
      }
    });

    it("reports failures: exit code and stderr", async () => {
      const r = await a.runTool("run_file", { path: "fail.py" });
      assert.strictEqual(
        a.host.runner.via,
        "terminal",
        "a real terminal is used again after the fallback",
      );
      assert.strictEqual(r.ok, false);
      assert.match(r.result, /Exit code: 3/);
      assert.match(r.result, /about to fail/);
      assert.match(r.result, /boom/);
    });

    it("runs the active file when no path is given and uses the project folder", async () => {
      await a.runTool("open_file", { path: "hello.py" });
      const r = await a.runTool("run_file", {});
      assert.match(r.result, /hello from python/);
    });

    it("runs Swift (swift <file>) and sees compile output", async function () {
      this.timeout(120_000);
      const r = await a.runTool("run_file", { path: MAIN });
      assert.match(r.result, /2 \+ 3 = -1/, r.result); // the bug in the fixture
      assert.match(r.result, /Hello, Ada/);
    });

    it("says so for unknown file types", async () => {
      writeText("notes.xyz", "x");
      const r = await a.runTool("run_file", { path: "notes.xyz" });
      assert.strictEqual(r.ok, false);
      assert.match(r.result, /Don't know how to run \.xyz/);
    });
  });
});
