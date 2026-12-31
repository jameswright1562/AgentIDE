// The program Claude Code, OpenCode and other agents start (through ~/.agentide/mcp/agentide-mcp).
// It speaks MCP over stdio, answers what needs no editor (what the tools are) itself, and passes tool
// calls to the VS Code window that has the agent's project open. So the tools are always listed, and
// when VS Code is closed a call says so instead of the server failing to start.
//
// `agentide-mcp.js --setup` connects Claude Code and OpenCode to it (see setup.ts).
import { request } from "http";
import { createInterface } from "readline";

import { agentideHome, liveWindows, pickWindow, type WindowEntry } from "./registry";
import { connectAgents, runtimeFor } from "./setup";
import { INSTRUCTIONS, agentToolDefs } from "./tools";

interface Rpc {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: any;
}

type ToolResult = { isError?: boolean; content: { type: "text"; text: string }[] };

const out = (msg: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const fail = (text: string): ToolResult => ({ isError: true, content: [{ type: "text", text }] });
const home = agentideHome();

const NOT_OPEN =
  "VS Code isn't open with the AgentIDE Tutor extension, so there is nowhere to show the plan. " +
  "Ask the user to open this project in VS Code (and restart its extensions if they just updated AgentIDE), then try again.";

// One JSON-RPC call to a window's server.
function post(w: WindowEntry, body: Rpc): Promise<any> {
  return new Promise((resolve, reject) => {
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
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            // plain JSON, or a single event stream message
            const json = data.trimStart().startsWith("{")
              ? data
              : (data.match(/^data: (.*)$/m)?.[1] ?? "");
            resolve(JSON.parse(json));
          } catch {
            reject(new Error(`unexpected answer (HTTP ${res.statusCode})`));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("VS Code didn't answer in time")));
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

async function callTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<ToolResult> {
  const asked = params.arguments?.workspace;
  const route = pickWindow(liveWindows(home), [
    ...(typeof asked === "string" && asked ? [asked] : []),
    process.cwd(),
  ]);
  if (route.kind === "none") return fail(NOT_OPEN);
  if (route.kind === "ambiguous")
    return fail(
      `No open VS Code window has ${asked ?? process.cwd()} open. Open windows:\n` +
        route.windows.map((w) => `- ${w.folders.join(", ") || "(no folder)"}`).join("\n") +
        "\nPass workspace set to one of those folders, or ask the user to open this project in VS Code.",
    );
  try {
    const r = await post(route.window, { jsonrpc: "2.0", id: 1, method: "tools/call", params });
    if (r.error) return fail(String(r.error.message ?? "the call failed"));
    const result = r.result as ToolResult;
    if (route.guessed)
      result.content.push({
        type: "text",
        text: `(${asked ?? process.cwd()} isn't open in VS Code, so this went to the only open window: ${route.window.folders.join(", ")}.)`,
      });
    return result;
  } catch (e) {
    return fail(
      `Couldn't reach VS Code (${String((e as Error).message)}). Ask the user to restart the extensions in VS Code, then try again.`,
    );
  }
}

async function handle(msg: Rpc): Promise<void> {
  const { id, method, params } = msg;
  if (!method) return; // an answer to something we never asked
  const reply = (result: object) => id !== undefined && out({ id, result });
  switch (method) {
    case "initialize":
      return void reply({
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "agentide", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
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
      return void reply(await callTool(params));
    default:
      if (id !== undefined) out({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

function serve(): void {
  const pending = new Set<Promise<void>>();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Rpc;
    try {
      msg = JSON.parse(line);
    } catch {
      return out({ id: null, error: { code: -32700, message: "Parse error" } });
    }
    const p = handle(msg).catch((e) => {
      if (msg.id !== undefined)
        out({ id: msg.id, error: { code: -32603, message: String(e?.message ?? e) } });
    });
    pending.add(p);
    void p.finally(() => pending.delete(p));
  });
  // the agent closed our input: finish what is in flight, then leave
  lines.on("close", () => void Promise.allSettled([...pending]).then(() => process.exit(0)));
}

async function setup(): Promise<void> {
  const steps = await connectAgents({ shim: __filename, ...runtimeFor(process.execPath) });
  for (const s of steps) console.log(`${s.ok ? "ok  " : "FAIL"} ${s.name}: ${s.detail}`);
  process.exit(steps.every((s) => s.ok) ? 0 : 1);
}

if (process.argv.includes("--setup")) void setup();
else serve();
