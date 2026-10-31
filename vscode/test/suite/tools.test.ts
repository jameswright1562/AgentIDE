// The editor tools the tutor calls: open_file, run_command, read_file, create_file, edit_file and record_concept.
import * as assert from "assert";
import * as vscode from "vscode";

import { MAIN, api, p, reset, text } from "./util";

import type { TutorApi } from "../../src/extension";

describe("the extension", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  describe("tools", () => {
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
});
