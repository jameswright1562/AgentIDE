// delegate: a read-only research helper with its own short conversation. Only its summary goes back
// into this chat's history, so reading many files doesn't fill the tutor's context. One level deep:
// the helper has no delegate tool, and anything other than the read tools is refused.
import type { ChatMessage, ToolCall } from "../../shared/types";
import { fileList } from "../context";
import { runTool } from "../tools";
import { uid } from "../types";
import type { CallResult, TurnContext } from "./context";

// What the researcher may use and how long it may work.
const READ_ONLY = new Set(["read_file", "search_code", "list_files"]);
const RESEARCHER_STEPS = 8;
const RESEARCHER_PROMPT = `You are a read-only research helper for a coding tutor. Answer the task you are given by reading the project, then reply with a concise summary: what you found, with path:line references, and nothing else. You can only use read_file, search_code and list_files. You cannot edit files, run anything or ask the user questions. Read what you need, then stop and reply in under about 300 words.`;

export async function delegate(
  ctx: TurnContext,
  call: ToolCall,
): Promise<CallResult> {
  const { host, push, patch, stream, toolDefs } = ctx;
  let a: any = {};
  try {
    a = JSON.parse(call.function.arguments || "{}");
  } catch {
    return { ok: false, result: "Error: arguments were not valid JSON." };
  }
  const task = String(a.task ?? "").trim();
  if (!task) return { ok: false, result: "Error: task is required." };
  if (ctx.stopped()) return { ok: false, result: "Stopped by the user." };
  const short = task.length > 70 ? task.slice(0, 67) + "…" : task;
  const rowId = uid();
  const setRow = (label: string, ok = true) =>
    patch(rowId, (e) => (e.role === "tool" ? { ...e, label, ok } : e));
  push({
    id: rowId,
    role: "tool",
    name: "delegate",
    label: `Researching: ${short}`,
    ok: true,
  });
  const files = await fileList(host);
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `${RESEARCHER_PROMPT}\n\nFiles (${files.length}${files.length > 200 ? ", first 200" : ""}):\n${files.slice(0, 200).join("\n")}`,
    },
    { role: "user", content: task },
  ];
  const tools = toolDefs().filter((t) => READ_ONLY.has(t.function.name));
  let summary = "";
  let reads = 0;
  for (let step = 0; step < RESEARCHER_STEPS && !ctx.stopped(); step++) {
    let text = "";
    const res = await stream(
      messages,
      true,
      (t) => (text += t),
      undefined,
      tools,
    );
    if (ctx.stopped()) return { ok: false, result: "Stopped by the user." };
    if (res.error) {
      setRow(`Researcher failed: ${short}`, false);
      return {
        ok: false,
        result: `Error: the researcher failed: ${res.error}`,
      };
    }
    messages.push({
      role: "assistant",
      content: text || null,
      ...(res.toolCalls.length ? { tool_calls: res.toolCalls } : {}),
    });
    if (!res.toolCalls.length) {
      summary = text;
      break;
    }
    for (const c of res.toolCalls) {
      reads++;
      const out = READ_ONLY.has(c.function.name)
        ? await runTool(host, c.function.name, c.function.arguments)
        : {
            ok: false,
            result: `Error: ${c.function.name} is not available to a researcher. It can only use read_file, search_code and list_files.`,
          };
      messages.push({
        role: "tool",
        tool_call_id: c.id,
        name: c.function.name,
        content: out.result,
      });
    }
  }
  if (!summary.trim() && !ctx.stopped()) {
    // out of steps: ask for what it has so far
    messages.push({
      role: "user",
      content: "You are out of steps. Summarise what you found so far.",
    });
    let text = "";
    await stream(messages, false, (t) => (text += t));
    summary = text;
  }
  if (ctx.stopped()) return { ok: false, result: "Stopped by the user." };
  setRow(`Researched: ${short} (${reads} read${reads === 1 ? "" : "s"})`);
  return {
    ok: true,
    result:
      summary.trim().slice(0, 6000) ||
      "The researcher found nothing to report.",
  };
}
