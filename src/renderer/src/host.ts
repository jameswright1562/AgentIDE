import {
  ensureModel,
  getEditor,
  getModel,
  languageOf,
  listWorkspaceFiles,
  openFile,
  readText,
  saveFile,
  searchWorkspace,
} from "./editor/workspace";
import { folderOf, get, rel, saveSettings, set, toast } from "./store";
import { runFile, runIosForTutor, runShellForTutor, runsIosApp } from "./run";

import type { Host } from "../../core/host";
import { iosRunLabel } from "./ios";
// The Electron app's side of the tutor's Host interface (src/core/host.ts): Monaco for the editor,
// the zustand store for notes and plans, and the main process for files and running code.
import { monaco } from "./monaco";

// notes and the plan live in the store, which the editor cards and plan panels already watch
export const tutorStore: Host["store"] = {
  notes: () => get().annotations,
  setNotes: (annotations) => set({ annotations }),
  plan: () => get().plan,
  planState: () => get().planState,
  setPlanState: (planState) =>
    set({
      planState,
      plan:
        planState.plans.find((p) => p.id === planState.activePlanId) ?? null,
    }),
  setPlan: (plan) => {
    const previous = get().planState.plans;
    const plans = !plan
      ? []
      : previous.some((p) => p.id === plan.id)
        ? previous.map((p) => (p.id === plan.id ? plan : p))
        : [...previous, plan];
    tutorStore.setPlanState({ plans, activePlanId: plan?.id ?? null });
  },
};

async function runForTutor(path: string): ReturnType<Host["run"]> {
  if (runsIosApp(path || null))
    return { ...(await runIosForTutor()), ios: true };
  const timeout = new Promise<{ code: null; output: string }>((r) =>
    setTimeout(
      () =>
        r({
          code: null,
          output: get().run.output + "\n[still running after 60s]",
        }),
      60000,
    ),
  );
  return Promise.race([runFile(path || undefined), timeout]);
}

function iosContext(): string[] {
  const ios = get().ios;
  if (!ios.project) return [];
  const device = ios.devices.find((d) => d.udid === ios.udid);
  return [
    `iOS project: ${rel(ios.project.path)} (${ios.project.kind}). Scheme: ${ios.scheme ?? "none found"}. Simulator: ${device ? `${device.name} (${device.runtime}${device.booted ? ", running" : ""})` : "none"}. Other schemes: ${ios.schemes.filter((s) => s !== ios.scheme).join(", ") || "none"}.\n` +
      `F5 / the Run button builds this app with xcodebuild and launches it in the iOS Simulator; the app's print() output streams into the Run tab and build errors land in Problems and as squiggles in the editor. The user picks the scheme and device in the title bar. run_file builds and launches the app (after the user's OK). New .swift files in an AgentIDE-made project's source folder are built automatically. When teaching, relate Swift concepts to what they see on the Simulator screen.`,
  ];
}

export const appHost: Host = {
  product: "AgentIDE, a desktop code editor on macOS",

  folders: () => get().folders,
  key: () => get().wsKey,
  settings: () => get().settings!,
  saveConcepts: (concepts) => saveSettings({ concepts }),

  exists: async (p) => getModel(p) !== null || window.api.exists(p),
  readText,
  createFile: async (p, content) => {
    await window.api.createFile(p, content);
    set({ fsVersion: get().fsVersion + 1 });
  },
  listFiles: listWorkspaceFiles,
  search: (q) => searchWorkspace(q),

  openFile,
  lineCount: async (p) =>
    (getModel(p) ?? (await ensureModel(p))).getLineCount(),
  async replaceLines(path, s, e, text) {
    const model = getModel(path) ?? (await ensureModel(path));
    const count = model.getLineCount();
    const edit =
      e < s
        ? {
            range: new monaco.Range(s, 1, s, 1),
            text: text.endsWith("\n") ? text : text + "\n",
          }
        : {
            range: new monaco.Range(
              s,
              1,
              Math.min(e, count),
              model.getLineMaxColumn(Math.min(e, count)),
            ),
            text: text.replace(/\n$/, ""),
          };
    const ed = getEditor();
    ed?.pushUndoStop();
    if (ed && ed.getModel() === model)
      ed.executeEdits("tutor", [{ ...edit, forceMoveMarkers: true }]);
    else model.pushEditOperations([], [edit], () => null);
    ed?.pushUndoStop();
    await saveFile(path);
    return model.getValue();
  },
  activePath: () => get().activePath,
  languageOf,
  editor() {
    const ed = getEditor();
    const m = ed?.getModel();
    if (!ed || !m) return null;
    const path = m.uri.fsPath;
    const pos = ed.getPosition();
    const sel = ed.getSelection();
    return {
      path,
      languageId: m.getLanguageId(),
      line: pos?.lineNumber ?? 1,
      column: pos?.column ?? 1,
      selection:
        sel && !sel.isEmpty()
          ? {
              startLine: sel.startLineNumber,
              endLine: sel.endLineNumber,
              text: m.getValueInRange(sel),
            }
          : undefined,
      dirty: !!get().dirty[path],
      text: m.getValue(),
    };
  },
  openTabs: () => get().tabs,
  diagnostics: (path) => get().liveProblems[path] ?? [],

  store: tutorStore,

  async describeRun(path) {
    if (runsIosApp(path))
      return {
        title: `Build and run ${get().ios.scheme ?? "the app"} in the Simulator?`,
        command: iosRunLabel(),
      };
    return {
      command: (
        await window.api.runCommand(
          path,
          folderOf(path)?.path ?? get().root ?? undefined,
        )
      ).command,
    };
  },
  run: runForTutor,
  lastRun: () => get().run,
  // in the Run tab; after 2 minutes the tutor gets what's there so far and the command carries on
  runCommand: (command, cwd) =>
    Promise.race([
      runShellForTutor(command, cwd),
      new Promise<{ code: null; output: string }>((r) =>
        setTimeout(
          () =>
            r({
              code: null,
              output:
                get().run.output +
                "\n[still running after 2 minutes; it carries on in the Run tab]",
            }),
          120000,
        ),
      ),
    ]),

  ios: { runsApp: runsIosApp },
  extraContext: iosContext,
  planCreated: () => set({ sidebarVisible: true, sidebarView: "plan" }),
  toast,
};
