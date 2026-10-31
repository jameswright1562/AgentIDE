// OpenAI-compatible APIs: stream a reply, run any tool calls, feed the results back, and repeat until
// the model answers without tools (or hits a limit, which the chat then says).
import type { ChatMessage, Settings } from "../../shared/types";
import { systemPrompt } from "../context";
import { extractNoteTags } from "../tools";
import { uid, type ChatEntry } from "../types";
import type { TurnContext } from "./context";
import { finishWithoutTools } from "./without-tools";

const MAX_STEPS = 14;

export async function apiTurn(
  ctx: TurnContext,
  history: ChatMessage[],
  s: Settings,
): Promise<void> {
  const { host, push, patch, drop, stream, runCall } = ctx;
  const useTools = s.chat.useTools;
  let step = 0;
  for (; step < MAX_STEPS && !ctx.stopped(); step++) {
    const sys: ChatMessage = {
      role: "system",
      content: await systemPrompt(host, useTools),
    };
    const entryId = uid();
    let content = "";
    push({ id: entryId, role: "assistant", content: "", streaming: true });
    const { toolCalls, error, finish } = await stream(
      [sys, ...history],
      useTools,
      (t) => {
        content += t;
        patch(
          entryId,
          (e) =>
            ({
              ...e,
              content: useTools
                ? content
                : extractNoteTags(content).clean.replace(
                    /<note[\s\S]*$/,
                    "…",
                  ),
            }) as ChatEntry,
        );
      },
    );
    if (ctx.stopped()) break;

    if (error) {
      patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
      if (!content) drop(entryId);
      // Some local models choke on tools: retry once without them.
      if (
        useTools &&
        step === 0 &&
        /tool|function/i.test(error) &&
        !content
      ) {
        push({
          id: uid(),
          role: "error",
          content: `This model rejected tool calls, so I'll answer without editor actions. (Turn off "Use tools" in Settings to skip this.)\n\n${error}`,
        });
        const res = await stream(
          [
            { role: "system", content: await systemPrompt(host, false) },
            ...history,
          ],
          false,
          (t) => {
            content += t;
          },
        );
        if (ctx.stopped()) break;
        if (!res.error) await finishWithoutTools(ctx, content, history);
        else push({ id: uid(), role: "error", content: res.error });
        break;
      }
      push({ id: uid(), role: "error", content: error });
      break;
    }

    // Hit the token limit: say so rather than stopping silently.
    if (finish && /length|max_tokens/i.test(finish)) {
      patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
      if (!content.trim()) drop(entryId);
      else if (!useTools)
        await finishWithoutTools(ctx, content, history, entryId);
      else history.push({ role: "assistant", content });
      push({
        id: uid(),
        role: "notice",
        action: "continue",
        content: toolCalls.length
          ? `The reply hit the ${s.chat.maxTokens}-token limit while preparing an editor action, so the action was skipped.`
          : content.trim()
            ? `The reply was cut off at the ${s.chat.maxTokens}-token limit.`
            : `The model used the whole ${s.chat.maxTokens}-token limit before writing anything (models that "think" first do this). Raise the limit and try again.`,
      });
      break;
    }

    if (!useTools) {
      await finishWithoutTools(ctx, content, history, entryId);
      break;
    }

    patch(entryId, (e) => ({ ...e, streaming: false }) as ChatEntry);
    if (!content.trim()) drop(entryId);
    history.push({
      role: "assistant",
      content: content || null,
      ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    });
    if (!toolCalls.length) break;

    for (const call of toolCalls) {
      const out = await runCall(call);
      history.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.function.name,
        content: out.result,
      });
    }
  }
  // Out of tool rounds with work still going: say so, rather than going quiet mid-task.
  if (step === MAX_STEPS && !ctx.stopped())
    push({
      id: uid(),
      role: "notice",
      action: "continue",
      limit: "steps",
      content: `I stopped after ${MAX_STEPS} rounds of editor actions without finishing. Choose Continue to let me carry on from here.`,
    });
}
