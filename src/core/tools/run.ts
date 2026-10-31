// Running code: run_file (the host's Run) and run_command (a shell command in a workspace folder).
import { folderOf, resolvePath } from "../paths";
import type { WorkspaceFolder } from "../types";
import type { ToolHandler } from "./types";

// run_command's folder: a workspace folder name or a path inside the workspace (default: the first folder).
export function commandDir(
  folders: WorkspaceFolder[],
  cwd: unknown,
): string | null {
  if (!cwd) return folders[0]?.path ?? null;
  const p = resolvePath(folders, String(cwd));
  return folderOf(folders, p) ? p : null;
}

export const runTools: Record<string, ToolHandler> = {
  run_command: async ({ host, a, r }) => {
    const dir = commandDir(host.folders(), a.cwd);
    if (!host.runCommand)
      return {
        ok: false,
        label: "run_command is not available here",
        result: "Error: this editor cannot run commands.",
      };
    if (!dir)
      return {
        ok: false,
        label: "run_command: folder not in the workspace",
        result:
          "Error: cwd must be a workspace folder or a path inside one.",
      };
    // the shell would otherwise run the command wherever its terminal happens to be
    if (!(await host.exists(dir)))
      return {
        ok: false,
        label: `run_command: ${r(dir)} doesn't exist`,
        result: `Error: the folder ${r(dir)} does not exist, so nothing was run. Check the path with list_files.`,
      };
    const cmd = String(a.command);
    const out = await host.runCommand(cmd, dir);
    const short = cmd.length > 60 ? cmd.slice(0, 57) + "…" : cmd;
    return {
      ok: out.code === 0,
      label: `Ran ${short} → exit ${out.code ?? "?"}`,
      result: `Exit code: ${out.code}\n${out.output.slice(-12000)}`,
    };
  },
  run_file: async ({ host, path, r }) => {
    const out = await host.run(path);
    if (out.ios && out.launched)
      return {
        ok: true,
        label: "Built and launched the app in the Simulator",
        result: `Built and launched; the app is still running in the Simulator. Console output so far:\n${out.output.slice(-6000)}`,
        path,
      };
    if (out.ios)
      return {
        ok: out.code === 0,
        label: `Build and run → exit ${out.code ?? "?"}`,
        result: `Exit code: ${out.code}\n${out.output.slice(-6000)}`,
        path,
      };
    return {
      ok: out.code === 0,
      label: `Ran ${r(path)} → exit ${out.code ?? "?"}`,
      result: `Exit code: ${out.code}\n${out.output.slice(-6000)}`,
      path,
    };
  },
};
