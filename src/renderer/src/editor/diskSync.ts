// Reloads open files that changed on disk (e.g. edited in another app) without moving
// the notes and cursors on lines that didn't change.
import { monaco } from "../monaco";
import { get, set } from "../store";
import { getModel, markSaved } from "./models";

// Reload clean open files when they change on disk (e.g. edited in another app).
export async function onDiskChanged(paths: string[]): Promise<void> {
  for (const p of paths) {
    const m = getModel(p);
    if (!m || get().dirty[p]) continue;
    try {
      const text = await window.api.readFile(p);
      if (text !== m.getValue()) {
        m.pushEditOperations([], [minimalEdit(m, text)], () => null);
        markSaved(p, m);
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
