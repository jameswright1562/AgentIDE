// Other agents (Claude Code, OpenCode…) making plans through the extension's MCP server and the launcher
// they start, and the one-time setup that connects them.
import * as assert from "assert";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "fs";
import { createServer } from "net";
import { spawnSync } from "child_process";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { pickWindow, repoRoot, type WindowEntry } from "../../src/agent-link/registry";
import { connectAgents, type Run } from "../../src/agent-link/setup";
import type { TutorApi } from "../../src/extension";
import { MAIN, WS, api, note, reset } from "./util";

const SHIM = join(process.env.AGENTIDE_EXT_ROOT!, "dist", "agentide-mcp.js");
const text = (r: any): string => r.content.map((c: any) => c.text).join("\n");
const planIdOf = (r: any): string =>
  /plan_id: (\w+)\./.exec(text(r))?.[1] ?? assert.fail(`no plan_id in: ${text(r)}`);
const scratchDir = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `agentide-${name}-`)));
// What the launcher takes for a git repository
function gitRepo(name: string): string {
  const dir = scratchDir(name);
  mkdirSync(join(dir, ".git"));
  return dir;
}
// A port nothing listens on
const closedPort = () =>
  new Promise<number>((done) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });
function writeEntry(home: string, file: string, e: WindowEntry): void {
  mkdirSync(join(home, "windows"), { recursive: true });
  writeFileSync(join(home, "windows", file), JSON.stringify(e));
}

// Set (or with undefined, remove) environment variables while `f` runs. The setup code reads them.
async function withEnv(vars: Record<string, string | undefined>, f: () => Promise<void>): Promise<void> {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const put = (v: Record<string, string | undefined>) => {
    for (const [k, x] of Object.entries(v)) x === undefined ? delete process.env[k] : (process.env[k] = x);
  };
  put(vars);
  try {
    await f();
  } finally {
    put(before);
  }
}
const TOOLS = ["create_plan", "get_plan", "complete_step", "annotate_code", "clear_notes"];
const steps = [
  { title: "Fix add", goal: "Make add add", details: "Change `-` to `+`.", files: [MAIN], verify: "It prints 5" },
  { title: "Add a double function", details: "In web/app.ts", files: ["web/app.ts"] },
];
type Call = (name: string, args: Record<string, unknown>) => Promise<any>;

