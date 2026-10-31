// Models without tool calling: the reply carries <note> tags, which become notes on the code here.
import type { ChatMessage } from "../../shared/types";
import { NOTE_KINDS, addAnnotation } from "../notes";
import { resolvePath } from "../paths";
import { extractNoteTags } from "../tools";
import { uid, type ChatEntry, type NoteKind } from "../types";
import type { TurnContext } from "./context";

export async function finishWithoutTools(
  ctx: TurnContext,
  content: string,
  history: ChatMessage[],
  entryId?: string,
): Promise<void> {
  const { host, push, patch, r } = ctx;
  const { clean, notes } = extractNoteTags(content);
  if (entryId)
    patch(
      entryId,
      (e) => ({ ...e, content: clean, streaming: false }) as ChatEntry,
    );
  else push({ id: uid(), role: "assistant", content: clean });
  history.push({ role: "assistant", content });
  for (const n of notes) {
    if (ctx.stopped()) break;
    const path = resolvePath(
      host.folders(),
      n.attrs.path || host.activePath() || "",
    );
    if (!(await host.openFile(path, { focus: false }))) continue;
    const count = await host.lineCount(path);
    if (ctx.stopped()) break;
    const start = Math.max(1, Math.min(count, +n.attrs.line || 1));
    const end = Math.max(start, Math.min(count, +n.attrs.end_line || start));
    const sug = /<suggestion>\n?([\s\S]*?)\n?<\/suggestion>/.exec(n.body);
    const kind = (
      NOTE_KINDS.includes(n.attrs.kind as NoteKind) ? n.attrs.kind : "hint"
    ) as NoteKind;
    addAnnotation(host.store, {
      path,
      startLine: start,
      endLine: end,
      kind,
      title: n.attrs.title || "Note",
      message: n.body
        .replace(/<suggestion>[\s\S]*?<\/suggestion>/, "")
        .trim(),
      suggestion: sug?.[1],
    });
    await host.openFile(path, {
      line: start,
      endLine: end + 8,
      focus: false,
    });
    push({
      id: uid(),
      role: "tool",
      name: "annotate_code",
      label: `Note on ${r(path)}:${start} — ${n.attrs.title || ""}`,
      ok: true,
      path,
      line: start,
    });
  }
}
