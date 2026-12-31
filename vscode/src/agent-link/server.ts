// The extension's MCP server for other agents (Claude Code, OpenCode…): they make plans and pin notes,
// the calls run through the same tool code as the tutor's own, and the results show up in this window's
// Plan view. Plain HTTP on localhost, with a token that only the files in ~/.agentide know.
import { createServer, type IncomingMessage, type Server as HttpServer } from "http";
import { randomBytes } from "crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import type { Host } from "../../../src/core/host";
import { clip, log } from "../../../src/core/log";
import { runTool } from "../../../src/core/tools";
import { agentideHome, removeWindow, writeWindow } from "./registry";
import { INSTRUCTIONS, agentToolDefs, isAgentTool } from "./tools";

const MAX_BODY = 1_000_000;
const TOOLS = agentToolDefs();

// The request's JSON, or undefined when it isn't any.
function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > MAX_BODY) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve(undefined);
      }
    });
    req.on("error", () => resolve(undefined));
  });
}

export class AgentServer {
  readonly token = randomBytes(24).toString("hex");
  readonly home = agentideHome();
  port = 0;
  registryFile = "";
  private http: HttpServer | undefined;
  private startedAt = Date.now();

  constructor(private host: Host) {}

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

  private async handle(req: IncomingMessage, res: import("http").ServerResponse): Promise<void> {
    if (req.url?.split("?")[0] !== "/mcp") return void res.writeHead(404).end();
    if (req.headers.authorization !== `Bearer ${this.token}`)
      return void res.writeHead(401).end();
    if (req.method !== "POST")
      return void res.writeHead(405, { allow: "POST" }).end();
    const body = await readJson(req);
    if (body === undefined) return void res.writeHead(400).end();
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
      const { name, arguments: args } = req.params;
      if (!isAgentTool(name))
        return { isError: true, content: [{ type: "text", text: `Unknown tool ${name}.` }] };
      log.info("agent-link", () => `${name} ${clip(JSON.stringify(args ?? {}), 200)}`);
      const out = await runTool(this.host, name, JSON.stringify(args ?? {}));
      log.debug("agent-link", () => `→ ${out.ok ? "ok" : "failed"}: ${clip(out.result, 200)}`);
      this.host.toast(`Agent: ${out.label}`);
      return { isError: !out.ok, content: [{ type: "text", text: out.result }] };
    });
    return server;
  }
}
