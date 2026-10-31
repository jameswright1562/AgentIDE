// What every tool handler gets, and returns.
import type { Host } from "../host";
import type { ToolOutcome, WorkspaceFolder } from "../types";

export interface ToolContext {
  host: Host;
  a: any; // the arguments the model passed, parsed from JSON
  path: string; // `a.path` resolved against the workspace, or the active file when there is none
  folders: WorkspaceFolder[];
  r: (p: string) => string; // a path as the user and the model see it (see rel())
}

export type ToolHandler = (c: ToolContext) => Promise<ToolOutcome>;
