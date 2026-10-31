// Open files, editor models, saving and switching. Everything that needs to
// "move the user to a file" (including the AI tutor) goes through here.
// This module owns switching workspaces and re-exports the rest, so it stays the one import
// path: editor and models are in models.ts, open/save/close in files.ts, reloading files
// that changed on disk in diskSync.ts, and folder-list changes in workspaceFile.ts.
import { loadChatsFor } from "../ai/chats";
import type { Plan, PlanState } from "../../../core/types";
import { uniqueNames } from "../../../core/paths";
import type { SearchHit } from "@shared/types";
import {
  get,
  set,
  toast,
  basename,
  rel,
  useStore,
  type WorkspaceFolder,
} from "../store";
import { getEditor, getModel, resetModelState } from "./models";
import { openFile } from "./files";
import { carryOver, writeWorkspaceFile } from "./workspaceFile";

export {
  uri,
  getModel,
  setEditor,
  getEditor,
  isGenerated,
  ensureModel,
  languageOf,
} from "./models";
export {
  openFile,
  saveFile,
  saveAll,
  closeTab,
  readText,
  onSaved,
  displayPath,
} from "./files";
export { onDiskChanged } from "./diskSync";

const folderListeners = new Set<(root: string) => void>();
export const onFolderOpened = (fn: (root: string) => void) => (
  folderListeners.add(fn),
  () => folderListeners.delete(fn)
);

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

export async function openWorkspace(
  list: WorkspaceFolder[],
  file: string | null,
): Promise<void> {
  const folders = uniqueNames(list);
  const key = workspaceKey(folders, file);
  for (const t of [...get().tabs]) {
    getModel(t)?.dispose();
  }
  resetModelState();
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
  getEditor()?.setModel(null);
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
