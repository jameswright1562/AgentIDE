// Saved chats: per workspace, persisted, and what a new or deleted chat does to a stream or approval still in flight.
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
  pendingConfirm,
  reset,
  text,
  waitFor,
} from "./util";

describe("the chat", () => {
  let a: TutorApi;
  let fake: FakeLlm;
  let stop: () => Promise<void>;
  const { script, lastMessages } = fakeLlmHelpers(() => fake);

  before(async () => {
    a = await api();
    ({ fake, stop } = await startFakeProvider(a, { key: "sk-test-123" }));
  });
  beforeEach(() => resetWithFake(a, fake));
  after(async () => {
    await stop();
    await reset(a);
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
});
