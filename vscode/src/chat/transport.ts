// The model-request side of the chat: the ChatTransport the shared tutor loop talks through (it starts,
// aborts and answers requests via the shared streaming code and watches each stream on its way
// through), the status-line wording for each tool, and the token usage behind the usage ring.
import type { ChatTransport } from "../../../src/core/agent";
import { clip, log } from "../../../src/core/log";
import type { ChatStreamEvent } from "../../../src/shared/types";
import { abortChat, streamChatTo } from "../../../src/main/chat-stream";
import { toolResult } from "../../../src/main/mcp-bridge";
import type { UsageInfo } from "../protocol";
import type { SettingsStore } from "../settings";

// What the transport reports to the chat as a request streams.
export interface StreamHooks {
  setActivity(activity: string): void;
  setUsage(e: Extract<ChatStreamEvent, { type: "usage" }>, model: string): void;
}

export function chatTransport(
  settings: SettingsStore,
  hooks: StreamHooks,
): ChatTransport {
  return {
    start: (id, req, onEvent) => {
      log.debug(
        "chat",
        `request ${id}: ${req.providerId} · ${req.model} · ${req.messages.length} messages, ${req.tools?.length ?? 0} tools`,
      );
      // Watch the stream on its way through: usage feeds the ring, the rest goes to the log.
      hooks.setActivity("Thinking");
      const watch = (e: ChatStreamEvent) => {
        if (e.type === "usage") hooks.setUsage(e, req.model);
        else if (e.type === "delta") hooks.setActivity("Writing");
        else if (e.type === "tool_request") {
          hooks.setActivity(activityFor(e.call.function.name));
          log.debug(
            "tool",
            () =>
              `${e.call.function.name} ${clip(e.call.function.arguments, 200)}`,
          );
        } else if (e.type === "tool_calls") {
          hooks.setActivity(activityFor(e.toolCalls[0].function.name));
          log.debug(
            "tool",
            `model asked for ${e.toolCalls.map((c) => c.function.name).join(", ")}`,
          );
        } else if (e.type === "error")
          log.warn("chat", `request ${id} failed: ${clip(e.message, 400)}`);
        else if (e.type === "done")
          log.debug("chat", `request ${id} done (${e.finishReason})`);
        onEvent(e);
      };
      streamChatTo(
        settings.provider(req.providerId),
        id,
        req,
        watch,
        true,
      ).catch((e) =>
        watch({ type: "error", message: String(e?.message || e) }),
      );
    },
    abort: (id) => {
      log.debug("chat", `abort ${id}`);
      abortChat(id);
    },
    toolResult: (requestId, callId, text, ok) => {
      log.debug(
        "tool",
        `result ${ok ? "ok" : "failed"}, ${text.length} chars`,
      );
      toolResult(requestId, callId, text, ok);
    },
  };
}

// ---------- status line ----------

// What the chat's status line says while a tool runs.
const ACTIVITY: Record<string, string> = {
  read_file: "Reading the code",
  search_code: "Searching the code",
  list_files: "Looking through the files",
  open_file: "Opening a file",
  annotate_code: "Pinning notes on your code",
  create_plan: "Writing a plan",
  complete_step: "Checking off a step",
  clear_notes: "Tidying up notes",
  create_file: "Creating a file",
  edit_file: "Editing your code",
  run_file: "Running your code",
  run_command: "Running a command",
  record_concept: "Noting what you learned",
  ask_user: "Waiting for your answer",
  delegate: "Researching the project",
  remember: "Saving a memory",
  recall: "Checking its memory",
};
export function activityFor(tool: string): string {
  const server = /^(?:mcp__)?(.+?)__/.exec(tool)?.[1]; // a connected MCP server's tool: <server>__<tool>
  return (
    ACTIVITY[tool] ?? `Using ${server ?? tool.replace(/_/g, " ")}`
  );
}

// ---------- usage ----------

// A model call finished and told us how many tokens it used: fold it into the chat's usage.
export function nextUsage(
  previous: UsageInfo | undefined,
  e: Extract<ChatStreamEvent, { type: "usage" }>,
  model: string,
): UsageInfo {
  const before = previous?.total;
  const spent = e.spent ?? { input: e.input, output: e.output };
  return {
    used: e.input + e.output,
    input: e.input,
    output: e.output,
    cached: e.cached,
    window: e.window,
    model,
    total: {
      input: (before?.input ?? 0) + spent.input,
      output: (before?.output ?? 0) + spent.output,
      cost:
        before?.cost !== undefined || spent.cost !== undefined
          ? (before?.cost ?? 0) + (spent.cost ?? 0)
          : undefined,
    },
  };
}
