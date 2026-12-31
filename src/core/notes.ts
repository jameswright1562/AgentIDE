// Tutor notes: the pure parts, shared by the app's Monaco cards and the extension's comment threads.
import type { Settings } from "../shared/types";
import type { TutorStore } from "./host";
import { uid, type Annotation, type NoteKind, type Plan } from "./types";

export const kindMeta: Record<
  NoteKind,
  { label: string; color: string; icon: string }
> = {
  change: { label: "Change this", color: "#f5a524", icon: "✎" },
  hint: { label: "Hint", color: "#8fa8ff", icon: "💡" },
  explain: { label: "Explanation", color: "#5ad1c5", icon: "📘" },
  warning: { label: "Watch out", color: "#ff6b81", icon: "⚠" },
  praise: { label: "Nice work", color: "#6fdc8c", icon: "✓" },
  edit: { label: "Suggested edit", color: "#c792ea", icon: "✦" },
};

export const NOTE_KINDS: NoteKind[] = [
  "change",
  "hint",
  "explain",
  "warning",
  "praise",
];

// Notes for other plan steps stay hidden until you reach that step.
export function noteVisible(a: Annotation, plan: Plan | null): boolean {
  if (a.status !== "open") return false;
  if (!a.stepId) return true;
  return !!plan && plan.steps[plan.current]?.id === a.stepId;
}

// open notes you can see right now (a plan's notes only show on their own step)
export const openNotes = (store: TutorStore): Annotation[] =>
  store.notes().filter((a) => noteVisible(a, store.plan()));

export const sortNotes = (list: Annotation[]): Annotation[] =>
  [...list].sort((a, b) =>
    a.path === b.path
      ? a.startLine - b.startLine
      : a.path.localeCompare(b.path),
  );

export function addAnnotation(
  store: TutorStore,
  a: Omit<Annotation, "id" | "status" | "collapsed" | "revealed" | "createdAt">,
): Annotation {
  const note: Annotation = {
    ...a,
    id: uid(),
    status: "open",
    collapsed: false,
    revealed: false,
    createdAt: Date.now(),
  };
  // A new note on exactly the same lines within the same step replaces the old one.
  const others = store
    .notes()
    .map((x) =>
      x.status === "open" &&
      x.stepId === a.stepId &&
      x.path === a.path &&
      x.startLine === a.startLine &&
      x.endLine === a.endLine
        ? { ...x, status: "dismissed" as const }
        : x,
    );
  store.setNotes([...others, note]);
  return note;
}

export function updateAnnotation(
  store: TutorStore,
  id: string,
  patch: Partial<Annotation>,
): void {
  store.setNotes(
    store.notes().map((a) => (a.id === id ? { ...a, ...patch } : a)),
  );
}

// Dismisses open notes: all of them, or only those on `path` and/or for the steps in `stepIds`.
export function clearNotes(
  store: TutorStore,
  path?: string,
  stepIds?: string[],
): number {
  let n = 0;
  store.setNotes(
    store.notes().map((a) => {
      const inScope =
        (!path || a.path === path) &&
        (!stepIds || (!!a.stepId && stepIds.includes(a.stepId)));
      if (a.status === "open" && inScope) {
        n++;
        return { ...a, status: "dismissed" as const };
      }
      return a;
    }),
  );
  return n;
}

// The replacement text for "Apply": keeps the original indentation if the model dropped it.
export function suggestionText(suggestion: string, firstLine: string): string {
  let text = suggestion.replace(/\n$/, "");
  const indent = firstLine.match(/^\s*/)![0];
  if (indent && !/^\s/.test(text))
    text = text
      .split("\n")
      .map((l) => (l ? indent + l : l))
      .join("\n");
  return text;
}

// Hints-first learning mode keeps the solution folded away until asked for. A note with a hint
// ladder keeps it folded until every hint has been opened, in any mode.
export function solutionShown(s: Settings | null, note: Annotation): boolean {
  const hintsFirst = !!s?.learning.enabled && s.learning.strictness === "hints";
  return (
    note.suggestion !== undefined &&
    (note.revealed ||
      note.kind === "edit" ||
      (!hintsFirst && !hintsLeft(note)))
  );
}

// Hints not opened yet.
export const hintsLeft = (note: Annotation): number =>
  Math.max(0, (note.hints?.length ?? 0) - (note.hintsShown ?? 0));

export const noteLines = (
  a: Pick<Annotation, "startLine" | "endLine">,
): string =>
  a.startLine === a.endLine
    ? `line ${a.startLine}`
    : `lines ${a.startLine}–${a.endLine}`;

// The message the "I've done it" button sends.
export const checkMyWorkPrompt = (a: Annotation, where: string): string =>
  `I've had a go at the note "${a.title}" on ${where}. Can you check my change?`;
