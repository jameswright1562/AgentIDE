// Open files, editor models, saving and switching. Everything that needs to
// "move the user to a file" (including the AI tutor) goes through here.
import { monaco } from "../monaco";
import { flushChats, loadChatsFor } from "../ai/chats";
import type { Plan, PlanState } from "../../../core/types";
import type { SearchHit } from "@shared/types";
import {
  get,
  set,
  toast,
  basename,
  dirname,
  rel,
  useStore,
  type WorkspaceFolder,
} from "../store";

let editor: monaco.editor.IStandaloneCodeEditor | null = null;
const savedVersion = new Map<string, number>();
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>();

export const uri = (path: string) => monaco.Uri.file(path);
export const getModel = (path: string) => monaco.editor.getModel(uri(path));

export function setEditor(e: monaco.editor.IStandaloneCodeEditor | null): void {
  editor = e;
  const active = get().activePath;
  if (e && active) showModel(active);
}
export const getEditor = () => editor;

function trackDirty(path: string, model: monaco.editor.ITextModel): void {
  model.onDidChangeContent(() => {
    const dirty = model.getAlternativeVersionId() !== savedVersion.get(path);
    if (get().dirty[path] !== dirty)
      set({ dirty: { ...get().dirty, [path]: dirty } });
  });
}

const folderListeners = new Set<(root: string) => void>();
export const onFolderOpened = (fn: (root: string) => void) => (
  folderListeners.add(fn),
  () => folderListeners.delete(fn)
);
const savedListeners = new Set<(path: string) => void>();
export const onSaved = (fn: (path: string) => void) => (
  savedListeners.add(fn),
  () => savedListeners.delete(fn)
);

// Files the language server generates for you to read (e.g. Swift's own source interface).
export const isGenerated = (path: string) =>
  path.includes("/sourcekit-lsp/GeneratedInterfaces/");

// Loads a file into an editor model without showing it.
export async function ensureModel(
  path: string,
): Promise<monaco.editor.ITextModel> {
  let model = getModel(path);
  if (model) return model;
  const content = await window.api.readFile(path);
  model = getModel(path); // could have been created while awaiting
  if (model) return model;
  model = monaco.editor.createModel(content, undefined, uri(path));
  savedVersion.set(path, model.getAlternativeVersionId());
  trackDirty(path, model);
  return model;
}

function showModel(path: string): void {
  const model = getModel(path);
  if (!editor || !model) return;
  const current = editor.getModel();
  if (current === model) return;
  if (current) viewStates.set(current.uri.fsPath, editor.saveViewState());
  editor.setModel(model);
  editor.updateOptions({ readOnly: isGenerated(path) });
  const vs = viewStates.get(path);
  if (vs) editor.restoreViewState(vs);
}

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
    savedVersion.set(path, model.getAlternativeVersionId());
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
  savedVersion.delete(path);
  viewStates.delete(path);
  const dirty = { ...get().dirty };
  delete dirty[path];
  let active = activePath;
  if (activePath === path) active = next[Math.min(i, next.length - 1)] ?? null;
  set({ tabs: next, dirty, activePath: active });
  if (active) showModel(active);
  else editor?.setModel(null);
  persistSession();
}

// Text of a file: live editor buffer if open, otherwise from disk.
export async function readText(path: string): Promise<string> {
  const m = getModel(path);
  if (m) return m.getValue();
  return window.api.readFile(path);
}

// Reload clean open files when they change on disk (e.g. edited in another app).
export async function onDiskChanged(paths: string[]): Promise<void> {
  for (const p of paths) {
    const m = getModel(p);
    if (!m || get().dirty[p]) continue;
    try {
      const text = await window.api.readFile(p);
      if (text !== m.getValue()) {
        m.pushEditOperations([], [minimalEdit(m, text)], () => null);
        savedVersion.set(p, m.getAlternativeVersionId());
        set({ dirty: { ...get().dirty, [p]: false } });
      }
    } catch {
      /* deleted */
    }
  }
}

