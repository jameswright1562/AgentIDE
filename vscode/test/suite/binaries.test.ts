// Finding the claude and codex programs: the ones the extension ships, else the ones the user installed
// (the published extension leaves the bundled ones out).
import * as assert from "assert";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { delimiter, join } from "path";

import { claudeBin, claudeExecutable, onPath } from "../../../src/main/agents";

describe("the agent programs", () => {
  it("finds a program the user installed on PATH, and only one it can run", () => {
    const empty = realpathSync(mkdtempSync(join(tmpdir(), "agentide-path-empty-")));
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "agentide-path-")));
    mkdirSync(join(empty, "claude")); // a folder with the right name isn't the program
    writeFileSync(join(dir, "claude"), "#!/bin/sh\n");
    chmodSync(join(dir, "claude"), 0o755);
    writeFileSync(join(dir, "codex"), ""); // there, but not executable
    const before = process.env.PATH;
    try {
      process.env.PATH = [empty, "", dir].join(delimiter);
      assert.strictEqual(onPath("claude"), join(dir, "claude"));
      assert.strictEqual(onPath("codex"), undefined, "a file it can't run doesn't count");
      assert.strictEqual(onPath("nothing"), undefined);
      process.env.PATH = "";
      assert.strictEqual(onPath("claude"), undefined);
    } finally {
      process.env.PATH = before;
    }
  });

  it("prefers the bundled program when the extension ships one", () => {
    const bundled = claudeBin();
    if (!bundled) return; // a build without the binaries: the PATH test above covers it
    assert.strictEqual(claudeExecutable(), bundled);
  });
});
