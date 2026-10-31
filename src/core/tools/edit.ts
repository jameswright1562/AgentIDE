// edit_file: replace or insert lines, refusing the edit if the file no longer reads as the tutor expects.
import { numbered } from "../context";
import type { ToolHandler } from "./types";

// edit_file's lines, as both the OK card and the edit read them: end_line below start_line (or
// missing) inserts before start_line, and `end` is then start - 1.
export function editRange(a: { start_line?: unknown; end_line?: unknown }): {
  start: number;
  end: number;
  insert: boolean;
} {
  const start = Math.max(1, Number(a.start_line) || 1);
  const end = Number(a.end_line);
  const insert = !(end >= start);
  return { start, end: insert ? start - 1 : end, insert };
}

export const editTools: Record<string, ToolHandler> = {
  edit_file: async ({ host, a, path, r }) => {
    if (!(await host.exists(path)))
      return {
        ok: false,
        label: `Couldn't find ${a.path}`,
        result: `Error: ${a.path} does not exist.`,
      };
    if (a.old_text === undefined)
      return {
        ok: false,
        label: "edit_file: old_text missing",
        result:
          "Error: old_text is required. read_file the range, then pass its exact text (empty string when inserting).",
      };
    const range = editRange(a);
    let s = range.start;
    let e = range.end;
    const { insert } = range;
    const lines = (await host.readText(path)).split("\n");
    // Line numbers past the end would reach the editor as out-of-range positions, which it clamps
    // onto the last line (gluing text onto it, or overwriting it).
    if (s > lines.length + (insert ? 1 : 0))
      return {
        ok: false,
        label: `Edit refused: ${r(path)} has ${lines.length} lines`,
        result: `Error: start_line ${s} is past the end of the file, which has ${lines.length} lines. Nothing was edited. To add lines at the end, insert before line ${lines.length + 1} (start_line ${lines.length + 1}, end_line ${lines.length}).`,
        path,
      };
    if (!insert) e = Math.min(e, lines.length);
    const current = insert ? "" : lines.slice(s - 1, e).join("\n");
    const norm = (t: string) =>
      t
        .split("\n")
        .map((l) => l.trimEnd())
        .join("\n")
        .trimEnd();
    if (norm(current) !== norm(String(a.old_text))) {
      const from = Math.max(1, s - 3);
      const to = Math.min(lines.length, (insert ? s : e) + 3);
      return {
        ok: false,
        label: `Edit refused: ${r(path)} changed (lines ${s}-${insert ? s : e})`,
        result: `Error: file changed. Nothing was edited. Lines ${from}-${to} now read:\n${numbered(lines.slice(from - 1, to).join("\n"), from)}\nRetry with the correct line numbers and old_text.`,
        path,
        line: s,
      };
    }
    let newText = String(a.new_text ?? "");
    // Appending after the last line: the editor has no line there to insert before.
    if (insert && s === lines.length + 1) {
      if (lines[lines.length - 1] === "") {
        // ends with a newline: insert before the empty last line
        s = lines.length;
        e = s - 1;
      } else {
        // no final newline: rewrite the last line with the new text after it
        newText = `${lines[lines.length - 1]}\n${newText.replace(/\n$/, "")}`;
        s = e = lines.length;
      }
    }
    await host.openFile(path, { focus: false });
    const after = await host.replaceLines(path, s, e, newText);
    await host.openFile(path, { line: s, focus: false });
    // only a small window around the change, to keep the model's context small
    const all = after.split("\n");
    const added = String(a.new_text ?? "").split("\n").length;
    const from = Math.max(1, s - 5);
    const to = Math.min(all.length, s + added - 1 + 5);
    return {
      ok: true,
      label: `Edited ${r(path)}:${s}`,
      result: `Done. Lines ${from}-${to} now:\n${numbered(all.slice(from - 1, to).join("\n"), from)}`,
      path,
      line: s,
    };
  },
};