// Replace only the lines that differ, so notes and cursors on unchanged lines stay put.
function minimalEdit(
  m: monaco.editor.ITextModel,
  text: string,
): monaco.editor.IIdentifiedSingleEditOperation {
  const a = m.getLinesContent();
  const b = text.split(/\r?\n/);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  )
    suf++;
  const endLine = a.length - suf;
  const middle = b.slice(pre, b.length - suf);
  if (pre < endLine) {
    // replace whole lines pre+1..endLine
    return {
      range: new monaco.Range(pre + 1, 1, endLine, m.getLineMaxColumn(endLine)),
      text: middle.join("\n"),
    };
  }
  // pure insertion before line pre+1
  if (pre < a.length)
    return {
      range: new monaco.Range(pre + 1, 1, pre + 1, 1),
      text: middle.join("\n") + "\n",
    };
  const last = a.length;
  return {
    range: new monaco.Range(
      last,
      m.getLineMaxColumn(last),
      last,
      m.getLineMaxColumn(last),
    ),
    text: "\n" + middle.join("\n"),
  };
}

// A workspace is one folder, or several (opened from a .code-workspace file, or built up
// with "Add Folder to Workspace"). Notes, plans, chats and open tabs are saved per workspace.
export const openFolder = (path: string) =>
  openWorkspace([{ path, name: basename(path) }], null);

export async function openWorkspaceFile(file: string): Promise<void> {
  let folders: WorkspaceFolder[];
  try {
    folders = await window.api.readWorkspace(file);
  } catch (e) {
    toast(
      `Couldn't read ${basename(file)}: ${(e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}`,
    );
    return;
  }
  if (!folders.length)
    return toast(`${basename(file)} has no folders that exist on this Mac`);
  await openWorkspace(folders, file);
}

// Recent entries: a folder path, a .code-workspace path, or "folders:" + paths for an unsaved set.
export const workspaceKey = (folders: WorkspaceFolder[], file: string | null) =>
  file ??
  (folders.length === 1
    ? folders[0].path
    : "folders:" + folders.map((f) => f.path).join("\n"));

export async function openRecent(entry: string): Promise<boolean> {
  if (entry.startsWith("folders:")) {
    const paths = entry.slice(8).split("\n");
    const ok = (
      await Promise.all(paths.map((p) => window.api.exists(p)))
    ).every(Boolean);
    if (ok)
      await openWorkspace(
        uniqueNames(paths.map((path) => ({ path, name: basename(path) }))),
        null,
      );
    return ok;
  }
  if (!(await window.api.exists(entry))) return false;
  if (entry.endsWith(".code-workspace")) await openWorkspaceFile(entry);
  else await openFolder(entry);
  return true;
}

export const recentLabel = (entry: string) =>
  entry.startsWith("folders:")
    ? entry.slice(8).split("\n").map(basename).join(" + ")
    : basename(entry).replace(/\.code-workspace$/, " (workspace)");

// Two folders called "app" would give the same path prefix: number the second one.
function uniqueNames(folders: WorkspaceFolder[]): WorkspaceFolder[] {
  const seen = new Set<string>();
  return folders.map((f) => {
    let name = f.name;
    for (let i = 2; seen.has(name); i++) name = `${f.name}-${i}`;
    seen.add(name);
    return { ...f, name };
  });
}

