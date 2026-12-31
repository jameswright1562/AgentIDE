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
import { spawnSync } from "child_process";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { pickWindow, type WindowEntry } from "../../src/agent-link/registry";
import { connectAgents, type Run } from "../../src/agent-link/setup";
import type { TutorApi } from "../../src/extension";
import { MAIN, WS, api, note, reset } from "./util";

const SHIM = join(process.env.AGENTIDE_EXT_ROOT!, "dist", "agentide-mcp.js");
const text = (r: any): string => r.content.map((c: any) => c.text).join("\n");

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

describe("other agents", () => {
  let a: TutorApi;
  before(async () => (a = await api()));
  beforeEach(() => reset(a));
  after(() => reset(a));

  // What an agent that talks MCP over HTTP does (Claude Code and OpenCode go through the launcher: see below)
  async function http<T>(f: (c: Client) => Promise<T>): Promise<T> {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(a.agentServer.url), {
        requestInit: { headers: { authorization: `Bearer ${a.agentServer.token}` } },
      }),
    );
    try {
      return await f(client);
    } finally {
      await client.close();
    }
  }

  describe("the extension's MCP server", () => {
    it("registers this window, away from the real ~/.agentide", () => {
      assert.notStrictEqual(a.agentServer.home, join(homedir(), ".agentide"), "tests must not touch the real registry");
      const entry = JSON.parse(readFileSync(a.agentServer.registryFile, "utf8")) as WindowEntry;
      assert.strictEqual(entry.pid, process.pid);
      assert.strictEqual(entry.port, a.agentServer.port);
      assert.strictEqual(entry.token, a.agentServer.token);
      assert.ok(entry.folders.map((f) => realpathSync(f)).includes(realpathSync(WS)));
      assert.strictEqual(statSync(a.agentServer.registryFile).mode & 0o077, 0, "the file holds the token");
    });

    it("offers the plan and note tools, with instructions, and wants the token", async () => {
      await http(async (c) => {
        const tools = (await c.listTools()).tools;
        assert.deepStrictEqual(tools.map((t) => t.name), TOOLS);
        for (const t of tools) assert.ok((t.inputSchema.properties as any).workspace, `${t.name} takes workspace`);
        assert.match(c.getInstructions() ?? "", /create_plan/);
      });
      assert.strictEqual((await fetch(a.agentServer.url, { method: "POST", body: "{}" })).status, 401);
    });

    it("a plan made by an agent shows in the Plan view, with notes, progress and revisions", async () => {
      await http(async (c) => {
        const call = async (name: string, args: Record<string, unknown>) =>
          (await c.callTool({ name, arguments: { workspace: WS, ...args } })) as any;

        assert.match(text(await call("get_plan", {})), /no plan/i);

        const made = await call("create_plan", { title: "Fix the calculator", summary: "## What we're building\nA calculator", steps });
        assert.ok(!made.isError, text(made));
        assert.strictEqual(a.store.plan()?.title, "Fix the calculator");
        assert.strictEqual(a.store.plan()!.steps.length, 2);
        assert.strictEqual((a.plan.getChildren() as any[]).length, 1);

        const pinned = await call("annotate_code", { ...note, step: 1, title: "Wrong operator" });
        assert.ok(!pinned.isError, text(pinned));
        assert.deepStrictEqual(a.notes.describe().map((n) => n.label), ["Wrong operator"]);

        const read = text(await call("get_plan", {}));
        assert.match(read, /Active plan: "Fix the calculator": 0 of 2 steps done/);
        assert.match(read, /1\. \[ \] Fix add {2}<- the user is on this step/);
        assert.match(read, /`Sources\/main\.swift:3` — Wrong operator/);

        assert.ok(!(await call("complete_step", { step: 1 })).isError);
        assert.strictEqual(a.store.plan()!.steps[0].status, "done");
        assert.match(text(await call("get_plan", {})), /1 of 2 steps done/);
        assert.ok((await call("complete_step", { step: 9 })).isError);

        await call("create_plan", { title: "Other", summary: "", steps: [{ title: "Only", details: "x" }] });
        assert.strictEqual(a.store.planState().plans.length, 2, "a new plan is added");
        assert.match(text(await call("get_plan", {})), /Other plans in this workspace:\n- Fix the calculator/);

        const revised = await call("create_plan", { title: "Other, revised", summary: "", steps: [{ title: "Only", details: "y" }], replace: true });
        assert.ok(!revised.isError, text(revised));
        assert.deepStrictEqual(a.store.planState().plans.map((p) => p.title), ["Fix the calculator", "Other, revised"]);
        assert.strictEqual(a.store.plan()?.title, "Other, revised");

        assert.ok((await call("create_plan", { title: "Empty", summary: "", steps: [] })).isError);
        const clear = await call("clear_notes", {});
        assert.ok(!clear.isError);
        assert.strictEqual(a.store.notes().filter((n) => n.status === "open").length, 0, "dismissed, not deleted");
      });
    });

    it("keeps the tutor's file-editing and run tools to itself", async () => {
      await http(async (c) => {
        for (const name of ["edit_file", "run_command", "create_file"]) {
          const r = (await c.callTool({ name, arguments: {} })) as any;
          assert.ok(r.isError && /Unknown tool/.test(text(r)), name);
        }
      });
    });
  });

  describe("the launcher agents start", () => {
    // Claude Code and OpenCode start this and speak MCP over stdio. VS Code's own runtime stands in for Node.
    async function launcher<T>(home: string, f: (c: Client) => Promise<T>, cwd = WS): Promise<T> {
      const client = new Client({ name: "test", version: "1" });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [SHIM],
          cwd,
          env: { ELECTRON_RUN_AS_NODE: "1", AGENTIDE_HOME: home },
          stderr: "pipe",
        }),
      );
      try {
        return await f(client);
      } finally {
        await client.close();
      }
    }

    it("lists the tools and routes a call to the window with the project open", async () => {
      await launcher(a.agentServer.home, async (c) => {
        assert.deepStrictEqual((await c.listTools()).tools.map((t) => t.name), TOOLS);
        assert.match(c.getInstructions() ?? "", /create_plan/);
        const r = (await c.callTool({ name: "create_plan", arguments: { title: "Via the launcher", summary: "", steps } })) as any;
        assert.ok(!r.isError, text(r));
        assert.strictEqual(a.store.plan()?.title, "Via the launcher");
        assert.strictEqual(r.content.length, 1, "no note: the project is open in that window");
      });
    });

    it("says where a call went when the project isn't open but one window is", async () => {
      const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "agentide-elsewhere-")));
      await launcher(
        a.agentServer.home,
        async (c) => {
          const r = (await c.callTool({ name: "get_plan", arguments: { workspace: elsewhere } })) as any;
          assert.ok(!r.isError, text(r));
          assert.match(text(r), /isn't open in VS Code, so this went to the only open window/);
          // the agent's own directory is the second guess: a project that is open needs no note
          const named = (await c.callTool({ name: "get_plan", arguments: { workspace: WS } })) as any;
          assert.doesNotMatch(text(named), /only open window/);
        },
        elsewhere,
      );
    });

    it("tells the agent when VS Code isn't open, and still lists the tools", async () => {
      const none = mkdtempSync(join(tmpdir(), "agentide-none-"));
      await launcher(none, async (c) => {
        assert.strictEqual((await c.listTools()).tools.length, TOOLS.length);
        const r = (await c.callTool({ name: "create_plan", arguments: { title: "x", summary: "", steps } })) as any;
        assert.ok(r.isError);
        assert.match(text(r), /VS Code isn't open/);
        assert.strictEqual(a.store.planState().plans.length, 0);
      });
    });
  });

  describe("choosing the window", () => {
    const w = (folders: string[], startedAt: number, port = startedAt): WindowEntry => ({ pid: 1, port, token: "t", folders, startedAt });
    const A = w(["/work/a"], 1);
    const B = w(["/work/b", "/work/b/sub"], 2); // the port is the start time
    const port = (r: ReturnType<typeof pickWindow>) => (r.kind === "window" ? r.window.port : r.kind);

    it("picks the window whose folder holds the project", () => {
      assert.strictEqual(port(pickWindow([A, B], ["/work/a/src"])), 1);
      assert.strictEqual(port(pickWindow([A, B], ["/work/b/sub/deep"])), 2);
      assert.strictEqual(port(pickWindow([A, B], ["/nowhere", "/work/a"])), 1, "the next hint when the first matches nothing");
    });
    it("prefers the deepest folder, then the newest window", () => {
      const newer = w(["/work/b"], 5);
      assert.strictEqual(port(pickWindow([B, newer], ["/work/b/sub/x"])), 2, "deepest folder, though the other window is newer");
      assert.strictEqual(port(pickWindow([B, newer], ["/work/b/other"])), 5, "same folder in two windows: the newest");
    });
    it("uses the only window when none matches, and gives up when it can't tell", () => {
      const r = pickWindow([A], ["/elsewhere"]);
      assert.ok(r.kind === "window" && r.guessed);
      assert.strictEqual(pickWindow([A, B], ["/elsewhere"]).kind, "ambiguous");
      assert.strictEqual(pickWindow([], ["/work/a"]).kind, "none");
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

    it("installs the launcher and the skill, registers both, and only changes what is out of date", async () => {
      const home = mkdtempSync(join(tmpdir(), "agentide-setup-"));
      await withEnv(isolated(home), async () => {
        for (const bin of ["claude", "opencode"]) {
          mkdirSync(join(home, ".local/bin"), { recursive: true });
          writeFileSync(join(home, ".local/bin", bin), "");
          chmodSync(join(home, ".local/bin", bin), 0o755);
        }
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
        mkdirSync(join(home, "bin"), { recursive: true });
        writeFileSync(join(home, "bin", "claude"), "");
        chmodSync(join(home, "bin", "claude"), 0o755);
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
  });
});
