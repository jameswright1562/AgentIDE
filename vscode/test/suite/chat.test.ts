// The chat loop against a scripted OpenAI-compatible server: the system prompt, streaming, tool calls, errors, models.
import * as assert from "assert";
import { modelsFor } from "../../../src/main/chat-stream";
import type { TutorApi } from "../../src/extension";
import type { FakeLlm } from "../fake-llm";
import {
  fakeLlmHelpers,
  resetWithFake,
  startFakeProvider,
} from "./fake-provider";
import { api, lastAssistant, p, reset, toolRows, useProvider } from "./util";

describe("the chat", () => {
  let a: TutorApi;
  let fake: FakeLlm;
  let stop: () => Promise<void>;
  const { script, sentTools, lastMessages } = fakeLlmHelpers(() => fake);

  before(async () => {
    a = await api();
    ({ fake, stop } = await startFakeProvider(a, { key: "sk-test-123" }));
  });
  beforeEach(() => resetWithFake(a, fake));
  after(async () => {
    await stop();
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
});
