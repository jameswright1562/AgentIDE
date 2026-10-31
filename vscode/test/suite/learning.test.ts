// The tutor's memory (remember/forget), hint ladders, @ mentions and the learning journal export.
import * as assert from "assert";
import * as vscode from "vscode";

import { COMMANDS, executeCommand } from "../../src/commands";
import type { TutorApi } from "../../src/extension";
import type { FakeLlm } from "../fake-llm";
import {
  fakeLlmHelpers,
  resetWithFake,
  startFakeProvider,
} from "./fake-provider";
import { api, p, reset } from "./util";

describe("newer features", () => {
  let a: TutorApi;
  let fake: FakeLlm;
  let stop: () => Promise<void>;
  const { script } = fakeLlmHelpers(() => fake);

  before(async () => {
    a = await api();
    ({ fake, stop } = await startFakeProvider(a, {
      sessionHeader: "x-opencode-session",
    }));
  });
  beforeEach(() => resetWithFake(a, fake));
  after(async () => {
    await stop();
    await reset(a);
  });

  describe("memory", () => {
    beforeEach(async () => {
      await a.memory.save("user", []);
      await a.memory.save("project", []);
    });

    it("remember and forget store memories, and the prompt includes them", async () => {
      let r = await a.runTool("remember", { text: "Knows Python well; compare to Python.", scope: "user" });
      assert.ok(r.ok, r.result);
      r = await a.runTool("remember", { text: "The app uses SwiftData." });
      assert.ok(r.ok);
      assert.deepStrictEqual(a.memory.list("user").map((m) => m.text), ["Knows Python well; compare to Python."]);
      assert.deepStrictEqual(a.memory.list("project").map((m) => m.text), ["The app uses SwiftData."]);
      // the same text again doesn't duplicate it
      await a.runTool("remember", { text: "the app uses swiftdata." });
      assert.strictEqual(a.memory.list("project").length, 1);

      script([{ content: "ok" }]);
      await a.chat.ask("hi");
      const system = fake.requests[0].body.messages[0].content as string;
      assert.match(system, /## Your memory/);
      assert.match(system, /Knows Python well/);
      assert.ok(fake.requests[0].body.tools.some((t: any) => t.function.name === "remember"));

      const id = a.memory.list("project")[0].id;
      r = await a.runTool("forget", { id });
      assert.ok(r.ok);
      assert.strictEqual(a.memory.list("project").length, 0);
    });

    it("replaces updates a memory in place", async () => {
      await a.runTool("remember", { text: "Goal: a todo app" });
      const id = a.memory.list("project")[0].id;
      await a.runTool("remember", { text: "Goal: a workout tracker", replaces: id });
      assert.deepStrictEqual(a.memory.list("project").map((m) => [m.id, m.text]), [[id, "Goal: a workout tracker"]]);
    });

    it("replaces finds a memory in the other scope: kept there without a scope, moved with one", async () => {
      await a.runTool("remember", { text: "Prefers Python comparisons", scope: "user" });
      const id = a.memory.list("user")[0].id;
      // no scope: the correction stays "about the user", and the old text is gone
      await a.runTool("remember", { text: "Prefers JavaScript comparisons", replaces: id });
      assert.deepStrictEqual(a.memory.list("user").map((m) => [m.id, m.text]), [[id, "Prefers JavaScript comparisons"]]);
      assert.strictEqual(a.memory.list("project").length, 0);
      // a scope of its own moves it there
      await a.runTool("remember", { text: "This project compares to JavaScript", scope: "project", replaces: id });
      assert.strictEqual(a.memory.list("user").length, 0);
      assert.deepStrictEqual(a.memory.list("project").map((m) => m.id), [id]);
    });

    it("turning memory off removes the tools", async () => {
      const cfg = vscode.workspace.getConfiguration("agentide");
      await cfg.update("memory.enabled", false, vscode.ConfigurationTarget.Global);
      try {
        script([{ content: "ok" }]);
        await a.chat.ask("hi");
        assert.ok(!fake.requests[0].body.tools.some((t: any) => t.function.name === "remember"));
      } finally {
        await cfg.update("memory.enabled", undefined, vscode.ConfigurationTarget.Global);
      }
    });
  });

  describe("learning", () => {
    it("a note's hint ladder opens one hint at a time before the solution", async () => {
      const r = await a.runTool("annotate_code", {
        path: "Sources/main.swift",
        start_line: 3,
        kind: "change",
        title: "Wrong operator",
        message: "Look at the operator.",
        hints: ["Which symbol adds?", "Swap one character."],
        suggestion: "    return a + b",
      });
      assert.ok(r.ok, r.result);
      let [t] = a.notes.describe();
      assert.match(t.contextValue, /canHint/);
      assert.doesNotMatch(t.contextValue, /canApply|canReveal/);
      assert.match(t.body, /2 hints left/);
      await executeCommand(COMMANDS.noteHint, t.id);
      [t] = a.notes.describe();
      assert.match(t.body, /Hint 1:\*\* Which symbol adds\?/);
      assert.match(t.contextValue, /canHint/);
      await executeCommand(COMMANDS.noteHint, t.id);
      [t] = a.notes.describe();
      assert.match(t.body, /Hint 2:/);
      assert.doesNotMatch(t.contextValue, /canHint/);
      assert.match(t.contextValue, /canApply/); // balanced mode: the solution after the last hint
      assert.match(t.body, /return a \+ b/);
    });

    it("@ mentions attach a file, the selection and the problems for the model only", async () => {
      script([{ content: "Seen." }]);
      const ed = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(p("Sources/main.swift")));
      ed.selection = new vscode.Selection(1, 0, 2, 5);
      await a.chat.ask("Compare @file:hello.py with @selection please");
      const user = fake.requests[0].body.messages.at(-1).content as string;
      assert.match(user, /^Compare @file:hello\.py with @selection please\n\n<attached>/);
      assert.match(user, /### @file hello\.py\n1\| print\("hello from python"\)/);
      assert.match(user, /### @selection Sources\/main\.swift lines 2-3/);
      assert.strictEqual((a.chat.entries()[0] as any).content, "Compare @file:hello.py with @selection please");
    });

    it("exports a learning journal with concepts, notes, memories and plans", async () => {
      const { journalMarkdown } = await import("../../../src/core/journal");
      const md = journalMarkdown({
        concepts: [{ id: "1", name: "Optionals", summary: "A value or nil.", language: "Swift", learnedAt: 0, confidence: 3 }],
        notes: [{ id: "n", path: p("Sources/main.swift"), startLine: 3, endLine: 3, kind: "change", title: "Fix add", message: "Use +", status: "open", collapsed: false, revealed: false, createdAt: 0 }],
        memories: [{ id: "m", text: "Knows Python", scope: "user", createdAt: 0 }],
        plans: { plans: [{ id: "p", title: "Calculator", summary: "", current: 0, createdAt: 0, steps: [{ id: "s", title: "Add", goal: "", details: "", files: [], status: "done" }] }], activePlanId: "p" },
        folders: a.host.folders(),
        now: 0,
      });
      assert.match(md, /\*\*Optionals\*\* ★★★☆☆/);
      assert.match(md, /`Sources\/main\.swift:3` · Change this/);
      assert.match(md, /- Knows Python _\(about you\)_/);
      assert.match(md, /### Calculator — 1 of 1 steps done\n\n- \[x\] 1\. Add/);
    });
  });
});
