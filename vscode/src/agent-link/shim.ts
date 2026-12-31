// The program Claude Code, OpenCode and other agents start (through ~/.agentide/mcp/agentide-mcp).
// It speaks MCP over stdio, answers what needs no editor (what the tools are) itself, and passes tool
// calls to the VS Code window that has the agent's project open, opening the project in VS Code when no
// window has it. So the tools are always listed, and a call that can't reach VS Code says why.
//
// `agentide-mcp.js --setup` connects Claude Code and OpenCode to it (see setup.ts).
import { spawn } from "child_process";
import { existsSync } from "fs";
import { request } from "http";
import { homedir } from "os";
import { delimiter, join, resolve } from "path";
import { createInterface } from "readline";

import {
  agentideHome,
  forgetWindow,
  liveWindows,
  pickWindow,
  repoRoot,
  type WindowEntry,
} from "./registry";
import { connectAgents, runtimeFor } from "./setup";
import { INSTRUCTIONS, agentToolDefs } from "./tools";

interface Rpc {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: any;
}

type ToolResult = { isError?: boolean; content: { type: "text"; text: string }[] };

// MCP versions this speaks, newest first. A client asking for another one gets the newest.
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
// How long to wait for a window opened for the agent to start the extension (the tests shorten it)
const OPEN_WAIT_MS = Number(process.env.AGENTIDE_OPEN_WAIT_MS) || 20_000;