export async function openWorkspace(
  list: WorkspaceFolder[],
  file: string | null,
): Promise<void> {
  const folders = uniqueNames(list);
  const key = workspaceKey(folders, file);
  for (const t of [...get().tabs]) {
    getModel(t)?.dispose();
  }
  savedVersion.clear();
  viewStates.clear();
  // read saved notes before switching, so the save hook below can't overwrite them
  let annotations = [];
  let planState: PlanState = { plans: [], activePlanId: null };
  try {
    const saved = JSON.parse(localStorage.getItem("notes:" + key) || "[]");
    if (Array.isArray(saved)) annotations = saved;
    const savedPlans = localStorage.getItem("plans:" + key);
    if (savedPlans !== null) planState = JSON.parse(savedPlans);
    else {
      const legacy: Plan | null = JSON.parse(
        localStorage.getItem("plan:" + key) || "null",
      );
      planState = {
        plans: legacy ? [legacy] : [],
        activePlanId: legacy?.id ?? null,
      };
      localStorage.setItem("plans:" + key, JSON.stringify(planState));
    }
  } catch {
    /* ignore */
  }
  const root = folders[0].path;
  set({
    root,
    folders,
    workspaceFile: file,
    wsKey: key,
    tabs: [],
    activePath: null,
    dirty: {},
    annotations,
    planState,
    plan: planState.plans.find((p) => p.id === planState.activePlanId) ?? null,
    problems: [],
  });
  editor?.setModel(null);
  await window.api.watch(folders.map((f) => f.path));
  await loadChatsFor(key);
  folderListeners.forEach((fn) => fn(root));
  const s = get().settings!;
  const recent = [key, ...s.recentFolders.filter((f) => f !== key)].slice(0, 8);
  const settings = { ...s, recentFolders: recent, lastFolder: key };
  set({ settings });
  await window.api.setSettings(settings);
  document.title = `${workspaceName()} — AgentIDE`;
  // restore previously open tabs for this workspace
  try {
    const saved = JSON.parse(localStorage.getItem("session:" + key) || "null");
    if (saved?.tabs?.length) {
      for (const t of saved.tabs)
        if (await window.api.exists(t)) await openFile(t, { focus: false });
      if (saved.active && get().tabs.includes(saved.active))
        await openFile(saved.active, { focus: false });
    }
  } catch {
    /* ignore */
  }
}

// Every file in the workspace, as rel() paths (prefixed with the folder name when there are several).
export async function listWorkspaceFiles(): Promise<string[]> {
  const lists = await Promise.all(
    get().folders.map((f) =>
      window.api
        .listAllFiles(f.path)
        .then((files) => files.map((x) => rel(f.path + "/" + x)))
        .catch(() => [] as string[]),
    ),
  );
  return lists.flat();
}

// Text search across every folder; hits carry absolute paths.
export async function searchWorkspace(
  q: string,
  opts: { regex?: boolean; caseSensitive?: boolean } = {},
): Promise<SearchHit[]> {
  const lists = await Promise.all(
    get().folders.map((f) => window.api.search(f.path, q, opts)),
  );
  return lists.flat();
}

export function workspaceName(): string {
  const { folders, workspaceFile } = get();
  if (workspaceFile)
    return basename(workspaceFile).replace(/\.code-workspace$/, "");
  return folders.map((f) => f.name).join(" + ") || "AgentIDE";
}

export async function addFolderToWorkspace(path: string): Promise<void> {
  const { folders, workspaceFile } = get();
  if (!folders.length) return openFolder(path);
  if (folders.some((f) => f.path === path))
    return toast(`${basename(path)} is already in the workspace`);
  const next = [...folders, { path, name: basename(path) }];
  if (workspaceFile) await writeWorkspaceFile(workspaceFile, next);
  await carryOver(workspaceKey(next, workspaceFile));
  await openWorkspace(next, workspaceFile);
}

export async function removeFolderFromWorkspace(path: string): Promise<void> {
  const { folders, workspaceFile } = get();
  const next = folders.filter((f) => f.path !== path);
  if (!next.length || next.length === folders.length) return;
  if (workspaceFile) await writeWorkspaceFile(workspaceFile, next);
  await carryOver(workspaceKey(next, workspaceFile));
  await openWorkspace(next, workspaceFile);
}

// Saves the folder list as a .code-workspace file (VS Code can open it too).
export async function saveWorkspaceAs(file: string): Promise<void> {
  await writeWorkspaceFile(file, get().folders);
  await carryOver(file);
  await openWorkspace(get().folders, file);
}

// The workspace is getting a new key (folders added/removed, or saved as a file): bring its
// notes, plan, open tabs and chats along, unless the new key already has its own.
async function carryOver(to: string): Promise<void> {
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

async function writeWorkspaceFile(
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

export function languageOf(path: string): string {
  return getModel(path)?.getLanguageId() || "plaintext";
}

export function displayPath(path: string): string {
  return rel(path);
}

// Keep open tutor notes across restarts, per workspace.
useStore.subscribe((st, prev) => {
  if (
    !st.wsKey ||
    st.annotations === prev.annotations ||
    st.wsKey !== prev.wsKey
  )
    return;
  try {
    localStorage.setItem(
      "notes:" + st.wsKey,
      JSON.stringify(st.annotations.filter((a) => a.status === "open")),
    );
  } catch {
    /* ignore */
  }
});
