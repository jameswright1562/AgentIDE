// run_file: output and exit codes through the terminal and the child-process fallback, failures and unknown file types.
import * as assert from "assert";

import { MAIN, api, p, reset, writeText } from "./util";

import type { TutorApi } from "../../src/extension";

describe("the extension", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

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
