// The extension's MCP server for other agents (Claude Code, OpenCode…): they make plans and pin notes,
// the calls run through the same tool code as the tutor's own, and the results show up in this window's
// Plan view. Plain HTTP on localhost, with a token that only the files in ~/.agentide know.
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from "http";
import { randomBytes } from "crypto";
import { isAbsolute, join, resolve } from "path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import type { Host } from "../../../src/core/host";
import { clip, log } from "../../../src/core/log";
import { runTool } from "../../../src/core/tools";
import { agentideHome, inside, real, removeWindow, writeWindow } from "./registry";
import { INSTRUCTIONS, agentToolDefs, isAgentTool } from "./tools";

const MAX_BODY = 1_000_000;
const TOOLS = agentToolDefs();

const BUSY =
  "The tutor in VS Code is in the middle of a reply and works on the plan open in the Plan view, so that " +
  "plan and its notes can't change right now. Try again in a minute. (Plans that aren't open, named by " +
  "plan_id, can change.)";

type Args = Record<string, unknown>;
// An optional argument the agent actually passed (false counts as not passed: `replace: false`)
const given = (v: unknown): boolean => v !== undefined && v !== null && v !== false;
const textResult = (text: string, isError = false) => ({ isError, content: [{ type: "text" as const, text }] });

// The request's body: undefined when the client went away, "too-big" past MAX_BODY. Chunks are joined
// before decoding, so a character split between two of them survives. A body that is too big is still
// read to the end (and dropped), so the client gets the 413 instead of a connection reset.
function readBody(req: IncomingMessage): Promise<Buffer | "too-big" | undefined> {
  return new Promise((resolve) => {
    let chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
      else chunks = [];
    });
    req.on("end", () => resolve(size > MAX_BODY ? "too-big" : Buffer.concat(chunks)));
    req.on("error", () => resolve(undefined));
    req.on("close", () => resolve(undefined)); // after "end" this changes nothing
  });
}

export class AgentServer {
  readonly token = randomBytes(24).toString("hex");
  readonly home = agentideHome();
  port = 0;
  registryFile = "";
  private http: HttpServer | undefined;
  private startedAt = Date.now();

  // `busy`: the tutor is mid-turn, working on the active plan
  constructor(
    private host: Host,
    private busy: () => boolean = () => false,
  ) {}

  get url(): string {
    return `http://127.0.0.1:${this.port}/mcp`;
  }

