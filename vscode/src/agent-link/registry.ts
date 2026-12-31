// How the launcher finds the right VS Code window. Every window with the extension writes a small file
// to ~/.agentide/windows/ (its port, token and folders) and removes it when it closes. The launcher
// picks the window whose folder holds the agent's project, so one global setup serves every project.
import { randomBytes } from "crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { dirname, join } from "path";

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
const windowFile = (home: string, pid: number) => join(windowsDir(home), `${pid}.json`);

// Write through a temporary file and rename it, so a reader never sees half a file.
export function writeAtomic(file: string, data: string | Buffer, mode = 0o644): void {
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, data, { mode });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export function writeWindow(home: string, e: WindowEntry): string {
  mkdirSync(windowsDir(home), { recursive: true });
  const file = windowFile(home, e.pid);
  writeAtomic(file, JSON.stringify(e), 0o600); // it holds the token
  return file;
}

export const removeWindow = (file: string): void => rmSync(file, { force: true });

// A window that no longer answers (its port refused, or another program has it now). Only removed while
// the file still describes that window: a window that just started may have written a new one.
export function forgetWindow(home: string, w: WindowEntry): void {
  const file = windowFile(home, w.pid);
  try {
    const now = JSON.parse(readFileSync(file, "utf8")) as WindowEntry;
    if (now.port === w.port && now.token === w.token) removeWindow(file);
  } catch {
    /* already gone */
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

const isEntry = (e: any): e is WindowEntry =>
  !!e &&
  Number.isInteger(e.pid) &&
  Number.isInteger(e.port) &&
  typeof e.token === "string" &&
  Array.isArray(e.folders) &&
  e.folders.every((f: unknown) => typeof f === "string");

// The open windows. Files left by a window that crashed are cleared away.
export function liveWindows(home: string): WindowEntry[] {
  let names: string[];
  try {
    names = readdirSync(windowsDir(home)).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const out: WindowEntry[] = [];
  for (const name of names) {
    const file = join(windowsDir(home), name);
    try {
      const e = JSON.parse(readFileSync(file, "utf8"));
      if (!isEntry(e)) continue; // not ours: leave it
      if (alive(e.pid)) out.push(e);
      else removeWindow(file);
    } catch {
      /* unreadable: leave it */
    }
  }
  return out;
}

// The path as the file system spells it (macOS paths are case-insensitive: "/users/me" is "/Users/me").
export const real = (p: string): string => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
export const inside = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder.replace(/\/$/, "") + "/");

// The window with the deepest folder around `project` (an absolute path), the newest on a tie. None
// when no window has it open: a call is never sent to a window for another project.
export function pickWindow(windows: WindowEntry[], project: string): WindowEntry | undefined {
  const target = real(project);
  let best: { window: WindowEntry; depth: number } | undefined;
  for (const w of windows)
    for (const f of w.folders.map(real))
      if (
        inside(target, f) &&
        (!best ||
          f.length > best.depth ||
          (f.length === best.depth && w.startedAt > best.window.startedAt))
      )
        best = { window: w, depth: f.length };
  return best?.window;
}

// The git repository (or worktree) around a path: the nearest folder with a .git entry. Never the home
// folder or /, and nothing for a path that doesn't exist, so an agent can't get either opened in VS Code.
export function repoRoot(path: string): string | undefined {
  let dir = real(path);
  try {
    if (!statSync(dir).isDirectory()) dir = dirname(dir);
  } catch {
    return undefined;
  }
  const home = real(homedir());
  for (;;) {
    if (dir === home || dir === "/") return undefined;
    if (existsSync(join(dir, ".git"))) return dir;
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}
