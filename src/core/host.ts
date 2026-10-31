import type {
  Annotation,
  Memory,
  MemoryScope,
  Plan,
  PlanState,
  WorkspaceFolder,
} from "./types";
// What the tutor needs from the editor it lives in. The Electron app implements this with Monaco
// and its zustand store; the VS Code extension implements it with the VS Code API. Everything
// under src/core talks only to this interface.
import type { Concept, SearchHit, Settings, ToolDef } from "../shared/types";

export interface EditorSnapshot {
  path: string;
  languageId: string;
  line: number; // cursor, 1-based
  column: number;
  selection?: { startLine: number; endLine: number; text: string }; // only when something is selected
  dirty: boolean;
  text: string; // the live buffer, including unsaved edits
}

export interface Diag {
  line: number;
  severity: "error" | "warning" | "info";
  message: string;
}

export interface RunOutcome {
  code: number | null;
  output: string;
  launched?: boolean; // iOS: the app was built and is still running
  ios?: boolean;
}

export interface LastRun {
  command: string;
  state: "idle" | "running" | "done";
  code: number | null;
  output: string;
}

// Notes and the plan live wherever the front end keeps its state (zustand, or the extension's store).
export interface TutorStore {
  notes(): Annotation[];
  setNotes(notes: Annotation[]): void;
  planState(): PlanState;
  setPlanState(state: PlanState): void;
  plan(): Plan | null;
  // Upsert and activate a plan; null resets the whole collection.
  setPlan(plan: Plan | null): void;
}

export interface OpenOptions {
  line?: number;
  endLine?: number;
  col?: number;
  focus?: boolean; // default true; the tutor passes false so typing isn't interrupted
}

export interface Host {
  // who is asking, for the system prompt ("…built into AgentIDE, a desktop code editor on macOS")
  product: string;

  // --- workspace and settings
  folders(): WorkspaceFolder[]; // the first one is the working directory
  key(): string | null; // identifies the workspace (caches, saved state); null when no folder is open
  settings(): Settings;
  saveConcepts(concepts: Concept[]): Promise<void>;

  // --- files (paths are absolute)
  exists(path: string): Promise<boolean>; // open documents count, even if unsaved
  readText(path: string): Promise<string>; // the live buffer if open, otherwise the file on disk
  createFile(path: string, content: string): Promise<void>;
  listFiles(): Promise<string[]>; // every workspace file, in the form the AI sees (see rel())
  search(query: string): Promise<SearchHit[]>; // hits carry absolute paths

  // --- the editor
  openFile(path: string, opts?: OpenOptions): Promise<boolean>;
  lineCount(path: string): Promise<number>;
  // Replace lines start..end (inclusive) through the editor so it can be undone, then save.
  // end < start inserts before `start`. Resolves to the whole file afterwards.
  replaceLines(
    path: string,
    start: number,
    end: number,
    text: string,
  ): Promise<string>;
  activePath(): string | null;
  languageOf(path: string): string; // language id, for code blocks
  editor(): EditorSnapshot | null; // the visible editor, if any
  openTabs(): string[];
  diagnostics(path: string): Diag[]; // live compiler problems for a file

  // --- notes and the plan
  store: TutorStore;

  // --- running code
  describeRun(path: string): Promise<{ title?: string; command: string }>; // what the OK card shows (core fills in a title)
  run(path: string): Promise<RunOutcome>; // saves, runs, captures output (the host applies its own time limit)
  lastRun(): LastRun | null;
  // run_command: a shell command in `cwd`, output captured. Optional; without it the tool isn't offered.
  runCommand?(command: string, cwd: string): Promise<RunOutcome>;

  // --- the tutor's memory between chats (newest first). Optional; without it there are no memory tools.
  memory?: {
    list(scope: MemoryScope): Memory[];
    save(scope: MemoryScope, list: Memory[]): Promise<void>;
  };

  // --- tools from connected MCP servers (Figma, Jira…), named <server>__<tool>. Optional.
  mcp?: {
    defs(): ToolDef[];
    owns(tool: string): boolean;
    needsOk(tool: string): boolean; // may change something: show an OK card first
    describe(tool: string): { server: string; title: string; description: string } | undefined;
    call(tool: string, rawArgs: string): Promise<{ ok: boolean; text: string }>;
    summary(): string[]; // one line per connected server, for the system prompt
  };

  // --- extras
  ios?: { runsApp(path: string | null): boolean }; // the app builds Xcode projects instead of running a file
  extraContext?(): string[]; // more lines for the "Current workspace" part of the prompt
  planCreated?(plan: Plan): void; // e.g. bring the plan view to the front
  toast(text: string): void;
}
