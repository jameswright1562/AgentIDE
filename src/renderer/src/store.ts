import * as paths from "../../core/paths";

import type {
  Annotation,
  ChatEntry,
  ChatMeta,
  Plan,
  PlanState,
  WorkspaceFolder,
} from "../../core/types";
import type {
  ChatMessage,
  IosDevice,
  IosProject,
  Settings,
} from "@shared/types";

import { create } from "zustand";

// The tutor's types and pure logic live in src/core (shared with the VS Code extension).
export type {
  NoteKind,
  Annotation,
  PlanStep,
  Plan,
  ChatEntry,
  ChatMeta,
  WorkspaceFolder,
} from "../../core/types";
export { noteVisible } from "../../core/notes";

export interface Problem {
  path: string;
  line: number;
  col: number;
  severity: "error" | "warning" | "info";
  message: string;
  source?: string; // e.g. "Swift" for live errors; unset for errors from the last run
}

// The open folder's Xcode project, if it has one (see ios.ts). `scheme`/`udid` are the user's picks.
export interface IosState {
  project: IosProject | null;
  root: string | null; // the workspace folder the project was found in (builds go in its .build)
  schemes: string[];
  devices: IosDevice[];
  scheme: string | null;
  udid: string | null;
  loading: boolean;
  menuOpen: boolean;
}

export type SidebarView = "explorer" | "search" | "learn" | "plan";
export type PanelTab = "terminal" | "run" | "problems";

interface State {
  settings: Settings | null;
  root: string | null; // the first folder: the working directory for terminals, runs and the AI
  folders: WorkspaceFolder[]; // every folder in the workspace (one for a plain folder)
  workspaceFile: string | null; // the .code-workspace file, if one was opened or saved
  wsKey: string | null; // what notes, plans, chats and tabs are saved under
  tabs: string[];
  dirty: Record<string, boolean>;
  activePath: string | null;
  sidebarView: SidebarView;
  sidebarVisible: boolean;
  panelVisible: boolean;
  panelTab: PanelTab;
  chatVisible: boolean;
  overlay: null | "quickOpen" | "palette" | "settings";
  settingsTab: string;
  cursor: { line: number; col: number; selection: number };
  fsVersion: number;

  annotations: Annotation[];
  planState: PlanState;
  plan: Plan | null;
  problems: Problem[]; // from the last run
  liveProblems: Record<string, Problem[]>; // per file, from language servers as you type
  lsp: Record<
    string,
    { state: "starting" | "ready" | "busy" | "error" | "off"; detail?: string }
  >;

  run: {
    state: "idle" | "running" | "done";
    command: string;
    output: string;
    code: number | null;
    path: string | null;
    ios?: boolean;
  };
  ios: IosState;

  chat: ChatEntry[];
  history: ChatMessage[];
  chatId: string;
  chatList: ChatMeta[]; // saved chats for this project, newest first
  chatBusy: boolean;
  chatDraft: string;
  inlineBusy: boolean;
  fim: { up: boolean | null; model: string; ms: number | null; error?: string }; // local llama.cpp server behind the ghost text; up is null until first checked
}

export const useStore = create<State>(() => ({
  settings: null,
  root: null,
  folders: [],
  workspaceFile: null,
  wsKey: null,
  tabs: [],
  dirty: {},
  activePath: null,
  sidebarView: "explorer",
  sidebarVisible: true,
  panelVisible: false,
  panelTab: "terminal",
  chatVisible: true,
  overlay: null,
  settingsTab: "providers",
  cursor: { line: 1, col: 1, selection: 0 },
  fsVersion: 0,
  annotations: [],
  planState: { plans: [], activePlanId: null },
  plan: null,
  problems: [],
  liveProblems: {},
  lsp: {},
  run: { state: "idle", command: "", output: "", code: null, path: null },
  ios: {
    project: null,
    root: null,
    schemes: [],
    devices: [],
    scheme: null,
    udid: null,
    loading: false,
    menuOpen: false,
  },
  chat: [],
  history: [],
  chatId: Math.random().toString(36).slice(2, 10),
  chatList: [],
  chatBusy: false,
  chatDraft: "",
  inlineBusy: false,
  fim: { up: null, model: "", ms: null },
}));

// Run errors plus live errors. A file the language server is checking shows only its live errors,
// since the last run's errors for it may be out of date.
export function mergeProblems(
  run: Problem[],
  live: Record<string, Problem[]>,
): Problem[] {
  return [
    ...run.filter((p) => !(p.path in live)),
    ...Object.values(live).flat(),
  ];
}

export const get = useStore.getState;
export const set = useStore.setState;

export const uid = () => Math.random().toString(36).slice(2, 10);

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const s = { ...get().settings!, ...patch };
  set({ settings: s });
  await window.api.setSettings(s);
}

// The workspace folder that contains `path` (the deepest, if folders are nested).
export const folderOf = (path: string): WorkspaceFolder | null =>
  paths.folderOf(get().folders, path);

// Paths as the user and the AI see them: relative to the folder, prefixed with the
// folder's name when the workspace has several ("ios/Sources/App.swift").
export const rel = (path: string): string => paths.rel(get().folders, path);

export const resolvePath = (p: string): string =>
  paths.resolvePath(get().folders, p);

export const isFolderRoot = (path: string) =>
  get().folders.some((f) => f.path === path);

export const basename = paths.basename;
export const dirname = paths.dirname;

let toastTimer: number | undefined;
export const useToast = create<{ text: string | null }>(() => ({ text: null }));
export function toast(text: string): void {
  useToast.setState({ text });
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => useToast.setState({ text: null }), 3500);
}
