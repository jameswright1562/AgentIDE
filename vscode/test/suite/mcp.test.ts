// MCP connections against a real MCP server started in the test: tools offered, read-only ones run freely, the Connections screen.
import * as assert from "assert";
import * as vscode from "vscode";
import { createServer, type Server as HttpServer } from "http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { COMMANDS, executeCommand } from "../../src/commands";
import type { TutorApi } from "../../src/extension";
import type { FakeLlm } from "../fake-llm";
import {
  fakeLlmHelpers,
  resetWithFake,
  startFakeProvider,
} from "./fake-provider";
import { api, pendingConfirm, reset, toolRows, waitFor } from "./util";

// A tiny MCP server like Jira's: one tool that reads, one that changes something.
async function startFakeMcp(): Promise<{
  url: string;
  calls: string[];
  close(): Promise<void>;
}> {
  const calls: string[] = [];
  const http: HttpServer = createServer(async (req, res) => {
    const server = new Server(
      { name: "fake-jira", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "get_issue",
          description: "Read a Jira issue",
          inputSchema: {
            type: "object",
            properties: { key: { type: "string" } },
          },
          annotations: { readOnlyHint: true },
        },
        {
          name: "create_issue",
          description: "Create a Jira issue",
          inputSchema: {
            type: "object",
            properties: { title: { type: "string" } },
          },
        },
      ],
    }));
    server.setRequestHandler(CallToolRequestSchema, async (r) => {
      calls.push(`${r.params.name} ${JSON.stringify(r.params.arguments)}`);
      return {
        content: [
          {
            type: "text",
            text:
              r.params.name === "get_issue"
                ? "APP-7: The add function subtracts"
                : "Created APP-8",
          },
        ],
      };
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () =>
      transport.handleRequest(req, res, body ? JSON.parse(body) : undefined),
    );
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const port = (http.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    calls,
    close: () =>
      new Promise((r) => (http.closeAllConnections?.(), http.close(() => r()))),
  };
}

describe("newer features", () => {
  let a: TutorApi;
  let fake: FakeLlm;
  let stop: () => Promise<void>;
  const { script } = fakeLlmHelpers(() => fake);

  before(async () => {
    a = await api();
    ({ fake, stop } = await startFakeProvider(a, {
      sessionHeader: "x-opencode-session",
    }));
  });
  beforeEach(() => resetWithFake(a, fake));
  after(async () => {
    await stop();
    await reset(a);
  });

  describe("MCP connections", () => {
    let mcp: Awaited<ReturnType<typeof startFakeMcp>>;
    before(async () => (mcp = await startFakeMcp()));
    after(async () => {
      await a.mcp.remove("jira");
      await mcp.close();
    });

    it("connects, offers the tools, runs read-only ones freely and asks before the others", async () => {
      await a.mcp.add({ id: "jira", name: "Fake Jira", type: "http", url: mcp.url, auth: "none", enabled: true });
      await waitFor(() => a.mcp.hub.status("jira").state === "connected", "the MCP server to connect");
      assert.deepStrictEqual(a.mcp.hub.status("jira").tools.map((t) => [t.tool, t.readOnly]), [
        ["jira__get_issue", true],
        ["jira__create_issue", false],
      ]);

      script([
        { tools: [{ name: "jira__get_issue", args: { key: "APP-7" } }] },
        { content: "APP-7 is about the add function." },
      ]);
      await a.chat.ask("What is APP-7?");
      const sent = fake.requests[0].body;
      assert.ok(sent.tools.some((t: any) => t.function.name === "jira__get_issue"));
      assert.match(sent.messages[0].content, /Connected services \(MCP\)/);
      assert.deepStrictEqual(mcp.calls, ['get_issue {"key":"APP-7"}']);
      const toolMsg = fake.requests[1].body.messages.find((m: any) => m.role === "tool");
      assert.match(toolMsg.content, /APP-7: The add function subtracts/);
      assert.ok(toolRows(a).some((r: any) => /Fake Jira: get_issue/.test(r.label)));

      script([
        { tools: [{ name: "jira__create_issue", args: { title: "Fix add" } }] },
        { content: "Done." },
      ]);
      const turn = a.chat.ask("File a bug");
      const card = await waitFor(() => pendingConfirm(a), "the OK card for a tool that changes something");
      assert.strictEqual((card as any).tool, "mcp");
      assert.match((card as any).title, /Fake Jira/);
      assert.strictEqual(mcp.calls.length, 1, "not called before the OK");
      a.chat.tutor.answerConfirm(card.id, "approved");
      await turn;
      assert.strictEqual(mcp.calls[1], 'create_issue {"title":"Fix add"}');
    });

    it("the Connections screen opens and draws", async () => {
      await executeCommand(COMMANDS.connections);
      await waitFor(
        () => vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label === "AgentIDE Connections")),
        "the Connections tab",
      );
      await executeCommand(COMMANDS.closeAllEditors);
    });
  });
});
