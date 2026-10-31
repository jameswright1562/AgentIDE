// The text sent to the SDKs: earlier turns as a transcript, and the note about where the tools come from.
import type { ChatMessage } from "../../shared/types";

// Old tool results (a whole file the tutor read, say) are the bulk of a long chat and get re-sent
// every turn. Keep the start of each; the tutor can read the file again if it needs the rest.
const OLD_RESULT_MAX = 1500;
const shorten = (s: string): string =>
  s.length <= OLD_RESULT_MAX
    ? s
    : `${s.slice(0, OLD_RESULT_MAX)}\n[… ${s.length - OLD_RESULT_MAX} more characters left out of the earlier result; call the tool again if you need them]`;

// The SDKs take one prompt per turn, so earlier turns go in as a transcript.
export function prompt(messages: ChatMessage[]): string {
  const turns = messages.filter((m) => m.role !== "system");
  const last = turns[turns.length - 1];
  if (turns.length === 1) return last.content || "";
  const out: string[] = ["<earlier_conversation>"];
  for (const m of turns.slice(0, -1)) {
    if (m.role === "user") out.push(`<user>\n${m.content ?? ""}\n</user>`);
    else if (m.role === "assistant") {
      const calls = (m.tool_calls || []).map(
        (c) =>
          `(called the AgentIDE tool ${c.function.name} with ${c.function.arguments})`,
      );
      out.push(
        `<assistant>\n${[m.content || "", ...calls].filter(Boolean).join("\n")}\n</assistant>`,
      );
    } else if (m.role === "tool")
      out.push(
        `<tool_result name="${m.name || "tool"}">\n${shorten(m.content ?? "")}\n</tool_result>`,
      );
  }
  out.push("</earlier_conversation>", "", last.content || "");
  return out.join("\n\n");
}

export const TOOL_NOTE = `

# Tools
Your tools come from the AgentIDE MCP server (in Claude Code they are named mcp__agentide__<tool>). Use only those: you have no shell, file or web tools here, and AgentIDE shows the user everything they do.`;
