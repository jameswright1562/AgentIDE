// Claude / ChatGPT subscriptions: the agent SDK runs the tool loop in the main process and asks us
// to run each IDE tool as it goes, so one stream covers the whole turn.
import type { ChatMessage, ToolCall } from "../../shared/types";
import { systemPrompt } from "../context";
import { uid, type ChatEntry } from "../types";
import type { TurnContext } from "./context";

export async function subscriptionTurn(
  ctx: TurnContext,
  history: ChatMessage[],
  useTools: boolean,
): Promise<void> {
  const { host, transport, push, patch, drop, stream, runCall } = ctx;
  const sys: ChatMessage = {
    role: "system",
    content: await systemPrompt(host, useTools),
  };
  let entryId = "";
  let content = "";
  const open = () => {
    entryId = uid();
    content = "";
    push({ id: entryId, role: "assistant", content: "", streaming: true });
  };
  const close = (calls?: ToolCall[]) => {
    patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
    if (!content.trim()) drop(entryId);
    if (content.trim() || calls)
      history.push({
        role: "assistant",
        content: content || null,
        ...(calls ? { tool_calls: calls } : {}),
      });
  };
  open();
  let queue = Promise.resolve();
  const { error } = await stream(
    [sys, ...history],
    useTools,
    (t) => {
      content = (content + t).replace(/^\s+/, "");
      patch(entryId, (e) => ({ ...e, content }) as ChatEntry);
    },
    (call, requestId) => {
      queue = queue.then(async () => {
        close([call]);
        // Always answer: the agent waits (up to an hour) for every call it made.
        let out: { result: string; ok: boolean };
        try {
          out = await runCall(call);
        } catch (e) {
          out = {
            ok: false,
            result: `Error: ${String((e as Error)?.message ?? e)}`,
          };
        }
        history.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.function.name,
          content: out.result,
        });
        transport.toolResult(requestId, call.id, out.result, out.ok);
        open();
      });
    },
  );
  await queue;
  if (ctx.stopped()) return;
  close();
  if (error) push({ id: uid(), role: "error", content: error });
}
