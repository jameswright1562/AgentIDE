// Connects other agents to the extension, once per machine: a launcher script in ~/.agentide/mcp,
// the "agentide" MCP server registered in Claude Code and OpenCode, and the agentide-plans skill that
// tells agents how to use it. Every step can be run again: it changes only what is out of date.
import { execFile } from "child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { basename, delimiter, dirname, join, resolve } from "path";
import JSON5 from "json5";

import SKILL from "../../skill/agentide-plans/SKILL.md";
import { agentideHome, writeAtomic } from "./registry";

export interface Step {
  name: string;
  ok: boolean;
  detail: string;
}

export type Run = (
  command: string,
  args: string[],
) => Promise<{ code: number; out: string }>;

export interface ConnectOptions {
  shim: string; // the bundled launcher script to install (dist/agentide-mcp.js)
  node?: string; // a Node.js to run it with, tried first
  electron?: string; // last resort: VS Code's own runtime, run as Node
  home?: string; // the user's home folder (the tests use another)
  run?: Run;
}

const SKILL_NAME = "agentide-plans";

const run: Run = (command, args) =>
  new Promise((done) =>
    execFile(command, args, { timeout: 30_000 }, (err, stdout, stderr) =>
      done({
        code: err ? ((err as { code?: number }).code ?? 1) : 0,
        out: `${stdout}${stderr}`.trim(),
      }),
    ),
  );

