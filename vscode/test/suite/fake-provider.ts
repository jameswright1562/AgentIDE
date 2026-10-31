// Shared setup for the suites that talk to the scripted fake LLM: start it, make it the tutor's provider, reset between tests.
import type { TutorApi } from "../../src/extension";
import { startFakeLlm, type FakeLlm, type Step } from "../fake-llm";
import { reset, useProvider, waitFor } from "./util";

// Starts the fake server and points the tutor at it (with an API key and/or a session header if asked).
// `stop` puts the old settings back, clears the key and closes the server.
export async function startFakeProvider(
  a: TutorApi,
  options: { key?: string; sessionHeader?: string } = {},
): Promise<{ fake: FakeLlm; stop: () => Promise<void> }> {
  const { key, sessionHeader } = options;
  const fake = await startFakeLlm();
  const restore = await useProvider(
    a,
    {
      id: "fake",
      name: "Fake LLM",
      baseUrl: fake.url,
      ...(sessionHeader ? { sessionHeader } : {}),
    },
    "fake-model",
  );
  if (key) {
    await a.settings.setKey("fake", key);
    await waitFor(
      () => a.settings.provider("fake")?.apiKey === key,
      "the API key to load from secret storage",
    );
  }
  return {
    fake,
    stop: async () => {
      await restore();
      if (key) await a.settings.setKey("fake", "");
      await fake.close();
    },
  };
}

// A clean slate for the tutor and an empty script and request log for the fake LLM.
export async function resetWithFake(a: TutorApi, fake: FakeLlm): Promise<void> {
  await reset(a);
  fake.requests.length = 0;
  fake.script.length = 0;
}

// Small helpers over the fake LLM's script and request log. `getFake` is a function because the server only
// exists once the suite's `before` hook has run.
export function fakeLlmHelpers(getFake: () => FakeLlm) {
  return {
    script: (steps: Step[]) => getFake().script.push(...steps),
    sentTools: (i = 0): string[] =>
      (getFake().requests[i].body.tools ?? []).map((t: any) => t.function.name),
    lastMessages: (i = getFake().requests.length - 1) =>
      getFake().requests[i].body.messages as {
        role: string;
        content: string;
        name?: string;
      }[],
  };
}
