// Guided plans: create_plan, the plan tree, Next/Back/go to step, complete_step, Show me/Check my work and Export.
import * as assert from "assert";
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "../../src/commands";
import { MAIN, api, note, p, reset, waitFor } from "./util";
import { existsSync, readFileSync } from "fs";

import type { TutorApi } from "../../src/extension";

describe("the extension", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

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
});
