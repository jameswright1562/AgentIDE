// The chat loop against a scripted OpenAI-compatible server: streaming, tool calls, OK cards, saved chats.
import * as assert from "assert";
import { readFileSync } from "fs";
import * as vscode from "vscode";
import { modelsFor } from "../../../src/main/chat-stream";
import type { TutorApi } from "../../src/extension";
import { COMMANDS, executeCommand } from "../../src/commands";
import { startFakeLlm, type FakeLlm, type Step } from "../fake-llm";
import {
  api,
  lastAssistant,
  p,
  pendingConfirm,
  reset,
  text,
  toolRows,
  useProvider,
  waitFor,
} from "./util";

describe("the chat", () => {
  let a: TutorApi;
  let fake: FakeLlm;
  let restore: () => Promise<void>;

  const script = (steps: Step[]) => fake.script.push(...steps);
  const sentTools = (i = 0) =>
    (fake.requests[i].body.tools ?? []).map((t: any) => t.function.name);
  const lastMessages = (i = fake.requests.length - 1) =>
    fake.requests[i].body.messages as {
      role: string;
      content: string;
      name?: string;
    }[];

  before(async () => {
    a = await api();
    fake = await startFakeLlm();
    restore = await useProvider(
      a,
      { id: "fake", name: "Fake LLM", baseUrl: fake.url },
      "fake-model",
    );
    await a.settings.setKey("fake", "sk-test-123");
    await waitFor(
      () => a.settings.provider("fake")?.apiKey === "sk-test-123",
      "the API key to load from secret storage",
    );
  });
  beforeEach(async () => {
    await reset(a);
    fake.requests.length = 0;
    fake.script.length = 0;
  });
  after(async () => {
    await restore();
    await a.settings.setKey("fake", "");
    await fake.close();
    await reset(a);
  });

  it("streams a plain reply and sends the system prompt, repo instructions and the key", async () => {
    await a.runTool("open_file", { path: "Sources/main.swift", line: 3 });
    script([
      {
        content:
          "Hello! `add` should add the numbers, see `Sources/main.swift:3`.",
      },
    ]);
    await a.chat.ask("What is wrong?");
    const [user, reply] = a.chat.entries() as any[];
    assert.strictEqual(user.role, "user");
    assert.strictEqual(user.content, "What is wrong?");
    assert.strictEqual(user.context, "Sources/main.swift:3");
    assert.strictEqual(reply.role, "assistant");
    assert.match(reply.content, /^Hello! `add` should add/);
    assert.strictEqual(reply.streaming, false);
    assert.strictEqual(a.chat.busy(), false);

    const req = fake.requests[0];
    assert.strictEqual(req.auth, "Bearer sk-test-123");
    assert.strictEqual(req.body.model, "fake-model");
    assert.strictEqual(req.body.stream, true);
    const sys = lastMessages(0)[0];
    assert.strictEqual(sys.role, "system");
    assert.match(
      sys.content,
      /built into AgentIDE, the tutor extension inside Visual Studio Code/,
    );
    assert.match(sys.content, /Learning mode \(ON\)/);
    assert.match(
      sys.content,
      /BANANA-RULE/,
      "CLAUDE.md of the folder is included",
    );
    assert.match(
      sys.content,
      /Active file: Sources\/main\.swift \(swift\), cursor at line 3, column 1/,
    );
    assert.match(sys.content, / {1,2}3\|     return a - b/);
    assert.match(sys.content, /Files \(\d+\):[\s\S]*Sources\/main\.swift/);
    assert.deepStrictEqual(sentTools().sort(), [
      "annotate_code",
      "ask_user",
      "clear_notes",
      "complete_step",
      "create_file",
      "create_plan",
      "delegate",
      "edit_file",
      "forget",
      "list_files",
      "open_file",
      "read_file",
      "record_concept",
      "remember",
      "run_command",
      "run_file",
      "search_code",
    ]);
    const runDesc = fake.requests[0].body.tools.find(
      (t: any) => t.function.name === "run_file",
    ).function.description;
    assert.ok(!/Simulator/.test(runDesc), "no iOS talk in the extension");
    assert.strictEqual(lastMessages(0).at(-1)!.content, "What is wrong?");
  });

  it("runs tool calls (a note on the code), feeds the result back and ends with the reply", async () => {
    script([
      {
        tools: [
          {
            name: "annotate_code",
            args: {
              path: "Sources/main.swift",
              start_line: 3,
              kind: "change",
              title: "Wrong operator",
              message: "Use +",
              suggestion: "    return a + b",
            },
          },
        ],
      },
      { content: "I left a note on line 3." },
    ]);
    await a.chat.ask("Fix my calculator");
    assert.strictEqual(fake.requests.length, 2);
    const notes = a.notes.describe();
    assert.strictEqual(notes.length, 1);
    assert.deepStrictEqual(
      [notes[0].path, notes[0].startLine],
      [p("Sources/main.swift"), 3],
    );
    const rows = toolRows(a) as any[];
    assert.match(
      rows[0].label,
      /^Note on Sources\/main\.swift:3 — Wrong operator$/,
    );
    assert.strictEqual(rows[0].ok, true);
    const second = lastMessages(1);
    assert.strictEqual(second.at(-1)!.role, "tool");
    assert.match(second.at(-1)!.content, /Note shown on lines 3-3/);
    assert.strictEqual(second.at(-2)!.role, "assistant");
    assert.match(lastAssistant(a)!.content, /I left a note/);
    assert.match(
      lastMessages(1)[0].content,
      /Open tutor notes in the editor:\n- Sources\/main\.swift:3-3 \[change\] Wrong operator/s,
    );
  });

  it("shows an OK card before running code; Run executes it and the tutor sees the output", async () => {
    script([
      { tools: [{ name: "run_file", args: { path: "hello.py" } }] },
      { content: "It printed hello." },
    ]);
    const turn = a.chat.ask("Run hello.py");
    const card = (await waitFor(() => pendingConfirm(a), "the OK card")) as any;
    assert.strictEqual(card.tool, "run_file");
    assert.strictEqual(card.title, "Run hello.py?");
    assert.strictEqual(card.command, "python3 'hello.py'");
    assert.strictEqual(a.host.lastRun(), null, "nothing ran before the answer");
    a.chat.tutor.answerConfirm(card.id, "approved");
    await turn;
    assert.strictEqual(
      (a.chat.entries().find((e) => e.id === card.id) as any).status,
      "approved",
    );
    const row = (toolRows(a) as any[]).at(-1);
    assert.match(row.label, /^Ran hello\.py → exit 0$/);
    assert.match(
      lastMessages(1).at(-1)!.content,
      /Exit code: 0\nhello from python/,
    );
    assert.match(lastAssistant(a)!.content, /printed hello/);
  });

  it("Skip does not run the code or touch the file, and tells the tutor so", async () => {
    script([
      {
        tools: [
          {
            name: "edit_file",
            args: {
              path: "web/app.ts",
              start_line: 2,
              end_line: 2,
              old_text: "  return n * 3",
              new_text: "  return n * 2",
            },
          },
        ],
      },
      { content: "OK, skipped." },
    ]);
    const turn = a.chat.ask("Fix double");
    const card = (await waitFor(() => pendingConfirm(a), "the OK card")) as any;
    assert.strictEqual(card.tool, "edit_file");
    assert.strictEqual(card.title, "Edit web/app.ts (lines 2–2)?");
    assert.strictEqual(card.before, "  return n * 3");
    assert.strictEqual(card.after, "  return n * 2");
    assert.strictEqual(card.lang, "typescript");
    a.chat.tutor.answerConfirm(card.id, "denied");
    await turn;
    assert.strictEqual(text("web/app.ts").split("\n")[1], "  return n * 3");
    assert.match(
      lastMessages(1).at(-1)!.content,
      /^Not done: the user clicked Skip/,
    );
    assert.strictEqual(
      (toolRows(a) as any[]).at(-1).label,
      "You skipped the edit",
    );
  });

  it("Apply edit changes and saves the file", async () => {
    script([
      {
        tools: [
          {
            name: "edit_file",
            args: {
              path: "web/app.ts",
              start_line: 2,
              end_line: 2,
              old_text: "  return n * 3",
              new_text: "  return n * 2",
            },
          },
        ],
      },
      { content: "Done." },
    ]);
    const turn = a.chat.ask("Fix double");
    a.chat.tutor.answerConfirm(
      ((await waitFor(() => pendingConfirm(a), "the OK card")) as any).id,
      "approved",
    );
    await turn;
    assert.strictEqual(text("web/app.ts").split("\n")[1], "  return n * 2");
    assert.match(
      lastMessages(1).at(-1)!.content,
      /Done\. Lines 1-\d+ now:\n.*return n \* 2/s,
    );
  });

  it("an insert before line 1 shows as an insert on its OK card, not a replacement", async () => {
    script([
      {
        tools: [
          {
            name: "edit_file",
            args: {
              path: "web/app.ts",
              start_line: 1,
              end_line: 0,
              old_text: "",
              new_text: "// added\n",
            },
          },
        ],
      },
      { content: "Skipped." },
    ]);
    const turn = a.chat.ask("Add a comment at the top");
    const card = (await waitFor(() => pendingConfirm(a), "the OK card")) as any;
    assert.strictEqual(card.title, "Edit web/app.ts (before line 1)?");
    assert.strictEqual(card.before, "", "no existing line is shown as replaced");
    assert.strictEqual(card.startLine, 1);
    assert.strictEqual(card.endLine, 0);
    a.chat.tutor.answerConfirm(card.id, "denied");
    await turn;
  });

  it("running out of tool rounds says so and offers Continue", async () => {
    script(
      Array.from({ length: 14 }, () => ({
        tools: [{ name: "list_files", args: {} }],
      })),
    );
    await a.chat.ask("Look around a lot");
    assert.strictEqual(fake.requests.length, 14);
    const notice = a.chat.entries().at(-1) as any;
    assert.strictEqual(notice.role, "notice");
    assert.strictEqual(notice.limit, "steps");
    assert.strictEqual(notice.action, "continue");
    assert.match(notice.content, /stopped after 14 rounds/);
  });

  it("stopping while an OK card is open skips it and ends the turn", async () => {
    script([
      { tools: [{ name: "run_file", args: { path: "hello.py" } }] },
      { content: "never sent" },
    ]);
    const turn = a.chat.ask("Run it");
    const card = (await waitFor(() => pendingConfirm(a), "the OK card")) as any;
    a.chat.tutor.stop();
    await turn;
    assert.strictEqual(
      (a.chat.entries().find((e) => e.id === card.id) as any).status,
      "denied",
    );
    assert.strictEqual(a.chat.busy(), false);
    assert.strictEqual(a.host.lastRun(), null);
  });

  it("shows API errors in the chat", async () => {
    script([
      {
        fail: {
          status: 401,
          text: '{"error":{"message":"Incorrect API key provided"}}',
        },
      },
    ]);
    await a.chat.ask("hi");
    const err = a.chat.entries().find((e) => e.role === "error") as any;
    assert.match(err.content, /HTTP 401.*Incorrect API key/);
    assert.strictEqual(a.chat.busy(), false);
  });

  it("without tool calling, <note> tags in the reply become notes", async () => {
    const back = await useProvider(
      a,
      { id: "fake", name: "Fake LLM", baseUrl: fake.url },
      "fake-model",
      { "chat.useTools": false },
    );
    try {
      script([
        {
          content:
            'Look at this.\n<note path="Sources/main.swift" line="3" kind="change" title="Operator">\nUse plus.\n<suggestion>\n    return a + b\n</suggestion>\n</note>\nThat is it.',
        },
      ]);
      await a.chat.ask("help");
      assert.strictEqual(fake.requests[0].body.tools, undefined);
      assert.match(
        lastMessages(0)[0].content,
        /Pointing at code \(tool calls unavailable\)/,
      );
      assert.ok(!/<note/.test(lastAssistant(a)!.content));
      const [t] = a.notes.describe();
      assert.strictEqual(t.label, "Operator");
      assert.match(t.body, /return a \+ b/);
    } finally {
      await back();
      await useProvider(
        a,
        { id: "fake", name: "Fake LLM", baseUrl: fake.url },
        "fake-model",
      );
    }
  });

  it("lists the models of a provider", async () => {
    assert.deepStrictEqual(await modelsFor(a.settings.provider("fake")!), [
      "fake-a",
      "fake-b",
    ]);
  });

  it("keeps chats per workspace: new chat, switch back, delete", async () => {
    script([{ content: "first answer" }, { content: "second answer" }]);
    await a.chat.ask("first question");
    const firstId = a.chat.state().chatId;
    a.chat.newChat();
    assert.strictEqual(a.chat.entries().length, 0);
    await a.chat.ask("second question");
    await a.chat.flush();
    const sessions = a.chat.state().sessions;
    assert.deepStrictEqual(
      sessions.map((s) => s.title),
      ["second question", "first question"],
    );
    a.chat.switchChat(firstId);
    assert.strictEqual((a.chat.entries()[0] as any).content, "first question");
    assert.match((a.chat.entries()[1] as any).content, /first answer/);
    assert.strictEqual(
      a.chat.history().length,
      2,
      "the model sees this chat's history only",
    );
    // the next question continues the old chat
    script([{ content: "third" }]);
    await a.chat.ask("and one more");
    assert.deepStrictEqual(
      lastMessages()
        .filter((m) => m.role !== "system")
        .map((m) => m.content),
      ["first question", "first answer", "and one more"],
    );
    a.chat.deleteChat(firstId);
    assert.ok(!a.chat.state().sessions.some((s) => s.id === firstId));
    assert.strictEqual(a.chat.entries().length, 0);
  });

  it("saves chats in workspaceState so a reload finds them", async () => {
    script([{ content: "remember me" }]);
    await a.chat.ask("persist this");
    await a.chat.flush();
    const saved = a.host.store["state"].get("agentide.chats") as {
      chats: { title: string; entries: unknown[] }[];
    };
    assert.strictEqual(saved.chats[0].title, "persist this");
    assert.strictEqual(saved.chats[0].entries.length, 2);
  });

  it("new chat during a live stream does not inherit old entries or model history", async () => {
    script([
      { content: "old partial reply", hang: true },
      { content: "new answer" },
    ]);
    const old = a.chat.ask("old question");
    await waitFor(
      () => lastAssistant(a)?.content.includes("old partial"),
      "the old stream to start",
    );
    a.chat.newChat();
    const next = a.chat.ask("new question");
    await Promise.all([old, next]);
    assert.deepStrictEqual(
      a.chat.history().map((m) => m.content),
      ["new question", "new answer"],
    );
    assert.strictEqual(a.chat.entries().length, 2);
    assert.strictEqual(a.chat.busy(), false);
    assert.deepStrictEqual(
      lastMessages()
        .filter((m) => m.role !== "system")
        .map((m) => m.content),
      ["new question"],
    );
  });

  it("deleting an active streaming chat stops it and never resurrects it on save", async () => {
    script([{ content: "delete this partial", hang: true }]);
    const turn = a.chat.ask("delete me");
    await waitFor(
      () => lastAssistant(a)?.content.includes("delete this"),
      "stream",
    );
    const id = a.chat.state().chatId;
    a.chat.deleteChat(id);
    await turn;
    await a.chat.flush();
    assert.strictEqual(a.chat.busy(), false);
    assert.strictEqual(a.chat.entries().length, 0);
    assert.strictEqual(a.chat.history().length, 0);
    assert.ok(!a.chat.state().sessions.some((s) => s.id === id));
  });

  it("new chat while approval is pending cannot receive the skipped old action", async () => {
    script([
      {
        tools: [
          {
            name: "edit_file",
            args: {
              path: "web/app.ts",
              start_line: 2,
              end_line: 2,
              old_text: "  return n * 3",
              new_text: "BAD",
            },
          },
        ],
      },
      { content: "fresh answer" },
    ]);
    const old = a.chat.ask("edit the old chat");
    await waitFor(() => pendingConfirm(a), "old approval card");
    a.chat.newChat();
    const next = a.chat.ask("fresh question");
    await Promise.all([old, next]);
    assert.strictEqual(a.chat.entries().length, 2);
    assert.strictEqual(text("web/app.ts").split("\n")[1], "  return n * 3");
    assert.deepStrictEqual(
      a.chat.history().map((m) => m.content),
      ["fresh question", "fresh answer"],
    );
  });

  it("the sidebar webview loads and draws the conversation and OK cards", async function () {
    this.timeout(40_000);
    script([
      {
        content:
          "A *drawn* reply with `Sources/main.swift:3` and\n\n```swift\nlet x = 1\n```",
      },
      { tools: [{ name: "run_file", args: { path: "hello.py" } }] },
    ]);
    await executeCommand(COMMANDS.chatFocus);
    await waitFor(() => a.chat.ready > 0, "the webview to load");
    await a.chat.ask("draw something");
    await waitFor(
      () => a.chat.rendered?.messages === 2 && a.chat.rendered.codeBlocks === 1,
      "the reply to be drawn",
    );
    assert.match(
      a.chat.rendered!.text,
      /A drawn reply with Sources\/main\.swift:3/,
    );
    const turn = a.chat.ask("run it");
    await waitFor(() => pendingConfirm(a), "the OK card");
    await waitFor(
      () => a.chat.rendered?.confirmButtons === 3,
      "three buttons on the OK card (Run / Always allow / Skip)",
    );
    a.chat.tutor.stop();
    await turn;
  });

  it("Always allow until restart skips the card for later calls", async () => {
    script([
      { tools: [{ name: "run_file", args: { path: "hello.py" } }] },
      { content: "one" },
    ]);
    const first = a.chat.ask("run");
    a.chat.tutor.answerConfirm(
      ((await waitFor(() => pendingConfirm(a), "the OK card")) as any).id,
      "session",
    );
    await first;
    assert.match(
      (a.chat.entries().find((e) => e.role === "confirm") as any).status,
      /session/,
    );
    a.chat.newChat();
    script([
      { tools: [{ name: "run_file", args: { path: "hello.py" } }] },
      { content: "two" },
    ]);
    await a.chat.ask("run again"); // would hang on a card if it were not allowed
    assert.ok(!a.chat.entries().some((e) => e.role === "confirm"));
    assert.match((toolRows(a) as any[]).at(-1).label, /Ran hello\.py → exit 0/);
    assert.strictEqual(
      readFileSync(p("hello.py"), "utf8"),
      'print("hello from python")\n',
    );
  });

  it('run_command asks every time (no "always allow"), runs in the folder and returns the output', async () => {
    script([
      {
        tools: [
          {
            name: "run_command",
            args: {
              command: "echo hi from $PWD",
              reason: "To check the shell",
            },
          },
        ],
      },
      { content: "It said hi." },
    ]);
    const turn = a.chat.ask("say hi");
    const card = (await waitFor(() => pendingConfirm(a), "the OK card")) as any;
    assert.strictEqual(card.tool, "run_command");
    assert.match(card.title, /^Run a command in .+\?$/);
    assert.strictEqual(card.command, "echo hi from $PWD");
    assert.strictEqual(card.reason, "To check the shell");
    assert.strictEqual(card.cwd, a.host.folders()[0].path);
    a.chat.tutor.answerConfirm(card.id, "session"); // even this must not stop the next card
    await turn;
    assert.match(
      lastMessages(1).at(-1)!.content,
      new RegExp(
        `Exit code: 0\\n[\\s\\S]*hi from ${a.host.folders()[0].path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
      ),
    );
    script([
      { tools: [{ name: "run_command", args: { command: "echo again" } }] },
      { content: "skipped" },
    ]);
    const second = a.chat.ask("again");
    const next = (await waitFor(
      () => pendingConfirm(a),
      "a second OK card",
    )) as any;
    a.chat.tutor.answerConfirm(next.id, "denied");
    await second;
    assert.strictEqual(
      (toolRows(a) as any[]).at(-1).label,
      "You skipped the command",
    );
  });

  const pendingQuestion = () =>
    a.chat
      .entries()
      .find((e) => e.role === "question" && e.status === "pending") as any;

  it("ask_user shows a question card, waits for the answer and tells the tutor", async () => {
    script([
      {
        tools: [
          {
            name: "ask_user",
            args: { question: "Which style?", options: ["Short", "Long"] },
          },
        ],
      },
      { content: "Going with short." },
    ]);
    const turn = a.chat.ask("explain optionals");
    const card = await waitFor(pendingQuestion, "the question card");
    assert.strictEqual(card.question, "Which style?");
    assert.deepStrictEqual(card.options, ["Short", "Long"]);
    assert.strictEqual(
      fake.requests.length,
      1,
      "the turn waits for the answer",
    );
    a.chat.tutor.answerQuestion(card.id, "Short");
    await turn;
    const answered = a.chat.entries().find((e) => e.id === card.id) as any;
    assert.strictEqual(answered.status, "answered");
    assert.strictEqual(answered.answer, "Short");
    assert.match(lastMessages(1).at(-1)!.content, /The user answered: Short/);
  });

  it("ask_user is never auto-approved, even with every action allowed, and Stop ends the wait", async () => {
    const back = await useProvider(
      a,
      { id: "fake", name: "Fake LLM", baseUrl: fake.url },
      "fake-model",
      { "chat.allowAllActions": true },
    );
    try {
      script([
        { tools: [{ name: "ask_user", args: { question: "Sure?" } }] },
        { content: "never sent" },
      ]);
      const turn = a.chat.ask("do it");
      const card = await waitFor(pendingQuestion, "the question card");
      a.chat.tutor.stop();
      await turn;
      const closed = a.chat.entries().find((e) => e.id === card.id) as any;
      assert.strictEqual(closed.status, "answered");
      assert.strictEqual(a.chat.busy(), false);
      assert.strictEqual(
        fake.requests.length,
        1,
        "the model was not asked again",
      );
    } finally {
      await back();
      await useProvider(
        a,
        { id: "fake", name: "Fake LLM", baseUrl: fake.url },
        "fake-model",
      );
    }
  });

  it("delegate runs a read-only researcher and only its summary reaches the chat history", async () => {
    const before = text("Sources/main.swift");
    script([
      {
        tools: [{ name: "delegate", args: { task: "Where is add defined?" } }],
      }, // the tutor
      { tools: [{ name: "read_file", args: { path: "Sources/main.swift" } }] }, // researcher
      {
        tools: [
          { name: "delegate", args: { task: "nested" } },
          {
            name: "edit_file",
            args: {
              path: "Sources/main.swift",
              start_line: 3,
              end_line: 3,
              old_text: "    return a - b",
              new_text: "BAD",
            },
          },
        ],
      }, // researcher tries to go deeper and to edit
      { content: "add is on line 2 of Sources/main.swift" }, // researcher's summary
      { content: "It is on line 2." }, // the tutor
    ]);
    await a.chat.ask("where is add?");
    assert.strictEqual(fake.requests.length, 5);
    assert.deepStrictEqual(sentTools(1).sort(), [
      "list_files",
      "read_file",
      "search_code",
    ]);
    assert.match(lastMessages(1)[0].content, /read-only research helper/);
    assert.match(lastMessages(2).at(-1)!.content, /func add/);
    const refused = lastMessages(3)
      .filter((m) => m.role === "tool")
      .slice(-2)
      .map((m) => m.content);
    assert.ok(
      refused.every((c) => /not available to a researcher/.test(c)),
      "no nested delegate and no edits for the researcher",
    );
    assert.ok(!a.chat.entries().some((e) => e.role === "confirm"));
    assert.strictEqual(
      text("Sources/main.swift"),
      before,
      "nothing was edited",
    );
    const toolMessages = lastMessages(4).filter((m) => m.role === "tool");
    assert.strictEqual(toolMessages.length, 1);
    assert.strictEqual(
      toolMessages[0].content,
      "add is on line 2 of Sources/main.swift",
      "the tutor sees the summary, not the files the researcher read",
    );
    assert.match(
      (toolRows(a) as any[]).at(-1).label,
      /^Researched: Where is add defined\? \(3 reads\)$/,
    );
    assert.match(lastAssistant(a)!.content, /line 2/);
  });
});