describe("other agents", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  // This window's own entry in the registry
  const self = (): WindowEntry => JSON.parse(readFileSync(a.agentServer.registryFile, "utf8"));

  // What an agent that talks MCP over HTTP does (Claude Code and OpenCode go through the launcher: see below)
  async function http<T>(f: (call: Call, c: Client) => Promise<T>): Promise<T> {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(a.agentServer.url), {
        requestInit: { headers: { authorization: `Bearer ${a.agentServer.token}` } },
      }),
    );
    const call: Call = async (name, args) => client.callTool({ name, arguments: { workspace: WS, ...args } });
    try {
      return await f(call, client);
    } finally {
      await client.close();
    }
  }

  describe("the extension's MCP server", () => {
    it("registers this window, away from the real ~/.agentide", () => {
      assert.notStrictEqual(a.agentServer.home, join(homedir(), ".agentide"), "tests must not touch the real registry");
      const entry = self();
      assert.strictEqual(entry.pid, process.pid);
      assert.strictEqual(entry.port, a.agentServer.port);
      assert.strictEqual(entry.token, a.agentServer.token);
      assert.ok(entry.folders.map((f) => realpathSync(f)).includes(realpathSync(WS)));
      assert.strictEqual(statSync(a.agentServer.registryFile).mode & 0o077, 0, "the file holds the token");
    });

    it("offers the plan and note tools, with instructions, and wants the token", async () => {
      await http(async (_, c) => {
        const tools = (await c.listTools()).tools;
        assert.deepStrictEqual(tools.map((t) => t.name), TOOLS);
        for (const t of tools) assert.ok((t.inputSchema.properties as any).workspace, `${t.name} takes workspace`);
        assert.ok(tools.find((t) => t.name === "complete_step")!.inputSchema.required?.includes("plan_id"));
        assert.match(c.getInstructions() ?? "", /create_plan/);
      });
      assert.strictEqual((await fetch(a.agentServer.url, { method: "POST", body: "{}" })).status, 401);
    });

    it("keeps each plan apart by plan_id, and opens a new one only when nothing else is open", async () => {
      await http(async (call) => {
        assert.match(text(await call("get_plan", {})), /no plan/i);
        assert.ok((await call("create_plan", { title: "Empty", summary: "", steps: [] })).isError);

        const A = planIdOf(await call("create_plan", { title: "Plan A", summary: "", steps }));
        assert.strictEqual(a.store.plan()?.id, A, "nothing was open: A opens");
        assert.strictEqual((a.plan.getChildren() as any[]).length, 1);
        const madeB = await call("create_plan", { title: "Plan B", summary: "", steps });
        const B = planIdOf(madeB);
        assert.strictEqual(a.store.plan()?.id, A, "A stays open");
        assert.match(text(madeB), /The user has "Plan A" open, so this one is saved/);
        const planB = () => a.store.planState().plans.find((p) => p.id === B)!;

        // a step needs its plan: the open one may be someone else's
        assert.match(text(await call("annotate_code", { ...note, step: 1 })), /Pass plan_id/);
        assert.match(text(await call("complete_step", { step: 1 })), /Pass plan_id/);

        const pinned = await call("annotate_code", { ...note, plan_id: B, step: 2, title: "For B" });
        assert.ok(!pinned.isError, text(pinned));
        assert.strictEqual(a.store.notes()[0].stepId, planB().steps[1].id);
        assert.ok((await call("annotate_code", { ...note, plan_id: B, step: 9 })).isError, "B has no step 9");
        assert.ok((await call("annotate_code", { ...note, plan_id: "nope", step: 1 })).isError);
        assert.strictEqual(a.store.notes().length, 1, "failed calls pin nothing");

        assert.ok(!(await call("complete_step", { plan_id: B, step: 1 })).isError);
        assert.deepStrictEqual(planB().steps.map((s) => s.status), ["done", "todo"]);
        assert.deepStrictEqual(a.store.plan()!.steps.map((s) => s.status), ["todo", "todo"], "A untouched");
        assert.match(text(await call("complete_step", { plan_id: "nope", step: 1 })), /no plan has plan_id nope/);

        const open = text(await call("get_plan", {}));
        assert.match(open, new RegExp(`Plan "Plan A" \\(plan_id ${A}, open in the Plan view\\): 0 of 2 steps done`));
        assert.match(open, /1\. \[ \] Fix add {2}<- the user is on this step/);
        assert.match(open, new RegExp(`- "Plan B" \\(plan_id ${B}, saved, not open\\): 1 of 2 steps done`));
        const readB = text(await call("get_plan", { plan_id: B }));
        assert.match(readB, /^Plan "Plan B"/);
        assert.doesNotMatch(readB, /the user is on this step/, "nobody is on a step of a plan that isn't open");
        assert.match(readB, /`Sources\/main\.swift:3` — For B/);

        // replace names the plan, and a bad call never deletes it
        for (const replace of [true, "nope"])
          assert.ok((await call("create_plan", { title: "X", summary: "", steps, replace })).isError, String(replace));
        assert.ok((await call("create_plan", { title: "X", summary: "", steps: ["not a step"], replace: B })).isError);
        assert.deepStrictEqual(a.store.planState().plans.map((p) => p.id), [A, B], "nothing deleted");

        const C = planIdOf(await call("create_plan", { title: "Plan B, revised", summary: "", steps, replace: B }));
        assert.deepStrictEqual(a.store.planState().plans.map((p) => p.title), ["Plan A", "Plan B, revised"]);
        assert.strictEqual(a.store.notes().length, 0, "B's notes went with it");
        assert.strictEqual(a.store.plan()?.id, A, "revising a saved plan doesn't open it");

        const D = planIdOf(await call("create_plan", { title: "Plan A, revised", summary: "", steps, replace: A }));
        assert.strictEqual(a.store.plan()?.id, D, "revising the open plan keeps it open");
        assert.deepStrictEqual(a.store.planState().plans.map((p) => p.id), [C, D]);

        // clearing one plan's notes leaves everyone else's
        await call("annotate_code", { ...note, plan_id: D, step: 1, title: "On D" });
        await call("annotate_code", { ...note, plan_id: C, step: 1, title: "On C" });
        await call("annotate_code", { ...note, title: "On no plan" });
        assert.ok(!(await call("clear_notes", { plan_id: D })).isError);
        const stillOpen = a.store.notes().filter((n) => n.status === "open").map((n) => n.title);
        assert.deepStrictEqual(stillOpen.sort(), ["On C", "On no plan"]);
      });
    });

    it("leaves the open plan alone while the tutor is mid-reply", async () => {
      await http(async (call) => {
        const A = planIdOf(await call("create_plan", { title: "Open", summary: "", steps }));
        const B = planIdOf(await call("create_plan", { title: "Saved", summary: "", steps }));
        a.chat.setBusy(true);
        try {
          const refused: [string, Record<string, unknown>][] = [
            ["complete_step", { plan_id: A, step: 1 }],
            ["annotate_code", { ...note, plan_id: A, step: 1 }],
            ["annotate_code", note], // a note on no plan opens the file under the tutor too
            ["clear_notes", {}],
            ["create_plan", { title: "R", summary: "", steps, replace: A }],
          ];
          for (const [name, args] of refused) {
            const r = await call(name, args);
            assert.ok(r.isError && /in the middle of a reply/.test(text(r)), `${name} ${JSON.stringify(args)}: ${text(r)}`);
          }
          assert.deepStrictEqual(a.store.plan()!.steps.map((s) => s.status), ["todo", "todo"]);
          assert.strictEqual(a.store.notes().length, 0);

          // reading, and a plan that isn't open, still work
          assert.ok(!(await call("get_plan", {})).isError);
          assert.ok(!(await call("complete_step", { plan_id: B, step: 1 })).isError);
          assert.ok(!(await call("annotate_code", { ...note, plan_id: B, step: 2 })).isError);
          assert.ok(!(await call("create_plan", { title: "While busy", summary: "", steps })).isError);
          assert.strictEqual(a.store.plan()?.id, A, "a new plan doesn't open mid-reply");

          // nothing open: a new plan still waits, or the tutor's next note could land on it
          a.store.setPlanState({ ...a.store.planState(), activePlanId: null });
          const waited = await call("create_plan", { title: "Nothing open", summary: "", steps });
          assert.strictEqual(a.store.plan(), null);
          assert.match(text(waited), /tutor in VS Code was busy/);
        } finally {
          a.chat.setBusy(false);
        }
      });
    });

    it("resolves an agent's paths against its workspace, spelt the way this window spells it", async () => {
      const folder = a.host.folders()[0].path;
      await http(async (call) => {
        // relative to the subfolder the agent works in
        const sub = await call("annotate_code", { ...note, path: "main.swift", workspace: join(WS, "Sources") });
        assert.ok(!sub.isError, text(sub));
        assert.strictEqual(a.store.notes()[0].path, join(folder, MAIN));

        // a file in another repository belongs in that repository's window
        for (const path of ["../web-app/web/app.ts", "../nowhere.txt", join(WS, "../web-app/web/app.ts")]) {
          const r = await call("annotate_code", { ...note, path });
          assert.ok(r.isError && /isn't in this VS Code window's folders/.test(text(r)), `${path}: ${text(r)}`);
        }
        assert.strictEqual(a.store.notes().length, 1, "nothing pinned outside");

        const shouted = WS.toUpperCase();
        if (!existsSync(shouted)) return; // a case-sensitive disk: nothing more to check
        const abs = await call("annotate_code", { ...note, path: join(shouted, MAIN), workspace: shouted });
        assert.ok(!abs.isError, text(abs));
        assert.strictEqual(a.store.notes()[1].path, join(folder, MAIN), "the window's spelling, so the note shows");
        const made = await call("create_plan", {
          title: "Shouted",
          summary: "",
          steps: [{ title: "One", details: "x", files: [MAIN, join(shouted, "web/app.ts")] }],
          workspace: shouted,
        });
        assert.ok(!made.isError, text(made));
        assert.deepStrictEqual(a.store.plan()!.steps[0].files, [join(folder, MAIN), join(folder, "web/app.ts")]);
      });
    });

    it("takes big requests in any characters, and turns away ones that are too big", async () => {
      const post = (body: string) =>
        fetch(a.agentServer.url, {
          method: "POST",
          headers: {
            authorization: `Bearer ${a.agentServer.token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body,
        });
      const rpc = (id: number, name: string, args: Record<string, unknown>) =>
        JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: { workspace: WS, ...args } } });
      // ~340 KB: arrives in many chunks, with characters split between them
      const summary = "Ünïcødé 🙂 ".repeat(20_000);
      const made = await post(rpc(1, "create_plan", { title: "Big", summary, steps }));
      const body = (await made.json()) as any;
      assert.ok(!body.result?.isError, JSON.stringify(body).slice(0, 300));
      assert.strictEqual(a.store.plan()?.summary, summary);

      assert.strictEqual((await post(JSON.stringify({ x: "x".repeat(1_100_000) }))).status, 413);
      assert.strictEqual((await post(rpc(2, "get_plan", {}))).status, 200, "still answering");
    });

    it("keeps the tutor's file-editing and run tools to itself", async () => {
      await http(async (call) => {
        for (const name of ["edit_file", "run_command", "create_file"]) {
          const r = await call(name, {});
          assert.ok(r.isError && /Unknown tool/.test(text(r)), name);
        }
      });
    });
  });

  describe("the launcher agents start", () => {
    // Claude Code and OpenCode start this and speak MCP over stdio. VS Code's own runtime stands in for Node.
    // AGENTIDE_CODE_CLI points at no program unless a test brings a fake one: tests never open VS Code.
    async function launcher<T>(
      home: string,
      f: (c: Client) => Promise<T>,
      o: { cwd?: string; env?: Record<string, string> } = {},
    ): Promise<T> {
      const client = new Client({ name: "test", version: "1" });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [SHIM],
          cwd: o.cwd ?? WS,
          env: { ELECTRON_RUN_AS_NODE: "1", AGENTIDE_HOME: home, AGENTIDE_CODE_CLI: "/nonexistent/code", ...o.env },
          stderr: "pipe",
        }),
      );
      try {
        return await f(client);
      } finally {
        await client.close();
      }
    }
    const callTool = async (c: Client, name: string, args: Record<string, unknown>) =>
      (await c.callTool({ name, arguments: args })) as any;

    // A stand-in for VS Code's `code` command: it records how it was called and, with `register`, lists
    // a window for the folder it was asked to open (the real one, as if the extension started there).
    function fakeCode(home: string, register?: WindowEntry): { cli: string; calls: () => string[] } {
      const dir = scratchDir("fake-code");
      const log = join(dir, "calls.log");
      const ready = join(dir, "ready.json");
      if (register) writeFileSync(ready, JSON.stringify(register));
      const cli = join(dir, "code");
      writeFileSync(
        cli,
        `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n` +
          (register ? `sleep 0.3\nmkdir -p '${home}/windows'\ncp '${ready}' '${home}/windows/opened.json'\n` : ""),
      );
      chmodSync(cli, 0o755);
      return { cli, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
    }

    it("lists the tools and routes a call to the window with the project open, in any characters", async () => {
      const summary = "Ünïcødé 🙂 ".repeat(10_000); // a big answer, in many chunks
      await launcher(a.agentServer.home, async (c) => {
        assert.deepStrictEqual((await c.listTools()).tools.map((t) => t.name), TOOLS);
        assert.match(c.getInstructions() ?? "", /plan_id/);
        const r = await callTool(c, "create_plan", { title: "Via the launcher", summary, steps });
        assert.ok(!r.isError, text(r));
        assert.strictEqual(a.store.plan()?.title, "Via the launcher");
        const read = text(await callTool(c, "get_plan", { plan_id: planIdOf(r) }));
        assert.ok(!read.includes("�"), "no character was cut in two");
        assert.ok(read.includes(summary.trim()), "the summary comes back whole (get_plan trims its ends)");
      });
    });

    it("never sends a call to a window for another project", async () => {
      const elsewhere = scratchDir("elsewhere");
      const code = fakeCode(a.agentServer.home);
      await launcher(
        a.agentServer.home,
        async (c) => {
          const r = await callTool(c, "create_plan", { workspace: elsewhere, title: "x", summary: "", steps });
          assert.ok(r.isError);
          assert.match(text(r), /isn't inside a git repository/);
          assert.ok(text(r).includes(WS) || text(r).includes(realpathSync(WS)), "it lists the open windows");
          assert.strictEqual(a.store.planState().plans.length, 0);
          assert.deepStrictEqual(code.calls(), [], "nothing opened");
        },
        { env: { AGENTIDE_CODE_CLI: code.cli } },
      );
    });

    it("opens a repository no window has, once, at its root, and waits for it", async () => {
      const home = scratchDir("open-home");
      const repo = gitRepo("open-repo");
      mkdirSync(join(repo, "src"));
      const code = fakeCode(home, { ...self(), folders: [repo] });
      await launcher(
        home,
        async (c) => {
          // two calls at once, one from a subfolder: one window, opened at the repository
          const [x, y] = await Promise.all([
            callTool(c, "get_plan", { workspace: repo }),
            callTool(c, "get_plan", { workspace: join(repo, "src") }),
          ]);
          assert.ok(!x.isError && !y.isError, `${text(x)}\n${text(y)}`);
          assert.deepStrictEqual(code.calls(), [`--new-window ${repo}`]);
        },
        { env: { AGENTIDE_CODE_CLI: code.cli } },
      );
    });

    it("says why when the window it opened never starts the extension, or VS Code can't be started", async () => {
      const repo = gitRepo("never-repo");
      const code = fakeCode(scratchDir("never-home"));
      await launcher(
        scratchDir("never-home"),
        async (c) => {
          const r = await callTool(c, "get_plan", { workspace: repo });
          assert.ok(r.isError);
          assert.match(text(r), /didn't start there within 1s/);
          assert.match(text(r), /trust/);
          assert.match(text(r), /profile/, "a window in a profile without the extension looks the same");
          assert.deepStrictEqual(code.calls(), [`--new-window ${repo}`]);
        },
        { env: { AGENTIDE_CODE_CLI: code.cli, AGENTIDE_OPEN_WAIT_MS: "1000" } },
      );
      await launcher(scratchDir("no-code-home"), async (c) => {
        const r = await callTool(c, "get_plan", { workspace: repo });
        assert.ok(r.isError);
        assert.match(text(r), /Couldn't open .* in VS Code/);
      });
    });

    it("drops a window that has gone and uses the one that is there", async () => {
      const home = scratchDir("stale-home");
      writeEntry(home, "real.json", self());
      const stale = join(home, "windows", `${process.pid}.json`);
      // newer than the real one, so it is tried first: its port is closed, then its token is wrong
      for (const gone of [{ port: await closedPort() }, { token: "an old token" }]) {
        writeEntry(home, `${process.pid}.json`, { ...self(), ...gone, startedAt: Date.now() + 60_000 });
        await launcher(home, async (c) => {
          const r = await callTool(c, "get_plan", { workspace: WS });
          assert.ok(!r.isError, `${JSON.stringify(gone)}: ${text(r)}`);
        });
        assert.ok(!existsSync(stale), `${JSON.stringify(gone)}: forgotten`);
        assert.ok(existsSync(join(home, "windows", "real.json")));
      }
    });

    it("tells the agent when VS Code isn't open, and still lists the tools", async () => {
      await launcher(scratchDir("none"), async (c) => {
        assert.strictEqual((await c.listTools()).tools.length, TOOLS.length);
        const r = await callTool(c, "create_plan", { title: "x", summary: "", steps });
        assert.ok(r.isError);
        assert.match(text(r), /Ask the user to open the project in VS Code/);
        assert.strictEqual(a.store.planState().plans.length, 0);
      });
    });

    it("answers the protocol properly, whatever it is sent", () => {
      const lines = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2099-01-01" } },
        { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-03-26" } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 3, method: "tools/call" },
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_plan", arguments: [] } },
        [{ jsonrpc: "2.0", id: 5, method: "ping" }],
        { jsonrpc: "2.0", id: 6, method: "nope" },
      ]
        .map((m) => JSON.stringify(m))
        .concat("{not json");
      const r = spawnSync(process.execPath, [SHIM], {
        input: lines.join("\n") + "\n",
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", AGENTIDE_HOME: scratchDir("proto") },
        encoding: "utf8",
        timeout: 20_000,
      });
      assert.strictEqual(r.status, 0, r.stderr);
      const got = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
      const by = (id: number) => got.find((m) => m.id === id);
      assert.strictEqual(by(1).result.protocolVersion, "2025-11-25", "a version it doesn't speak gets the newest");
      assert.strictEqual(by(2).result.protocolVersion, "2025-03-26");
      assert.strictEqual(by(3).error.code, -32602);
      assert.strictEqual(by(4).error.code, -32602);
      assert.strictEqual(by(6).error.code, -32601);
      const unaddressed = got.filter((m) => m.id === null).map((m) => m.error.code);
      assert.deepStrictEqual(unaddressed.sort((x, y) => x - y), [-32700, -32600], "a parse error, and a batch");
      assert.strictEqual(got.length, 7, "every request answered before it exits, the notification not");
    });
  });

  describe("choosing the window", () => {
    const w = (folders: string[], startedAt: number, port = startedAt): WindowEntry => ({ pid: 1, port, token: "t", folders, startedAt });
    const A = w(["/work/a"], 1);
    const B = w(["/work/b", "/work/b/sub"], 2); // the port is the start time

    it("picks the window whose folder holds the project", () => {
      assert.strictEqual(pickWindow([A, B], "/work/a/src")?.port, 1);
      assert.strictEqual(pickWindow([A, B], "/work/b/sub/deep")?.port, 2);
      assert.strictEqual(pickWindow([A, B], "/work/ab"), undefined, "a folder whose name starts the same isn't it");
    });
    it("prefers the deepest folder, then the newest window", () => {
      const newer = w(["/work/b"], 5);
      assert.strictEqual(pickWindow([B, newer], "/work/b/sub/x")?.port, 2, "deepest folder, though the other window is newer");
      assert.strictEqual(pickWindow([B, newer], "/work/b/other")?.port, 5, "same folder in two windows: the newest");
    });
    it("never guesses a window for a project none has", () => {
      assert.strictEqual(pickWindow([A], "/elsewhere"), undefined);
      assert.strictEqual(pickWindow([], "/work/a"), undefined);
    });
    it("opens only git repositories, at their root, and never the home folder or /", () => {
      const repo = gitRepo("root");
      mkdirSync(join(repo, "a/b"), { recursive: true });
      writeFileSync(join(repo, "a/file.ts"), "");
      assert.strictEqual(repoRoot(join(repo, "a/b")), repo);
      assert.strictEqual(repoRoot(join(repo, "a/file.ts")), repo);
      const worktree = scratchDir("worktree");
      writeFileSync(join(worktree, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");
      assert.strictEqual(repoRoot(worktree), worktree, "a worktree's .git is a file");
      assert.strictEqual(repoRoot(scratchDir("plain")), undefined);
      assert.strictEqual(repoRoot(join(repo, "missing")), undefined);
      assert.strictEqual(repoRoot(homedir()), undefined);
      assert.strictEqual(repoRoot("/"), undefined);
    });
  });

  describe("connecting Claude Code and OpenCode", () => {
    // Stand-ins for the two programs: they record the call and write what the real ones write. Nothing
    // here may run the real `claude` or `opencode`, so every call goes through one of these.
    function fakePrograms(home: string) {
      const calls: string[][] = [];
      const run: Run = async (command, args) => {
        calls.push([command.split("/").pop()!, ...args]);
        if (args[0] === "mcp" && args[1] === "add-json")
          writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { agentide: JSON.parse(args[5]) } }));
        if (args[0] === "mcp" && args[1] === "add") {
          mkdirSync(join(home, ".config/opencode"), { recursive: true });
          writeFileSync(join(home, ".config/opencode/opencode.json"), JSON.stringify({ mcp: { servers: { agentide: { type: "local", command: [args[5]] } } } }));
        }
        return { code: 0, out: "" };
      };
      return { calls, run };
    }
    const isolated = (home: string) => ({
      AGENTIDE_HOME: join(home, ".agentide"),
      XDG_CONFIG_HOME: undefined,
      CLAUDE_CONFIG_DIR: undefined,
    });
    const fakeBin = (dir: string, name: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, name), "");
      chmodSync(join(dir, name), 0o755);
    };

    it("installs the launcher and the skill, registers both, and only changes what is out of date", async () => {
      const home = mkdtempSync(join(tmpdir(), "agentide-setup-"));
      await withEnv(isolated(home), async () => {
        for (const bin of ["claude", "opencode"]) fakeBin(join(home, ".local/bin"), bin);
        const { calls, run } = fakePrograms(home);
        const opts = { shim: SHIM, electron: process.execPath, home, run };
        const launcherFile = join(home, ".agentide", "mcp", "agentide-mcp");

        const first = await connectAgents(opts);
        assert.deepStrictEqual(first.map((s) => [s.name, s.ok]), [["Launcher", true], ["Claude Code", true], ["OpenCode", true], ["Skill", true]], JSON.stringify(first));
        assert.ok(statSync(launcherFile).mode & 0o100, "the launcher can be run");
        assert.ok(readFileSync(join(home, ".agentide", "mcp", "agentide-mcp.js")).equals(readFileSync(SHIM)));
        assert.deepStrictEqual(calls.map((c) => c.slice(0, 5).join(" ")), [
          "claude mcp add-json --scope user",
          "opencode mcp add --global agentide",
        ]);
        assert.deepStrictEqual(calls[1].slice(5), ["--", launcherFile]);
        const skill = join(home, ".agents/skills/agentide-plans/SKILL.md");
        assert.match(readFileSync(skill, "utf8"), /^---\nname: agentide-plans\n/);
        assert.ok(lstatSync(join(home, ".claude/skills/agentide-plans")).isSymbolicLink());
        assert.strictEqual(realpathSync(join(home, ".claude/skills/agentide-plans/SKILL.md")), realpathSync(skill));

        // a second run finds everything in place
        calls.length = 0;
        const second = await connectAgents(opts);
        assert.deepStrictEqual(second.map((s) => s.ok), [true, true, true, true]);
        assert.deepStrictEqual(calls, [], "nothing to register again");
        assert.match(second[1].detail, /already connected/);

        // the launcher it wrote starts the server, even with the short PATH an app gives its agents
        const started = spawnSync(launcherFile, [], {
          input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n",
          env: { ...process.env, PATH: "/usr/bin:/bin", AGENTIDE_HOME: join(home, ".agentide") },
          encoding: "utf8",
          timeout: 20_000,
        });
        assert.strictEqual(JSON.parse(started.stdout.split("\n")[0]).result.serverInfo.name, "agentide", started.stderr);
      });
    });

    it("replaces a different registration, and reports what can't be connected without stopping the rest", async () => {
      const home = mkdtempSync(join(tmpdir(), "agentide-setup-old-"));
      await withEnv({ ...isolated(home), PATH: join(home, "bin") }, async () => {
        // claude is installed with an old registration; opencode isn't installed
        fakeBin(join(home, "bin"), "claude");
        writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { agentide: { type: "stdio", command: "/old/launcher", args: [] } } }));
        const { calls, run } = fakePrograms(home);
        const r = await connectAgents({ shim: SHIM, electron: process.execPath, home, run });
        const by = Object.fromEntries(r.map((s) => [s.name, s]));
        assert.ok(by["Claude Code"].ok);
        assert.deepStrictEqual(calls.map((c) => c.slice(0, 4).join(" ")), ["claude mcp remove agentide", "claude mcp add-json --scope"]);
        assert.ok(by["Launcher"].ok && by["Skill"].ok, "the rest still happens");
        const opencode = ["/opt/homebrew/bin/opencode", "/usr/local/bin/opencode"].some(existsSync);
        if (!opencode) assert.ok(!by["OpenCode"].ok && /wasn't found/.test(by["OpenCode"].detail));
      });
    });

    it("leaves an agentide server the user turned off in OpenCode alone", async () => {
      const configs: [string, string][] = [
        ["opencode.jsonc", `{\n  // mine\n  "mcp": { "servers": { "agentide": { "type": "local", "command": ["/x"], "disabled": true } } }\n}\n`],
        ["opencode.json", JSON.stringify({ mcp: { agentide: { type: "local", command: ["/x"], enabled: false } } })],
      ];
      for (const [file, config] of configs) {
        const home = mkdtempSync(join(tmpdir(), "agentide-setup-off-"));
        await withEnv({ ...isolated(home), PATH: join(home, "bin") }, async () => {
          fakeBin(join(home, "bin"), "opencode");
          const path = join(home, ".config/opencode", file);
          mkdirSync(join(home, ".config/opencode"), { recursive: true });
          writeFileSync(path, config);
          const { calls, run } = fakePrograms(home);
          const r = await connectAgents({ shim: SHIM, electron: process.execPath, home, run });
          const step = r.find((s) => s.name === "OpenCode")!;
          assert.ok(!step.ok && /turned off in/.test(step.detail), `${file}: ${step.detail}`);
          assert.ok(!calls.some((c) => c[0] === "opencode"), `${file}: opencode mcp add would turn it back on`);
          assert.strictEqual(readFileSync(path, "utf8"), config, `${file}: untouched`);
        });
      }
    });
  });
});
