// edit_file at the start and end of a file, and the Compare button on an edit's OK card.
import * as assert from "assert";
import * as vscode from "vscode";

import type { TutorApi } from "../../src/extension";
import type { FakeLlm } from "../fake-llm";
import {
  fakeLlmHelpers,
  resetWithFake,
  startFakeProvider,
} from "./fake-provider";
import { api, pendingConfirm, reset, text, waitFor, writeText } from "./util";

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

  describe("edit_file at the edges of a file", () => {
    it("appends after the last line of a file without a final newline", async () => {
      writeText("tail3.txt", "a\nb");
      const r = await a.runTool("edit_file", { path: "tail3.txt", start_line: 3, end_line: 2, old_text: "", new_text: "c" });
      assert.ok(r.ok, r.result);
      assert.strictEqual(text("tail3.txt"), "a\nb\nc");
    });

    it("appends after the last line of a file that ends with a newline", async () => {
      writeText("tail4.txt", "a\nb\n");
      const r = await a.runTool("edit_file", { path: "tail4.txt", start_line: 3, end_line: 2, old_text: "", new_text: "c" });
      assert.ok(r.ok, r.result);
      assert.strictEqual(text("tail4.txt"), "a\nb\nc\n");
    });

    it("refuses line numbers past the end instead of overwriting the last line", async () => {
      writeText("tail5.txt", "a\nb\n");
      const r = await a.runTool("edit_file", { path: "tail5.txt", start_line: 20, end_line: 22, old_text: "", new_text: "X" });
      assert.strictEqual(r.ok, false);
      assert.match(r.result, /past the end/);
      assert.strictEqual(text("tail5.txt"), "a\nb\n");
    });

    it("treats a missing end_line as an insert", async () => {
      writeText("tail6.txt", "a\nb\n");
      const r = await a.runTool("edit_file", { path: "tail6.txt", start_line: 2, old_text: "", new_text: "between" });
      assert.ok(r.ok, r.result);
      assert.strictEqual(text("tail6.txt"), "a\nbetween\nb\n");
    });
  });

  describe("edit cards", () => {
    it("Compare opens VS Code's diff view of the proposed edit", async () => {
      script([
        { tools: [{ name: "edit_file", args: { path: "Sources/main.swift", start_line: 3, end_line: 3, old_text: "    return a - b", new_text: "    return a + b" } }] },
        { content: "done" },
      ]);
      const turn = a.chat.ask("fix it for me");
      const card = await waitFor(() => pendingConfirm(a), "the edit card");
      assert.strictEqual((card as any).startLine, 3);
      (a.chat as any).onMessage({ type: "diff", id: card.id }); // what the card's Compare button sends
      await waitFor(
        () => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff,
        "the diff tab",
      );
      const input = vscode.window.tabGroups.activeTabGroup.activeTab!.input as vscode.TabInputTextDiff;
      const right = await vscode.workspace.openTextDocument(input.modified);
      assert.match(right.getText(), /return a \+ b/);
      assert.match(text("Sources/main.swift"), /return a - b/, "nothing written before the OK");
      a.chat.tutor.answerConfirm(card.id, "denied");
      await turn;
    });
  });
});
