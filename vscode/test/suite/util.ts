import * as vscode from "vscode";

import { APP, WEB, writeTree } from "../fixtures";
import { COMMANDS, executeCommand } from "../../src/commands";
import { readFileSync, writeFileSync } from "fs";

import type { TutorApi } from "../../src/extension";
import { join } from "path";

export const WS = process.env.AGENTIDE_TEST_WS!;
export const WEB_WS = process.env.AGENTIDE_TEST_WEB!;
export const p = (rel: string) => join(WS, rel);
export const text = (rel: string) => readFileSync(p(rel), "utf8");

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor<T>(
  fn: () =>
    | T
    | undefined
    | false
    | null
    | Promise<T | undefined | false | null>,
  what: string,
  ms = 20_000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

export async function api(): Promise<TutorApi> {
  const ext = vscode.extensions.getExtension<TutorApi>(
    "JamesWright.agentide-tutor",
  )!;
  if (!ext) throw new Error("extension JamesWright.agentide-tutor not found");
  return ext.isActive ? ext.exports : await ext.activate();
}

// Back to a clean slate: no notes, plan or chat, no editors, original files.
export async function reset(a: TutorApi): Promise<void> {
  a.chat.tutor.stop();
  a.store.setPlan(null);
  a.store.setNotes([]);
  for (const s of a.chat.state().sessions) a.chat.deleteChat(s.id);
  a.chat.newChat();
  a.host.runner.last = null;
  await executeCommand(COMMANDS.revertAndCloseActiveEditor);
  await executeCommand(COMMANDS.closeAllEditors);
  writeTree(WS, APP);
  if (WEB_WS) writeTree(WEB_WS, WEB);
}

// Point the tutor at a provider (and restore the old settings afterwards).
export async function useProvider(
  a: TutorApi,
  provider: { id: string; name: string; baseUrl: string; kind?: string },
  model: string,
  extra: Record<string, unknown> = {},
): Promise<() => Promise<void>> {
  const cfg = vscode.workspace.getConfiguration("agentide");
  const keys = [
    "providers",
    "chat.provider",
    "chat.model",
    ...Object.keys(extra),
  ];
  const before = Object.fromEntries(
    keys.map((k) => [k, cfg.inspect(k)?.globalValue]),
  );
  const base = (
    (cfg.inspect<{ id: string }[]>("providers")?.defaultValue ?? []) as {
      id: string;
    }[]
  ).filter((x) => x.id !== provider.id);
  await cfg.update(
    "providers",
    [...base, provider],
    vscode.ConfigurationTarget.Global,
  );
  await cfg.update(
    "chat.provider",
    provider.id,
    vscode.ConfigurationTarget.Global,
  );
  await cfg.update("chat.model", model, vscode.ConfigurationTarget.Global);
  for (const [k, v] of Object.entries(extra))
    await cfg.update(k, v, vscode.ConfigurationTarget.Global);
  await a.settings.reload();
  return async () => {
    for (const k of keys)
      await cfg.update(k, before[k], vscode.ConfigurationTarget.Global);
    await a.settings.reload();
  };
}

export const pendingConfirm = (a: TutorApi) =>
  a.chat.entries().find((e) => e.role === "confirm" && e.status === "pending");
export const toolRows = (a: TutorApi) =>
  a.chat.entries().filter((e) => e.role === "tool");
export const lastAssistant = (a: TutorApi) =>
  [...a.chat.entries()].reverse().find((e) => e.role === "assistant") as
    | { content: string }
    | undefined;
export const writeText = (rel: string, s: string) => writeFileSync(p(rel), s);

// The bug in the sample project's main file, and a note that points at it (shared by the tools, notes and plans tests).
export const MAIN = "Sources/main.swift";
export const note = {
  path: MAIN,
  start_line: 3,
  kind: "change",
  title: "Wrong operator",
  message: "This should add, not subtract.\n\nUse `+`.",
  suggestion: "    return a + b",
};
