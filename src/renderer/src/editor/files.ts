// Opening, saving and closing files, and remembering which tabs are open per workspace.
import { monaco } from "../monaco";
import { get, set, toast, basename, rel } from "../store";
import {
  ensureModel,
  forgetModelState,
  getEditor,
  getModel,
  isGenerated,
  markSaved,
  showModel,
} from "./models";

const savedListeners = new Set<(path: string) => void>();
export const onSaved = (fn: (path: string) => void) => (
  savedListeners.add(fn),
  () => savedListeners.delete(fn)
);

export async function openFile(
  path: string,
  opts: { line?: number; endLine?: number; col?: number; focus?: boolean } = {},
): Promise<boolean> {
  try {
    await ensureModel(path);
  } catch {
    toast(`Couldn't open ${basename(path)}`);
    return false;
  }
  const { tabs } = get();
  set({ tabs: tabs.includes(path) ? tabs : [...tabs, path], activePath: path });
  showModel(path);
  const editor = getEditor();
  if (editor && opts.line) {
    const line = Math.max(
      1,
      Math.min(opts.line, editor.getModel()!.getLineCount()),
    );
    editor.revealLinesInCenterIfOutsideViewport(
      line,
      opts.endLine || line,
      monaco.editor.ScrollType.Smooth,
    );
    editor.setPosition({ lineNumber: line, column: opts.col || 1 });
  }
  if (opts.focus !== false) editor?.focus();
  persistSession();
  return true;
}

export async function saveFile(path = get().activePath): Promise<void> {
  if (!path) return;
  const model = getModel(path);
  if (!model) return;
  try {
    await window.api.writeFile(path, model.getValue());
    markSaved(path, model);
    set({ dirty: { ...get().dirty, [path]: false } });
    savedListeners.forEach((fn) => fn(path));
  } catch (e) {
    toast(`Save failed: ${(e as Error).message}`);
  }
}

export async function saveAll(): Promise<void> {
  for (const [p, d] of Object.entries(get().dirty)) if (d) await saveFile(p);
}

export function closeTab(path = get().activePath): void {
  if (!path) return;
  if (
    get().dirty[path] &&
    !confirm(`${basename(path)} has unsaved changes. Close anyway?`)
  )
    return;
  const { tabs, activePath } = get();
  const i = tabs.indexOf(path);
  const next = tabs.filter((t) => t !== path);
  const model = getModel(path);
  model?.dispose();
  forgetModelState(path);
  const dirty = { ...get().dirty };
  delete dirty[path];
  let active = activePath;
  if (activePath === path) active = next[Math.min(i, next.length - 1)] ?? null;
  set({ tabs: next, dirty, activePath: active });
  if (active) showModel(active);
  else getEditor()?.setModel(null);
  persistSession();
}

// Text of a file: live editor buffer if open, otherwise from disk.
export async function readText(path: string): Promise<string> {
  const m = getModel(path);
  if (m) return m.getValue();
  return window.api.readFile(path);
}

function persistSession(): void {
  const { wsKey, tabs, activePath } = get();
  if (!wsKey) return;
  try {
    // generated files live in a temp folder and go stale, so don't reopen them next time
    const keep = tabs.filter((t) => !isGenerated(t));
    localStorage.setItem(
      "session:" + wsKey,
      JSON.stringify({
        tabs: keep,
        active: activePath && !isGenerated(activePath) ? activePath : keep[0],
      }),
    );
  } catch {
    /* ignore */
  }
}

export function displayPath(path: string): string {
  return rel(path);
}
