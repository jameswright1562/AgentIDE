// Finding the `claude` and `codex` binaries that ship with the agent SDKs, and borrowing the login shell's PATH.
import { execFileSync } from "child_process";
import { existsSync } from "fs";
import { join } from "path";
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

export const bin = (kind: SubKind) =>
  kind === "claude-subscription"
    ? claudeBin() || "claude"
    : codexBin() || "codex";
