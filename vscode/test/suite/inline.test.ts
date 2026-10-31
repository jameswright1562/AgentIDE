// Inline (ghost text) suggestions from a chat model: cleaning up its answer, and staying quiet mid-word or when off.
import * as assert from "assert";
import * as vscode from "vscode";

import type { TutorApi } from "../../src/extension";
import type { FakeLlm } from "../fake-llm";
import { resetWithFake, startFakeProvider } from "./fake-provider";
import { api, p, reset, writeText } from "./util";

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
  let stop: () => Promise<void>;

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
});
