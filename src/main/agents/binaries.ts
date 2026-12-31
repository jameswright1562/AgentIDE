// Finding the `claude` and `codex` binaries: the ones that ship with the agent SDKs, else the ones the user
// installed (the published extension leaves the SDKs' binaries out). And borrowing the login shell's PATH.
import { execFileSync } from "child_process";
import { accessSync, constants, existsSync, statSync } from "fs";
import { delimiter, join } from "path";
import { resolvePkg, unpacked } from "../bundled";
import type { SubKind } from "./types";

// Apps opened from Finder get a bare PATH, so borrow the login shell's. Called once at startup.
export function fixPath(): void {
  try {
    const shell = process.env.SHELL || "/bin/zsh";
    const out = execFileSync(
      shell,
      ["-ilc", 'printf "__PATH__%s__PATH__" "$PATH"'],
      { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const m = out.match(/__PATH__(.*)__PATH__/);
    if (m?.[1]) process.env.PATH = m[1];
  } catch {
    /* keep what we have */
  }
}

export function claudeBin(): string | undefined {
  const dir = resolvePkg(
    `@anthropic-ai/claude-agent-sdk-darwin-${process.arch}`,
  );
  const p = dir && join(unpacked(dir), "claude");
  return p && existsSync(p) ? p : undefined;
}

export function codexBin(): string | undefined {
  const triple =
    process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  const dir = resolvePkg(
    `@openai/codex-darwin-${process.arch}`,
    resolvePkg("@openai/codex") || undefined,
  );
  const p = dir && join(unpacked(dir), "vendor", triple, "bin", "codex");
  return p && existsSync(p) ? p : undefined;
}

// A program the user installed, found on PATH (on Windows, name.exe). Undefined when it isn't there, or
// isn't a file this process may run.
export function onPath(name: string): string | undefined {
  const file = process.platform === "win32" ? `${name}.exe` : name;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, file);
    try {
      if (!statSync(p).isFile()) continue;
      accessSync(p, constants.X_OK);
      return p;
    } catch {
      /* not here */
    }
  }
  return undefined;
}

// What the agent runs start: the bundled binary, else the installed one. Undefined when there's neither,
// and the SDK then reports that it can't find one.
export const claudeExecutable = () => claudeBin() ?? onPath("claude");
export const codexExecutable = () => codexBin() ?? onPath("codex");

export const bin = (kind: SubKind) =>
  kind === "claude-subscription"
    ? claudeExecutable() || "claude"
    : codexExecutable() || "codex";
