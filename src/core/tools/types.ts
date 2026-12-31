// What every tool handler gets, and returns.
import type { Host } from "../host";
import type { ToolOutcome, WorkspaceFolder } from "../types";

// What the caller of runTool can choose beyond the model's arguments.
export interface RunOptions {
  activatePlan?: boolean; // create_plan: false saves the plan without switching to it (default true)
}

export interface ToolContext extends RunOptions {
  host: Host;
  a: any; // the arguments the model passed, parsed from JSON
  path: string; // `a.path` resolved against the workspace, or the active file when there is none
  folders: WorkspaceFolder[];
  r: (p: string) => string; // a path as the user and the model see it (see rel())
}

export type ToolHandler = (c: ToolContext) => Promise<ToolOutcome>;
