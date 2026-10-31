// The OK card for an action that waits for the user: a shell command, running a file, an edit (shown
// as before/after) or a connected MCP server's tool.
import { commandDir, editRange } from "../tools";
import { folderOf, resolvePath } from "../paths";
import type { ChatEntry } from "../types";
import type { TurnContext } from "./context";

// null: the user pressed Stop while the card was being prepared.
export async function confirmCard(
  ctx: TurnContext,
  name: string,
  a: any,
  id: string,
): Promise<ChatEntry | null> {
  const { host, r } = ctx;
  const path = a.path
    ? resolvePath(host.folders(), String(a.path))
    : host.activePath() || "";
  let card: ChatEntry;
  const mcp = host.mcp?.describe(name);
  if (mcp) {
    card = {
      id,
      role: "confirm",
      tool: "mcp",
      title: `Use ${mcp.server}: ${mcp.title}?`,
      command: JSON.stringify(a, null, 2),
      reason: mcp.description.slice(0, 240),
      status: "pending",
    };
  } else if (name === "run_command") {
    const dir = commandDir(host.folders(), a.cwd);
    const f = dir ? folderOf(host.folders(), dir) : null;
    const where = !dir
      ? String(a.cwd)
      : f && f.path === dir
        ? f.name
        : r(dir);
    card = {
      id,
      role: "confirm",
      tool: "run_command",
      title: `Run a command in ${where}?`,
      command: String(a.command ?? ""),
      cwd: dir ?? undefined,
      reason: a.reason ? String(a.reason) : undefined,
      status: "pending",
    };
  } else if (name === "run_file") {
    let title = `Run ${r(path) || "the current file"}?`;
    let command = `run ${r(path)}`;
    try {
      // shown relative to the project so it reads like what you'd type
      const d = await host.describeRun(path);
      command = d.command.split(path).join(r(path));
      if (d.title) title = d.title;
    } catch {
      /* show the generic label */
    }
    if (ctx.stopped()) return null;
    card = {
      id,
      role: "confirm",
      tool: "run_file",
      title,
      command,
      status: "pending",
    };
  } else {
    // the same reading of the lines as the edit itself, so an insert never shows as a replacement
    const { start, end, insert } = editRange(a);
    let before = "";
    try {
      if (!insert)
        before = (await host.readText(path))
          .split("\n")
          .slice(start - 1, end)
          .join("\n");
    } catch {
      /* new content only */
    }
    if (ctx.stopped()) return null;
    const range = insert ? `before line ${start}` : `lines ${start}–${end}`;
    card = {
      id,
      role: "confirm",
      tool: "edit_file",
      title: `Edit ${r(path)} (${range})?`,
      before,
      after: String(a.new_text ?? ""),
      lang: host.languageOf(path),
      path,
      startLine: start,
      endLine: end,
      status: "pending",
    };
  }
  return card;
}
