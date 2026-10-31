// The tutor's questions and helpers in the chat: ask_user cards and delegate (a read-only researcher).
import * as assert from "assert";
import type { TutorApi } from "../../src/extension";
import type { FakeLlm } from "../fake-llm";
import {
  fakeLlmHelpers,
  resetWithFake,
  startFakeProvider,
} from "./fake-provider";
import {
  api,
  lastAssistant,
  reset,
  text,
  toolRows,
  useProvider,
  waitFor,
} from "./util";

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
