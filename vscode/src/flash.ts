// A soft glow that fades out on lines the tutor just touched (a new note, an edit, an applied
// suggestion), like the desktop app's note cards sliding in. Editor decorations can't run CSS
// animations, so the fade is a short series of decoration types, stepped on a timer.
import * as vscode from "vscode";

// Opacity per frame: a quick rise, then a slow fade.
const FRAMES = [0.1, 0.2, 0.28, 0.26, 0.22, 0.18, 0.14, 0.1, 0.07, 0.04, 0.02];
const FRAME_MS = 85;
const ACCENT = "143, 168, 255"; // the AgentIDE accent, #8fa8ff

// The editor settings that give VS Code the desktop app's animated cursor and scrolling.
export const SMOOTH_EDITOR: [section: string, key: string, value: unknown][] = [
  ["editor", "cursorBlinking", "smooth"],
  ["editor", "cursorSmoothCaretAnimation", "on"],
  ["editor", "smoothScrolling", true],
  ["workbench", "list.smoothScrolling", true],
  ["terminal.integrated", "smoothScrolling", true],
];

export async function useSmoothEditor(): Promise<void> {
  for (const [section, key, value] of SMOOTH_EDITOR)
    await vscode.workspace
      .getConfiguration(section)
      .update(key, value, vscode.ConfigurationTarget.Global);
}

export class Flash implements vscode.Disposable {
  private frames = FRAMES.map((a) =>
    vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: `rgba(${ACCENT}, ${a})`,
    }),
  );
  private timers = new Set<NodeJS.Timeout>();

  private enabled(): boolean {
    return (
      vscode.workspace
        .getConfiguration("agentide")
        .get<boolean>("editor.animations", true) &&
      vscode.workspace.getConfiguration("workbench").get("reduceMotion") !==
        "on"
    );
  }

  // Lines are 1-based and inclusive. Only editors showing the file now light up.
  lines(path: string, start: number, end = start): void {
    if (!this.enabled()) return;
    const editors = vscode.window.visibleTextEditors.filter(
      (e) => e.document.uri.scheme === "file" && e.document.uri.fsPath === path,
    );
    if (!editors.length) return;
    const ranges = (doc: vscode.TextDocument) => {
      const s = Math.max(0, Math.min(start, doc.lineCount) - 1);
      const e = Math.max(s, Math.min(end, doc.lineCount) - 1);
      return [new vscode.Range(s, 0, e, 0)];
    };
    let frame = 0;
    const step = () => {
      for (const ed of editors) {
        if (frame > 0) ed.setDecorations(this.frames[frame - 1], []);
        if (frame < this.frames.length)
          ed.setDecorations(this.frames[frame], ranges(ed.document));
      }
      frame++;
      if (frame <= this.frames.length) {
        const t = setTimeout(() => (this.timers.delete(t), step()), FRAME_MS);
        this.timers.add(t);
      }
    };
    step();
  }

  dispose(): void {
    this.timers.forEach(clearTimeout);
    this.frames.forEach((f) => f.dispose());
  }
}
