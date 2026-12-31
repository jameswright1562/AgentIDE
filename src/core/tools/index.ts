// Tools the tutor can call. They act on the real editor through the Host: switching files,
// pinning notes to lines, creating lesson files, running code. Each area's tools live in their own
// file in this folder; runTool parses the call and hands it to the right one.
import type { Host } from "../host";
import { rel, resolvePath } from "../paths";
import type { ToolOutcome } from "../types";
import { editTools } from "./edit";
import { fileTools } from "./files";
import { learningTools } from "./learning";
import { noteTools } from "./notes";
import { planTools } from "./plan";
import { runTools } from "./run";
import type { RunOptions, ToolHandler } from "./types";

export { makeToolDefs, toolDefs } from "./defs";
export { editRange } from "./edit";
export { extractNoteTags } from "./notes";
export { commandDir } from "./run";
export type { RunOptions, ToolContext, ToolHandler } from "./types";

const TOOLS = new Map<string, ToolHandler>(
  Object.entries({
    ...fileTools,
    ...editTools,
    ...noteTools,
    ...planTools,
    ...runTools,
    ...learningTools,
  }),
);

export async function runTool(
  host: Host,
  name: string,
  rawArgs: string,
  opts: RunOptions = {},
): Promise<ToolOutcome> {
  // a connected MCP server's tool (Figma, Jira…)
  if (host.mcp?.owns(name)) {
    const d = host.mcp.describe(name);
    const out = await host.mcp.call(name, rawArgs);
    return {
      ok: out.ok,
      label: `${d?.server ?? "MCP"}: ${d?.title ?? name}${out.ok ? "" : " failed"}`,
      result: out.text,
    };
  }
  let a: any = {};
  try {
    a = rawArgs ? JSON.parse(rawArgs) : {};
  } catch {
    return {
      ok: false,
      label: `${name}: bad arguments`,
      result: "Error: arguments were not valid JSON.",
    };
  }
  const folders = host.folders();
  const r = (p: string) => rel(folders, p);
  const path = a.path
    ? resolvePath(folders, String(a.path))
    : host.activePath() || "";
  const tool = TOOLS.get(name);
  if (!tool)
    return {
      ok: false,
      label: `Unknown tool ${name}`,
      result: `Error: unknown tool ${name}`,
    };
  try {
    return await tool({ host, a, path, folders, r, ...opts });
  } catch (e) {
    // not every rejection is an Error (some editor APIs reject with a string)
    const msg = String((e as Error)?.message ?? e).replace(
      /^Error invoking remote method '[^']+': (Error: )?/,
      "",
    );
    return { ok: false, label: `${name} failed`, result: `Error: ${msg}` };
  }
}
