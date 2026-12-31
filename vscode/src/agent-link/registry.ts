// How the launcher finds the right VS Code window. Every window with the extension writes a small file
// to ~/.agentide/windows/ (its port, token and folders) and removes it when it closes. The launcher
// picks the window whose folder holds the agent's project, so one global setup serves every project.
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { join } from "path";

export interface WindowEntry {
  pid: number;
  port: number;
  token: string;
  folders: string[]; // absolute paths of the window's workspace folders
  startedAt: number;
}

// AGENTIDE_HOME moves everything (the tests use it so they never touch the real one).
export const agentideHome = (): string =>
  process.env.AGENTIDE_HOME || join(homedir(), ".agentide");
const windowsDir = (home: string) => join(home, "windows");

export function writeWindow(home: string, e: WindowEntry): string {
  mkdirSync(windowsDir(home), { recursive: true });
  const file = join(windowsDir(home), `${e.pid}.json`);
  writeFileSync(file, JSON.stringify(e), { mode: 0o600 }); // it holds the token
  return file;
}

export const removeWindow = (file: string): void => rmSync(file, { force: true });

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

// The open windows. Files left by a window that crashed are cleared away.
export function liveWindows(home: string): WindowEntry[] {
  let names: string[];
  try {
    names = readdirSync(windowsDir(home));
  } catch {
    return [];
  }
  const out: WindowEntry[] = [];
  for (const name of names) {
    const file = join(windowsDir(home), name);
    try {
      const e = JSON.parse(readFileSync(file, "utf8")) as WindowEntry;
      if (alive(e.pid)) out.push(e);
      else removeWindow(file);
    } catch {
      /* half-written or not ours: leave it */
    }
  }
  return out;
}

const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const inside = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder.replace(/\/$/, "") + "/");

export type Route =
  | { kind: "window"; window: WindowEntry; guessed: boolean }
  | { kind: "none" }
  | { kind: "ambiguous"; windows: WindowEntry[] };

// `hints` are paths the agent is working in, best first (the `workspace` it passed, then its own
// directory). The window with the deepest folder around a hint wins. When no window has the project
// open but exactly one window is open, use it (a git worktree or another checkout is the usual reason).
export function pickWindow(windows: WindowEntry[], hints: string[]): Route {
  if (!windows.length) return { kind: "none" };
  for (const hint of hints.map(real)) {
    let best: { window: WindowEntry; depth: number } | null = null;
    for (const w of windows)
      for (const f of w.folders.map(real))
        if (
          inside(hint, f) &&
          (!best ||
            f.length > best.depth ||
            (f.length === best.depth && w.startedAt > best.window.startedAt))
        )
          best = { window: w, depth: f.length };
    if (best) return { kind: "window", window: best.window, guessed: false };
  }
  return windows.length === 1
    ? { kind: "window", window: windows[0], guessed: true }
    : { kind: "ambiguous", windows };
}