const out = (msg: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const fail = (text: string): ToolResult => ({ isError: true, content: [{ type: "text", text }] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const home = agentideHome();

type ToolCall = { name: string; arguments?: Record<string, unknown> };
const isToolCall = (p: unknown): p is ToolCall =>
  isObject(p) && typeof p.name === "string" && (p.arguments === undefined || isObject(p.arguments));

// One JSON-RPC call to a window's server. A refused connection or an answer that isn't from our server
// rejects with code "STALE": the window's file outlived it.
function post(w: WindowEntry, body: Rpc): Promise<any> {
  return new Promise((done, reject) => {
    const stale = (why: string) => reject(Object.assign(new Error(why), { code: "STALE" }));
    const req = request(
      {
        host: "127.0.0.1",
        port: w.port,
        path: "/mcp",
        method: "POST",
        timeout: 30_000,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${w.token}`,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () => {
          if (res.statusCode === 401 || res.statusCode === 404)
            return stale(`HTTP ${res.statusCode}`);
          const data = Buffer.concat(chunks).toString("utf8");
          try {
            // plain JSON, or a single event stream message
            const json = data.trimStart().startsWith("{")
              ? data
              : (data.match(/^data: (.*)$/m)?.[1] ?? "");
            done(JSON.parse(json));
          } catch {
            reject(new Error(`unexpected answer (HTTP ${res.statusCode})`));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("VS Code didn't answer in time")));
    req.on("error", (e: NodeJS.ErrnoException) =>
      e.code === "ECONNREFUSED" ? stale(e.message) : reject(e),
    );
    req.end(JSON.stringify(body));
  });
}

// VS Code's command line tool: where the app keeps it, else on PATH. AGENTIDE_CODE_CLI replaces it (tests).
function codeCli(): string | undefined {
  if (process.env.AGENTIDE_CODE_CLI) return process.env.AGENTIDE_CODE_CLI;
  const app = "Visual Studio Code.app/Contents/Resources/app/bin/code";
  return [
    join("/Applications", app),
    join(homedir(), "Applications", app),
    ...(process.env.PATH ?? "").split(delimiter).filter(Boolean).map((d) => join(d, "code")),
  ].find((p) => existsSync(p));
}

const launch = (command: string, args: string[]) =>
  new Promise<string | undefined>((done) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.once("spawn", () => {
      child.unref();
      done(undefined);
    });
    child.once("error", (e) => done(e.message));
  });

// Open a repository in a new VS Code window and wait for the extension there to list itself.
async function openWindow(root: string): Promise<WindowEntry | string> {
  const cli = codeCli();
  if (!cli)
    return `No VS Code window has ${root} open, and VS Code wasn't found to open it. Ask the user to open it in VS Code.`;
  const error = await launch(cli, ["--new-window", root]);
  if (error) return `Couldn't open ${root} in VS Code (${error}). Ask the user to open it.`;
  for (const end = Date.now() + OPEN_WAIT_MS; Date.now() < end; ) {
    await sleep(250);
    const w = pickWindow(liveWindows(home), root);
    if (w) return w;
  }
  // A new window takes the profile of the window last used, which may not have the extension
  return (
    `Opened ${root} in VS Code, but the AgentIDE extension didn't start there within ${Math.round(OPEN_WAIT_MS / 1000)}s. ` +
    "Usually VS Code is asking whether to trust the folder: the user needs to trust it (the extension doesn't run in Restricted Mode). " +
    "Or the window opened in a VS Code profile that doesn't have AgentIDE Tutor installed. Ask the user to check, then try again."
  );
}

// Calls that arrive while a repository is being opened wait for that window instead of opening another.
const opening = new Map<string, Promise<WindowEntry | string>>();

// The window that has the project open, opening its repository in VS Code when none has.
async function windowFor(project: string): Promise<WindowEntry | string> {
  const windows = liveWindows(home);
  const open = pickWindow(windows, project);
  if (open) return open;
  const root = repoRoot(project);
  if (!root)
    return (
      `No VS Code window has ${project} open, and it isn't inside a git repository, so AgentIDE won't open it. ` +
      (windows.length
        ? `Open windows:\n${windows.map((w) => `- ${w.folders.join(", ") || "(no folder)"}`).join("\n")}\nPass workspace set to one of those folders, or ask the user to open the project in VS Code.`
        : "Ask the user to open the project in VS Code.")
    );
  let pending = opening.get(root);
  if (!pending) {
    pending = openWindow(root).finally(() => opening.delete(root));
    opening.set(root, pending);
  }
  return pending;
}

async function callTool(params: ToolCall): Promise<ToolResult> {
  const asked = params.arguments?.workspace;
  // the agent names the project; only when it doesn't is its own directory the project
  const project = typeof asked === "string" && asked.trim() ? resolve(asked) : process.cwd();
  const forwarded = { ...params, arguments: { ...params.arguments, workspace: project } };
  for (let attempt = 1; ; attempt++) {
    const w = await windowFor(project);
    if (typeof w === "string") return fail(w);
    try {
      const r = await post(w, { jsonrpc: "2.0", id: 1, method: "tools/call", params: forwarded });
      if (r.error) return fail(String(r.error.message ?? "the call failed"));
      return r.result as ToolResult;
    } catch (e) {
      // the window's file outlived it: drop it and look again (which may open the project afresh)
      if ((e as NodeJS.ErrnoException).code === "STALE" && attempt === 1) {
        forgetWindow(home, w);
        continue;
      }
      return fail(
        `Couldn't reach VS Code (${String((e as Error).message)}). Ask the user to restart the extensions in VS Code, then try again.`,
      );
    }
  }
}

async function handle(msg: Rpc): Promise<void> {
  const { id, method, params } = msg;
  if (!method) return; // an answer to something we never asked
  const reply = (result: object) => id !== undefined && out({ id, result });
  const error = (code: number, message: string) => id !== undefined && out({ id, error: { code, message } });
  switch (method) {
    case "initialize": {
      const asked = params?.protocolVersion;
      return void reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "agentide", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return void reply({});
    case "tools/list":
      return void reply({
        tools: agentToolDefs().map((t) => ({
          name: t.function.name,
          description: t.function.description,
          inputSchema: t.function.parameters,
        })),
      });
    case "tools/call":
      if (!isToolCall(params))
        return void error(-32602, "Invalid params: tools/call needs a tool name and an arguments object");
      return void reply(await callTool(params));
    default:
      error(-32601, `Method not found: ${method}`);
  }
}

function serve(): void {
  const pending = new Set<Promise<void>>();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return void out({ id: null, error: { code: -32700, message: "Parse error" } });
    }
    // one message per line; MCP has no batches
    if (!isObject(msg)) return void out({ id: null, error: { code: -32600, message: "Invalid Request" } });
    const rpc = msg as unknown as Rpc;
    const p = handle(rpc).catch((e) => {
      if (rpc.id !== undefined)
        out({ id: rpc.id, error: { code: -32603, message: String(e?.message ?? e) } });
    });
    pending.add(p);
    void p.finally(() => pending.delete(p));
  });
  // the agent closed our input: finish what is in flight, let the answers reach it, then leave
  lines.on("close", () =>
    void Promise.allSettled([...pending]).then(() => process.stdout.write("", () => process.exit(0))),
  );
}

async function setup(): Promise<void> {
  const steps = await connectAgents({ shim: __filename, ...runtimeFor(process.execPath) });
  for (const s of steps) console.log(`${s.ok ? "ok  " : "FAIL"} ${s.name}: ${s.detail}`);
  process.exitCode = steps.every((s) => s.ok) ? 0 : 1; // no process.exit: let the lines above reach a pipe
}

if (process.argv.includes("--setup")) void setup();
else serve();
