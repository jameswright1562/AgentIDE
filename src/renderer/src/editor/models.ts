// The Monaco editor instance and the text models behind open files: which model is
// shown, what counts as saved (for the unsaved-changes dot), and each file's cursor/scroll.
import { monaco } from "../monaco";
import { get, set } from "../store";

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

export function showModel(path: string): void {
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

// The model's current text is now what's on disk (it was just saved or reloaded).
export function markSaved(path: string, model: monaco.editor.ITextModel): void {
  savedVersion.set(path, model.getAlternativeVersionId());
}

// A file was closed: drop what we remembered about it.
export function forgetModelState(path: string): void {
  savedVersion.delete(path);
  viewStates.delete(path);
}

// A different workspace is opening: drop what we remembered about every file.
export function resetModelState(): void {
  savedVersion.clear();
  viewStates.clear();
}

export function languageOf(path: string): string {
  return getModel(path)?.getLanguageId() || "plaintext";
}