const readJson = (file: string): any => {
  try {
    return JSON5.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

// A program on PATH, or where its installer puts it (GUI apps and hooks often have a short PATH).
function findBin(name: string, home: string): string | undefined {
  const dirs = [
    ...(process.env.PATH ?? "").split(delimiter),
    join(home, ".local/bin"),
    join(home, `.${name}/bin`),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  return dirs.map((d) => join(d, name)).find((p) => existsSync(p));
}

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

// The script the agents run. Agents started from an app have a short PATH, so it looks for Node.js in
// the usual places, then falls back to VS Code's own runtime.
export function launcherScript(o: { node?: string; electron?: string }): string {
  const js = '"$dir/agentide-mcp.js"';
  return `#!/bin/sh
# Starts the AgentIDE MCP link for Claude Code, OpenCode and other agents.
# Written by AgentIDE Tutor (AgentIDE: Connect Claude Code and OpenCode…); safe to overwrite.
dir=$(cd "$(dirname "$0")" && pwd)
for node in ${o.node ? sh(o.node) : '""'} "$(command -v node)" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [ -n "$node" ] && [ -x "$node" ]; then exec "$node" ${js} "$@"; fi
done
for node in "$HOME"/.nvm/versions/node/*/bin/node; do
  if [ -x "$node" ]; then exec "$node" ${js} "$@"; fi
done
${o.electron ? `if [ -x ${sh(o.electron)} ]; then ELECTRON_RUN_AS_NODE=1 exec ${sh(o.electron)} ${js} "$@"; fi\n` : ""}echo "AgentIDE: no Node.js found to start the MCP link" >&2
exit 1
`;
}

const sameFile = (a: string, b: string) => {
  try {
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
};

const installedShim = () => join(agentideHome(), "mcp", "agentide-mcp.js");

// Keep the installed copy of the launcher script as new as the extension. Only when it has been set up.
// Copied through a temporary file: an agent may be starting it at that moment.
export function refreshShim(shim: string): void {
  const dest = installedShim();
  if (existsSync(dest) && resolve(shim) !== resolve(dest) && !sameFile(shim, dest))
    writeAtomic(dest, readFileSync(shim));
}

function installLauncher(o: ConnectOptions): { step: Step; launcher: string } {
  const dir = join(agentideHome(), "mcp");
  const launcher = join(dir, "agentide-mcp");
  mkdirSync(dir, { recursive: true });
  if (resolve(o.shim) !== resolve(installedShim())) writeAtomic(installedShim(), readFileSync(o.shim));
  writeAtomic(launcher, launcherScript(o), 0o755);
  chmodSync(launcher, 0o755); // the umask may have taken bits off
  return { step: { name: "Launcher", ok: true, detail: launcher }, launcher };
}

async function registerClaude(launcher: string, o: ConnectOptions, home: string): Promise<Step> {
  const name = "Claude Code";
  const bin = findBin("claude", home);
  if (!bin) return { name, ok: false, detail: "the claude command wasn't found" };
  const config = join(process.env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  const have = readJson(config)?.mcpServers?.agentide;
  if (have?.command === launcher && !have.args?.length)
    return { name, ok: true, detail: "already connected" };
  const exec = o.run ?? run;
  if (have) await exec(bin, ["mcp", "remove", "agentide", "--scope", "user"]);
  const r = await exec(bin, [
    "mcp",
    "add-json",
    "--scope",
    "user",
    "agentide",
    JSON.stringify({ type: "stdio", command: launcher, args: [] }),
  ]);
  return { name, ok: r.code === 0, detail: r.code === 0 ? "connected" : r.out };
}

async function registerOpenCode(launcher: string, o: ConnectOptions, home: string): Promise<Step> {
  const name = "OpenCode";
  const bin = findBin("opencode", home);
  if (!bin) return { name, ok: false, detail: "the opencode command wasn't found" };
  const dir = join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "opencode");
  for (const file of ["opencode.json", "opencode.jsonc"]) {
    const cfg = readJson(join(dir, file));
    const have = cfg?.mcp?.servers?.agentide ?? cfg?.mcp?.agentide;
    if (!have) continue;
    // `opencode mcp add` would rewrite the entry and drop the switch: the user's choice wins
    if (have.disabled === true || have.enabled === false)
      return { name, ok: false, detail: `turned off in ${file}; left alone (turn it on there to use it)` };
    if (have.type === "local" && have.command?.length === 1 && have.command[0] === launcher)
      return { name, ok: true, detail: "already connected" };
  }
  const r = await (o.run ?? run)(bin, ["mcp", "add", "--global", "agentide", "--", launcher]);
  return { name, ok: r.code === 0, detail: r.code === 0 ? "connected" : r.out };
}

// The skill lives in ~/.agents/skills, linked from ~/.claude/skills: Claude Code reads the second and
// OpenCode reads both.
function installSkill(home: string): Step {
  const name = "Skill";
  const dir = join(home, ".agents/skills", SKILL_NAME);
  const file = join(dir, "SKILL.md");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file) || readFileSync(file, "utf8") !== SKILL) writeFileSync(file, SKILL);
  const link = join(home, ".claude/skills", SKILL_NAME);
  mkdirSync(dirname(link), { recursive: true });
  let state: "none" | "ours" | "other" = "none";
  try {
    lstatSync(link);
    try {
      state = realpathSync(link) === realpathSync(dir) ? "ours" : "other";
    } catch {
      rmSync(link, { force: true }); // a link to nowhere
    }
  } catch {
    /* nothing there */
  }
  if (state === "other")
    return { name, ok: false, detail: `${link} is something else; left alone` };
  if (state === "none") symlinkSync(join("..", "..", ".agents/skills", SKILL_NAME), link);
  return { name, ok: true, detail: `${SKILL_NAME} in ${dirname(dir)}` };
}

export async function connectAgents(o: ConnectOptions): Promise<Step[]> {
  const home = o.home ?? homedir();
  const guard = async (name: string, f: () => Promise<Step> | Step): Promise<Step> => {
    try {
      return await f();
    } catch (e) {
      return { name, ok: false, detail: String((e as Error).message ?? e) };
    }
  };
  const first = await guard("Launcher", () => installLauncher(o).step);
  if (!first.ok) return [first];
  const launcher = first.detail;
  return [
    first,
    await guard("Claude Code", () => registerClaude(launcher, o, home)),
    await guard("OpenCode", () => registerOpenCode(launcher, o, home)),
    await guard("Skill", () => installSkill(home)),
  ];
}

// Which runtimes the launcher may use, from whatever is running this: a plain Node.js is tried first;
// VS Code's own runtime (also what runs the extension) is the fallback.
export function runtimeFor(execPath: string): Pick<ConnectOptions, "node" | "electron"> {
  const isNode = /^node(\.exe)?$/i.test(basename(execPath));
  const code = [
    "/Applications/Visual Studio Code.app/Contents/MacOS/Electron",
    "/Applications/Visual Studio Code.app/Contents/MacOS/Code",
  ].find((p) => existsSync(p));
  return { node: isNode ? execPath : undefined, electron: code ?? (isNode ? undefined : execPath) };
}
