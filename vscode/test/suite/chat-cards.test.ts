// OK cards in the chat: Run/Skip/Apply for code and edits, Always allow, run_command, and the sidebar webview drawing them.
import * as assert from "assert";
import { readFileSync } from "fs";
import type { TutorApi } from "../../src/extension";
import { COMMANDS, executeCommand } from "../../src/commands";
import type { FakeLlm } from "../fake-llm";
import {
  fakeLlmHelpers,
  resetWithFake,
  startFakeProvider,
} from "./fake-provider";
import {
  api,
  lastAssistant,
  p,
  pendingConfirm,
  reset,
  text,
  toolRows,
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
    // what an earlier test drew can still be the last report (2 messages, 1 code block: the same counts
    // as this reply): wait for the webview to report this chat
    a.chat.rendered = undefined;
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
});