  async start(): Promise<void> {
    const http = createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        log.error("agent-link", `request failed: ${String(e?.message ?? e)}`);
        if (!res.headersSent) res.writeHead(500).end();
      });
    });
    this.http = http;
    await new Promise<void>((resolve, reject) => {
      http.once("error", reject);
      http.listen(0, "127.0.0.1", resolve);
    });
    this.port = (http.address() as { port: number }).port;
    this.publish();
    log.info("agent-link", `MCP server for other agents on ${this.url}`);
  }

  // Tell the launcher which folders this window has open (again when folders are added or removed).
  publish(): void {
    if (!this.port) return;
    try {
      this.registryFile = writeWindow(this.home, {
        pid: process.pid,
        port: this.port,
        token: this.token,
        folders: this.host.folders().map((f) => f.path),
        startedAt: this.startedAt,
      });
    } catch (e) {
      log.error("agent-link", `could not write ${this.home}: ${String((e as Error).message)}`);
    }
  }

  dispose(): void {
    if (this.registryFile) removeWindow(this.registryFile);
    this.http?.closeAllConnections();
    this.http?.close();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.url?.split("?")[0] !== "/mcp") return void res.writeHead(404).end();
    if (req.headers.authorization !== `Bearer ${this.token}`)
      return void res.writeHead(401).end();
    if (req.method !== "POST")
      return void res.writeHead(405, { allow: "POST" }).end();
    const raw = await readBody(req);
    if (raw === undefined) return;
    if (raw === "too-big") return void res.writeHead(413).end();
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      return void res.writeHead(400).end();
    }
    // stateless: a fresh MCP server per request, so nothing is lost when a window reloads
    const server = this.mcp();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  private mcp(): Server {
    const server = new Server(
      { name: "agentide", version: "1.0.0" },
      { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: TOOLS.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        inputSchema: t.function.parameters as { type: "object" },
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const { name } = req.params;
      if (!isAgentTool(name)) return textResult(`Unknown tool ${name}.`, true);
      const args: Args = { ...(req.params.arguments ?? {}) };
      log.info("agent-link", () => `${name} ${clip(JSON.stringify(args), 200)}`);
      const refused = this.refusal(name, args);
      if (refused) return textResult(refused, true);
      this.resolvePaths(args);
      const outside = this.outsideFolders(name, args);
      if (outside) return textResult(outside, true);
      const activePlan = this.host.store.plan()?.id;
      const out = await runTool(this.host, name, JSON.stringify(args), {
        activatePlan: name === "create_plan" ? this.activates(args) : undefined,
      });
      log.debug("agent-link", () => `→ ${out.ok ? "ok" : "failed"}: ${clip(out.result, 200)}`);
      if (!out.ok) return textResult(out.result, true);
      let text = out.result;
      if (out.planId) {
        const opened = this.host.store.plan()?.id === out.planId;
        text +=
          `\n\nplan_id: ${out.planId}. Pass it as plan_id to annotate_code, complete_step and get_plan for this plan. ` +
          this.whereItWent(opened, activePlan);
        this.host.toast(`Agent: ${out.label}${opened ? "" : " (saved in the Plan view)"}`);
      } else if (name !== "get_plan") this.host.toast(`Agent: ${out.label}`);
      return textResult(text);
    });
    return server;
  }

  // Agents name the plan a step belongs to (the open plan may not be theirs), and leave the open plan
  // alone while the tutor is working on it.
  private refusal(name: string, a: Args): string | undefined {
    const aboutAStep = name === "complete_step" || (name === "annotate_code" && a.step !== undefined);
    if (aboutAStep && !given(a.plan_id))
      return "Pass plan_id: the id create_plan gave you (get_plan lists every plan's id).";
    if (this.busy() && this.touchesOpenPlan(name, a)) return BUSY;
    return undefined;
  }

  // Whether a call changes the plan open in the Plan view, or the notes the user sees in the editor.
  private touchesOpenPlan(name: string, a: Args): boolean {
    const open = this.host.store.plan()?.id;
    switch (name) {
      case "get_plan":
        return false;
      case "create_plan": // a new plan is saved, not opened; replacing the open one changes it
        return given(a.replace) && a.replace === open;
      case "annotate_code": // a note on no step still opens its file in the editor
        return a.step === undefined || a.plan_id === open;
      default: // complete_step, clear_notes (which without plan_id clears every note)
        return !given(a.plan_id) || a.plan_id === open;
    }
  }

  // A note belongs in the window that has its file. One outside this window's folders (`../other-repo/…`)
  // would open another project's file here, and that project's own window would never show the note.
  private outsideFolders(name: string, a: Args): string | undefined {
    if (name !== "annotate_code" || typeof a.path !== "string" || !isAbsolute(a.path)) return undefined;
    const file = real(resolve(a.path)); // resolve() first: a file that doesn't exist keeps its ".."
    if (this.host.folders().some((f) => inside(file, real(f.path)))) return undefined;
    return `${a.path} isn't in this VS Code window's folders. Pass workspace set to the repository the file is in.`;
  }

  // What the agent is told about where its new plan is. `openBefore`: the plan open before the call.
  private whereItWent(opened: boolean, openBefore: string | undefined): string {
    if (opened) return "It is open in the user's Plan view.";
    const title = this.host.store.planState().plans.find((p) => p.id === openBefore)?.title;
    return title
      ? `The user has "${title}" open, so this one is saved in the Plan view's list until they open it.`
      : "The tutor in VS Code was busy, so this one is saved in the Plan view's list until the user opens it.";
  }

  // A new plan opens in the Plan view only when nothing else is open there (or it revises the plan
  // that is), and never while the tutor is mid-turn.
  private activates(a: Args): boolean {
    const open = this.host.store.plan();
    return !this.busy() && (!open || (typeof a.replace === "string" && a.replace === open.id));
  }

  // Relative paths are relative to the agent's project (`workspace`, which the launcher always fills in),
  // and paths under it are spelt the way this window spells its folder, so notes match the open files.
  private resolvePaths(a: Args): void {
    const ws = a.workspace;
    if (typeof ws !== "string" || !isAbsolute(ws)) return;
    const project = real(ws);
    const folder = this.host
      .folders()
      .map((f) => ({ path: f.path, real: real(f.path) }))
      .filter((f) => inside(project, f.real))
      .sort((x, y) => y.real.length - x.real.length)[0];
    if (!folder) return; // not this window's project: paths resolve as the tutor's do
    const dir = folder.path + project.slice(folder.real.length);
    const wsSlash = ws.replace(/\/$/, "") + "/";
    const fix = (p: unknown) => {
      if (typeof p !== "string" || !p) return p;
      if (!isAbsolute(p)) return join(dir, p);
      if (p === ws || p.startsWith(wsSlash)) return join(dir, p.slice(ws.length));
      return p; // somewhere else: left as it is
    };
    if (a.path !== undefined) a.path = fix(a.path);
    if (Array.isArray(a.steps))
      a.steps = a.steps.map((s) =>
        s && typeof s === "object" && Array.isArray((s as Args).files)
          ? { ...(s as Args), files: ((s as Args).files as unknown[]).map(fix) }
          : s,
      );
  }
}
