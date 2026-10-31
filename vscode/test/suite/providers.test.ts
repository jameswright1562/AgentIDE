// Providers merged with yours (OpenCode Go, NanoGPT), the per-chat session header and the usage ring per chat.
import * as assert from "assert";

import type { TutorApi } from "../../src/extension";
import type { FakeLlm } from "../fake-llm";
import {
  fakeLlmHelpers,
  resetWithFake,
  startFakeProvider,
} from "./fake-provider";
import { api, reset } from "./util";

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
