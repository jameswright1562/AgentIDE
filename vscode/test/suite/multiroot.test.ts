// A workspace with two folders ("ios" and "web", opened from a .code-workspace file), as in the app.
import * as assert from "assert";
import { existsSync } from "fs";
import { join } from "path";
import * as vscode from "vscode";
import { COMMANDS, executeCommand } from "../../src/commands";
import type { TutorApi } from "../../src/extension";
import { startFakeLlm, type FakeLlm } from "../fake-llm";
import { api, reset, useProvider, WEB_WS, WS } from "./util";

describe("a multi-root workspace", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  it("has both folders, named as in the workspace file", () => {
    assert.deepStrictEqual(a.host.folders(), [
      { path: WS, name: "ios" },
      { path: WEB_WS, name: "web" },
    ]);
    assert.ok(a.host.key());
  });

  it("lists, reads, searches and opens files with folder-prefixed paths", async () => {
    const list = (await a.runTool("list_files", {})).result.split("\n");
    assert.ok(
      list.includes("ios/Sources/main.swift") &&
        list.includes("web/src/app.ts"),
      list.join(","),
    );
    assert.ok(!list.includes("Sources/main.swift"));

    const read = await a.runTool("read_file", {
      path: "web/src/app.ts",
      start_line: 2,
      end_line: 2,
    });
    assert.match(read.result, /2\|   return n \* 3/);

    assert.match(
      (await a.runTool("search_code", { query: "answer" })).result,
      /^web\/src\/other\.ts:1: export const answer = 42$/m,
    );
    assert.match(
      (await a.runTool("search_code", { query: "greet" })).result,
      /^ios\/Sources\/main\.swift:6:/m,
    );

    const open = await a.runTool("open_file", {
      path: "web/src/app.ts",
      line: 2,
    });
    assert.strictEqual(open.label, "Opened web/src/app.ts:2");
    assert.strictEqual(
      vscode.window.activeTextEditor?.document.uri.fsPath,
      join(WEB_WS, "src/app.ts"),
    );
  });

  it("pins notes in either folder", async () => {
    await a.runTool("annotate_code", {
      path: "web/src/app.ts",
      start_line: 2,
      kind: "warning",
      title: "Triple?",
      message: "Should this be 2?",
    });
    await a.runTool("annotate_code", {
      path: "ios/Sources/main.swift",
      start_line: 3,
      kind: "change",
      title: "Minus",
      message: "plus",
    });
    assert.deepStrictEqual(
      a.notes
        .describe()
        .map((t) => t.path)
        .sort(),
      [join(WEB_WS, "src/app.ts"), join(WS, "Sources/main.swift")].sort(),
    );
  });

  it("creates files in the folder named by the prefix and runs files from their own folder", async () => {
    const made = await a.runTool("create_file", {
      path: "web/src/new.ts",
      content: "export {}\n",
    });
    assert.ok(made.ok, made.result);
    assert.ok(existsSync(join(WEB_WS, "src/new.ts")));
    assert.ok(!existsSync(join(WS, "web/src/new.ts")));
    const run = await a.runTool("run_file", { path: "ios/hello.py" });
    assert.match(run.result, /hello from python/);
  });

  it("plans use prefixed paths and export into the first folder", async () => {
    await a.runTool("create_plan", {
      title: "Two repos",
      summary: "s",
      steps: [{ title: "Fix web", details: "d", files: ["web/src/app.ts"] }],
    });
    assert.deepStrictEqual(a.store.plan()!.steps[0].files, [
      join(WEB_WS, "src/app.ts"),
    ]);
    const file = await executeCommand(COMMANDS.planExport);
    assert.strictEqual(file, join(WS, "PLAN-two-repos.md"));
  });

  it("tells the tutor about every folder, each folder's CLAUDE.md/AGENTS.md and nested ones for the files in use", async () => {
    const fake: FakeLlm = await startFakeLlm([
      { content: "a" },
      { content: "b" },
    ]);
    const restore = await useProvider(
      a,
      { id: "fake", name: "Fake", baseUrl: fake.url },
      "m",
    );
    try {
      await a.runTool("open_file", { path: "ios/Sources/main.swift" });
      await a.chat.ask("hello");
      const sys = fake.requests[0].body.messages[0].content as string;
      assert.match(
        sys,
        /Workspace folders \(several repos\): ios \(.*ios-app\), web \(.*web-app\)\. Paths are written as <folder>\/<path>/,
      );
      assert.match(
        sys,
        /### ios\/CLAUDE\.md\n# Project rules\nAlways mention BANANA-RULE/,
      );
      assert.match(sys, /### web\/AGENTS\.md\n# Web rules\nPrefer MANGO-RULE/);
      assert.ok(
        !sys.includes("PAPAYA-RULE"),
        "nested instructions only when working in that folder",
      );
      assert.match(sys, /Other instruction files .*web\/src\/AGENTS\.md/);
      assert.match(sys, /Active file: ios\/Sources\/main\.swift/);

      await a.runTool("open_file", { path: "web/src/app.ts" });
      await a.chat.ask("and now?");
      assert.match(
        fake.requests[1].body.messages[0].content,
        /### web\/src\/AGENTS\.md\n# Nested\nPAPAYA-RULE/,
      );
    } finally {
      await restore();
      await fake.close();
    }
  });
});
