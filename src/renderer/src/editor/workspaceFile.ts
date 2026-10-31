// What happens when a workspace's folder list changes: its notes, plan, tabs and chats move to
// the new key, and the .code-workspace file (if it has one) is rewritten.
import { flushChats } from "../ai/chats";
import { get, basename, dirname, type WorkspaceFolder } from "../store";

// The workspace is getting a new key (folders added/removed, or saved as a file): bring its
// notes, plan, open tabs and chats along, unless the new key already has its own.
export async function carryOver(to: string): Promise<void> {
  const from = get().wsKey;
  if (!from || from === to) return;
  await flushChats();
  for (const k of ["notes:", "plan:", "plans:", "session:"]) {
    const v = localStorage.getItem(k + from);
    if (v !== null && localStorage.getItem(k + to) === null)
      localStorage.setItem(k + to, v);
  }
  const chats = (await window.api.loadChats(to)) as {
    chats?: unknown[];
  } | null;
  if (!chats?.chats?.length) {
    const old = await window.api.loadChats(from);
    if (old) await window.api.saveChats(to, old);
  }
}

export async function writeWorkspaceFile(
  file: string,
  folders: WorkspaceFolder[],
): Promise<void> {
  const base = dirname(file);
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(await window.api.readFile(file)); // keep its settings etc. if it's plain JSON
  } catch {
    /* new file, or has comments: write just the folders */
  }
  const relTo = (p: string) =>
    p.startsWith(base + "/") ? p.slice(base.length + 1) : p === base ? "." : p;
  const json = {
    ...existing,
    folders: folders.map((f) =>
      f.name === basename(f.path)
        ? { path: relTo(f.path) }
        : { name: f.name, path: relTo(f.path) },
    ),
  };
  await window.api.writeFile(file, JSON.stringify(json, null, 2) + "\n");
}
