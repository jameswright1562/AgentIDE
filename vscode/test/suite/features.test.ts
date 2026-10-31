// The newer pieces: providers merged with yours, edit_file at the end of a file, the tutor's memory,
// MCP connections (a real MCP server in the test), inline suggestions and the usage ring per chat.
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
import { startFakeLlm, type FakeLlm, type Step } from "../fake-llm";
import {
  api,
  p,
  pendingConfirm,
  reset,
  text,
  toolRows,
  useProvider,
  waitFor,
  writeText,
} from "./util";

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

const cancelled: vscode.CancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose() {} }),
};
const inlineContext: vscode.InlineCompletionContext = {
  triggerKind: vscode.InlineCompletionTriggerKind.Invoke,
  selectedCompletionInfo: undefined,
  requestUuid: "test",
  requestIssuedDateTime: Date.now(),
  earliestShownDateTime: Date.now(),
} as unknown as vscode.InlineCompletionContext;

describe("newer features", () => {
  let a: TutorApi;
  let fake: FakeLlm;
  let restore: () => Promise<void>;
  const script = (steps: Step[]) => fake.script.push(...steps);

  before(async () => {
    a = await api();
    fake = await startFakeLlm();
    restore = await useProvider(
      a,
      {
        id: "fake",
        name: "Fake LLM",
        baseUrl: fake.url,
        sessionHeader: "x-opencode-session",
      } as any,
      "fake-model",
    );
  });
  beforeEach(async () => {
    await reset(a);
    fake.requests.length = 0;
    fake.script.length = 0;
  });
  after(async () => {
    await restore();
    await fake.close();
    await reset(a);
  });

  describe("providers", () => {
    it("adding your own provider keeps the built-in ones, OpenCode Go and NanoGPT included", () => {
      const ids = a.settings.current.providers.map((x) => x.id);
      for (const id of ["openai", "claude-sub", "chatgpt-sub", "opencode-go", "nanogpt-sub", "fake"])
        assert.ok(ids.includes(id), `missing provider ${id}`);
      const go = a.settings.provider("opencode-go")!;
      assert.strictEqual(go.sessionHeader, "x-opencode-session");
      assert.strictEqual(a.settings.provider("nanogpt-sub")!.baseUrl, "https://api.nano-gpt.com/api/subscription/v1");
    });

    it("sends a stable per-chat session header and names itself", async () => {
      script([{ content: "one" }, { content: "two" }]);
      await a.chat.ask("first");
      await a.chat.ask("second");
      const [r1, r2] = fake.requests;
      assert.ok(r1.headers["x-opencode-session"]);
      assert.strictEqual(r1.headers["x-opencode-session"], r2.headers["x-opencode-session"]);
      assert.strictEqual(r1.headers["x-opencode-session"], a.chat.id());
      assert.match(String(r1.headers["user-agent"]), /^AgentIDE\//);
      a.chat.newChat();
      script([{ content: "three" }]);
      await a.chat.ask("third");
      assert.notStrictEqual(fake.requests[2].headers["x-opencode-session"], r1.headers["x-opencode-session"]);
    });
  });

  describe("edit_file at the edges of a file", () => {
    it("appends after the last line of a file without a final newline", async () => {
      writeText("tail3.txt", "a\nb");
      const r = await a.runTool("edit_file", { path: "tail3.txt", start_line: 3, end_line: 2, old_text: "", new_text: "c" });
      assert.ok(r.ok, r.result);
      assert.strictEqual(text("tail3.txt"), "a\nb\nc");
    });

    it("appends after the last line of a file that ends with a newline", async () => {
      writeText("tail4.txt", "a\nb\n");
      const r = await a.runTool("edit_file", { path: "tail4.txt", start_line: 3, end_line: 2, old_text: "", new_text: "c" });
      assert.ok(r.ok, r.result);
      assert.strictEqual(text("tail4.txt"), "a\nb\nc\n");
    });

    it("refuses line numbers past the end instead of overwriting the last line", async () => {
      writeText("tail5.txt", "a\nb\n");
      const r = await a.runTool("edit_file", { path: "tail5.txt", start_line: 20, end_line: 22, old_text: "", new_text: "X" });
      assert.strictEqual(r.ok, false);
      assert.match(r.result, /past the end/);
      assert.strictEqual(text("tail5.txt"), "a\nb\n");
    });

    it("treats a missing end_line as an insert", async () => {
      writeText("tail6.txt", "a\nb\n");
      const r = await a.runTool("edit_file", { path: "tail6.txt", start_line: 2, old_text: "", new_text: "between" });
      assert.ok(r.ok, r.result);
      assert.strictEqual(text("tail6.txt"), "a\nbetween\nb\n");
    });
  });

  describe("memory", () => {
    beforeEach(async () => {
      await a.memory.save("user", []);
      await a.memory.save("project", []);
    });

    it("remember and forget store memories, and the prompt includes them", async () => {
      let r = await a.runTool("remember", { text: "Knows Python well; compare to Python.", scope: "user" });
      assert.ok(r.ok, r.result);
      r = await a.runTool("remember", { text: "The app uses SwiftData." });
      assert.ok(r.ok);
      assert.deepStrictEqual(a.memory.list("user").map((m) => m.text), ["Knows Python well; compare to Python."]);
      assert.deepStrictEqual(a.memory.list("project").map((m) => m.text), ["The app uses SwiftData."]);
      // the same text again doesn't duplicate it
      await a.runTool("remember", { text: "the app uses swiftdata." });
      assert.strictEqual(a.memory.list("project").length, 1);

      script([{ content: "ok" }]);
      await a.chat.ask("hi");
      const system = fake.requests[0].body.messages[0].content as string;
      assert.match(system, /## Your memory/);
      assert.match(system, /Knows Python well/);
      assert.ok(fake.requests[0].body.tools.some((t: any) => t.function.name === "remember"));

      const id = a.memory.list("project")[0].id;
      r = await a.runTool("forget", { id });
      assert.ok(r.ok);
      assert.strictEqual(a.memory.list("project").length, 0);
    });

    it("replaces updates a memory in place", async () => {
      await a.runTool("remember", { text: "Goal: a todo app" });
      const id = a.memory.list("project")[0].id;
      await a.runTool("remember", { text: "Goal: a workout tracker", replaces: id });
      assert.deepStrictEqual(a.memory.list("project").map((m) => [m.id, m.text]), [[id, "Goal: a workout tracker"]]);
    });

    it("replaces finds a memory in the other scope: kept there without a scope, moved with one", async () => {
      await a.runTool("remember", { text: "Prefers Python comparisons", scope: "user" });
      const id = a.memory.list("user")[0].id;
      // no scope: the correction stays "about the user", and the old text is gone
      await a.runTool("remember", { text: "Prefers JavaScript comparisons", replaces: id });
      assert.deepStrictEqual(a.memory.list("user").map((m) => [m.id, m.text]), [[id, "Prefers JavaScript comparisons"]]);
      assert.strictEqual(a.memory.list("project").length, 0);
      // a scope of its own moves it there
      await a.runTool("remember", { text: "This project compares to JavaScript", scope: "project", replaces: id });
      assert.strictEqual(a.memory.list("user").length, 0);
      assert.deepStrictEqual(a.memory.list("project").map((m) => m.id), [id]);
    });

    it("turning memory off removes the tools", async () => {
      const cfg = vscode.workspace.getConfiguration("agentide");
      await cfg.update("memory.enabled", false, vscode.ConfigurationTarget.Global);
      try {
        script([{ content: "ok" }]);
        await a.chat.ask("hi");
        assert.ok(!fake.requests[0].body.tools.some((t: any) => t.function.name === "remember"));
      } finally {
        await cfg.update("memory.enabled", undefined, vscode.ConfigurationTarget.Global);
      }
    });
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

  describe("inline suggestions", () => {
    afterEach(async () => {
      const c = vscode.workspace.getConfiguration("agentide.inline");
      for (const k of ["provider", "model", "mode", "debounceMs"]) await c.update(k, undefined, vscode.ConfigurationTarget.Global);
    });

    it("asks a chat model for ghost text and cleans up its answer", async () => {
      const c = vscode.workspace.getConfiguration("agentide.inline");
      await c.update("provider", "fake", vscode.ConfigurationTarget.Global);
      await c.update("model", "fake-coder", vscode.ConfigurationTarget.Global);
      await c.update("debounceMs", 0, vscode.ConfigurationTarget.Global);
      writeText("web/sum.ts", "export function sum(a: number, b: number) {\n  return \n}\n");
      const doc = await vscode.workspace.openTextDocument(p("web/sum.ts"));
      fake.script.push({ content: "```ts\na + b\n```" });
      // the completion request is not streamed: the fake answers it like any other
      const items = await a.inline.provideInlineCompletionItems(doc, new vscode.Position(1, 9), inlineContext, cancelled);
      assert.strictEqual(items.length, 1);
      assert.strictEqual(items[0].insertText, "a + b");
      assert.strictEqual(fake.requests[0].body.model, "fake-coder");
      assert.match(fake.requests[0].body.messages[1].content, /return <CURSOR>/);
    });

    it("stays quiet in the middle of a word and when turned off", async () => {
      writeText("web/sum.ts", "const total = 1\n");
      const doc = await vscode.workspace.openTextDocument(p("web/sum.ts"));
      const c = vscode.workspace.getConfiguration("agentide.inline");
      await c.update("provider", "fake", vscode.ConfigurationTarget.Global);
      await c.update("model", "fake-coder", vscode.ConfigurationTarget.Global);
      assert.deepStrictEqual(await a.inline.provideInlineCompletionItems(doc, new vscode.Position(0, 8), inlineContext, cancelled), []);
      await c.update("mode", "off", vscode.ConfigurationTarget.Global);
      assert.deepStrictEqual(await a.inline.provideInlineCompletionItems(doc, new vscode.Position(0, 15), inlineContext, cancelled), []);
      assert.strictEqual(fake.requests.length, 0);
    });
  });

  describe("learning", () => {
    it("a note's hint ladder opens one hint at a time before the solution", async () => {
      const r = await a.runTool("annotate_code", {
        path: "Sources/main.swift",
        start_line: 3,
        kind: "change",
        title: "Wrong operator",
        message: "Look at the operator.",
        hints: ["Which symbol adds?", "Swap one character."],
        suggestion: "    return a + b",
      });
      assert.ok(r.ok, r.result);
      let [t] = a.notes.describe();
      assert.match(t.contextValue, /canHint/);
      assert.doesNotMatch(t.contextValue, /canApply|canReveal/);
      assert.match(t.body, /2 hints left/);
      await executeCommand(COMMANDS.noteHint, t.id);
      [t] = a.notes.describe();
      assert.match(t.body, /Hint 1:\*\* Which symbol adds\?/);
      assert.match(t.contextValue, /canHint/);
      await executeCommand(COMMANDS.noteHint, t.id);
      [t] = a.notes.describe();
      assert.match(t.body, /Hint 2:/);
      assert.doesNotMatch(t.contextValue, /canHint/);
      assert.match(t.contextValue, /canApply/); // balanced mode: the solution after the last hint
      assert.match(t.body, /return a \+ b/);
    });

    it("@ mentions attach a file, the selection and the problems for the model only", async () => {
      script([{ content: "Seen." }]);
      const ed = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(p("Sources/main.swift")));
      ed.selection = new vscode.Selection(1, 0, 2, 5);
      await a.chat.ask("Compare @file:hello.py with @selection please");
      const user = fake.requests[0].body.messages.at(-1).content as string;
      assert.match(user, /^Compare @file:hello\.py with @selection please\n\n<attached>/);
      assert.match(user, /### @file hello\.py\n1\| print\("hello from python"\)/);
      assert.match(user, /### @selection Sources\/main\.swift lines 2-3/);
      assert.strictEqual((a.chat.entries()[0] as any).content, "Compare @file:hello.py with @selection please");
    });

    it("exports a learning journal with concepts, notes, memories and plans", async () => {
      const { journalMarkdown } = await import("../../../src/core/journal");
      const md = journalMarkdown({
        concepts: [{ id: "1", name: "Optionals", summary: "A value or nil.", language: "Swift", learnedAt: 0, confidence: 3 }],
        notes: [{ id: "n", path: p("Sources/main.swift"), startLine: 3, endLine: 3, kind: "change", title: "Fix add", message: "Use +", status: "open", collapsed: false, revealed: false, createdAt: 0 }],
        memories: [{ id: "m", text: "Knows Python", scope: "user", createdAt: 0 }],
        plans: { plans: [{ id: "p", title: "Calculator", summary: "", current: 0, createdAt: 0, steps: [{ id: "s", title: "Add", goal: "", details: "", files: [], status: "done" }] }], activePlanId: "p" },
        folders: a.host.folders(),
        now: 0,
      });
      assert.match(md, /\*\*Optionals\*\* ★★★☆☆/);
      assert.match(md, /`Sources\/main\.swift:3` · Change this/);
      assert.match(md, /- Knows Python _\(about you\)_/);
      assert.match(md, /### Calculator — 1 of 1 steps done\n\n- \[x\] 1\. Add/);
    });
  });

  describe("edit cards", () => {
    it("Compare opens VS Code's diff view of the proposed edit", async () => {
      script([
        { tools: [{ name: "edit_file", args: { path: "Sources/main.swift", start_line: 3, end_line: 3, old_text: "    return a - b", new_text: "    return a + b" } }] },
        { content: "done" },
      ]);
      const turn = a.chat.ask("fix it for me");
      const card = await waitFor(() => pendingConfirm(a), "the edit card");
      assert.strictEqual((card as any).startLine, 3);
      await (a.chat as any).showDiff(card.id);
      await waitFor(
        () => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff,
        "the diff tab",
      );
      const input = vscode.window.tabGroups.activeTabGroup.activeTab!.input as vscode.TabInputTextDiff;
      const right = await vscode.workspace.openTextDocument(input.modified);
      assert.match(right.getText(), /return a \+ b/);
      assert.match(text("Sources/main.swift"), /return a - b/, "nothing written before the OK");
      a.chat.tutor.answerConfirm(card.id, "denied");
      await turn;
    });
  });

  describe("the usage ring", () => {
    it("comes back with its chat after switching away and back", async () => {
      script([{ content: "hello", usage: { prompt: 1200, completion: 30, cached: 1000 } }]);
      await a.chat.ask("count my tokens");
      const first = a.chat.id();
      assert.deepStrictEqual(
        { used: a.chat.state().usage?.used, cached: a.chat.state().usage?.cached },
        { used: 1230, cached: 1000 },
      );
      a.chat.newChat();
      assert.strictEqual(a.chat.state().usage, undefined);
      script([{ content: "x" }]);
      await a.chat.ask("another chat");
      await a.chat.flush();
      a.chat.switchChat(first);
      assert.strictEqual(a.chat.state().usage?.used, 1230);
      assert.deepStrictEqual(a.chat.state().usage?.total, { input: 1200, output: 30, cost: undefined });
    });
  });
});
