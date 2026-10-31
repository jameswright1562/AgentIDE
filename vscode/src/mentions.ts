// @ mentions in the chat box: @file:<path>, @selection, @errors, @terminal. Each adds context to
// the question that only the model sees; the chat bubble keeps what you typed.
import * as vscode from "vscode";

import { numbered } from "../../src/core/context";
import { rel, resolvePath } from "../../src/core/paths";
import type { VsHost } from "./host";

export const MENTION =
  /(^|\s)@(file:(?:"[^"]+"|[^\s"]+)|selection|errors|problems|terminal)(?=$|[\s.,;:!?)])/g;
const FILE_LINES = 600;
const FILE_CHARS = 40_000;

export async function expandMentions(
  text: string,
  host: VsHost,
): Promise<string | undefined> {
  const parts: string[] = [];
  const seen = new Set<string>();
  const r = (p: string) => rel(host.folders(), p);
  for (const m of text.matchAll(MENTION)) {
    const token = m[2] === "problems" ? "errors" : m[2];
    if (seen.has(token)) continue;
    seen.add(token);
    if (token.startsWith("file:")) {
      const ref = token.slice(5).replace(/^"(.*)"$/, "$1");
      const path = resolvePath(host.folders(), ref);
      try {
        const lines = (await host.readText(path)).split("\n");
        let body = numbered(lines.slice(0, FILE_LINES).join("\n"));
        if (body.length > FILE_CHARS) body = body.slice(0, FILE_CHARS);
        const cut =
          lines.length > FILE_LINES || body.length >= FILE_CHARS
            ? `\n(first part only; read_file for the rest of its ${lines.length} lines)`
            : "";
        parts.push(`### @file ${r(path)}\n${body}${cut}`);
      } catch {
        parts.push(`### @file ${ref}\n(no such file)`);
      }
    } else if (token === "selection") {
      const ed = host.editor();
      parts.push(
        ed?.selection
          ? `### @selection ${r(ed.path)} lines ${ed.selection.startLine}-${ed.selection.endLine}\n${numbered(ed.selection.text, ed.selection.startLine)}`
          : "### @selection\n(nothing is selected)",
      );
    } else if (token === "errors") {
      const lines: string[] = [];
      for (const [uri, diags] of vscode.languages.getDiagnostics()) {
        if (uri.scheme !== "file") continue;
        for (const d of diags)
          if (
            d.severity === vscode.DiagnosticSeverity.Error ||
            d.severity === vscode.DiagnosticSeverity.Warning
          )
            lines.push(
              `- ${r(uri.fsPath)}:${d.range.start.line + 1}: ${d.severity === vscode.DiagnosticSeverity.Error ? "error" : "warning"}: ${d.message}`,
            );
      }
      parts.push(
        `### @errors (the Problems panel)\n${lines.slice(0, 60).join("\n") || "(no errors or warnings)"}${lines.length > 60 ? `\n(${lines.length - 60} more)` : ""}`,
      );
    } else if (token === "terminal") {
      const run = host.lastRun();
      parts.push(
        run
          ? `### @terminal: \`${run.command}\` → ${run.state === "running" ? "still running" : `exit code ${run.code}`}\n${run.output.slice(-6000) || "(no output)"}`
          : "### @terminal\n(nothing has run yet)",
      );
    }
  }
  return parts.length
    ? `<attached>\nThe user attached these with @ mentions:\n\n${parts.join("\n\n")}\n</attached>`
    : undefined;
}

// Files for the @file picker: every character of the query in order, best matches first
// (in the file name rather than the folder, then near the start, then shorter paths).
export function fileMatches(
  files: string[],
  query: string,
  limit = 12,
): string[] {
  const q = query.toLowerCase();
  const score = (f: string): number => {
    const path = f.toLowerCase();
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (!q) return 1000 - path.length;
    if (name.startsWith(q)) return 5000 - path.length;
    if (name.includes(q)) return 4000 - path.length;
    if (path.includes(q)) return 3000 - path.length;
    let i = 0;
    for (const c of path) if (c === q[i]) i++;
    return i === q.length ? 1000 - path.length : -1;
  };
  return files
    .map((f) => [f, score(f)] as const)
    .filter(([, s]) => s >= 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([f]) => f);
}
