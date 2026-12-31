// Notes pinned on the code: annotate_code and clear_notes, plus the <note> tags of models without tools.
import { NOTE_KINDS, addAnnotation, clearNotes } from "../notes";
import { currentStep, findPlan, stepIdFor } from "../plan";
import type { NoteKind } from "../types";
import { noSuchPlan, planIdArg } from "./plan";
import type { ToolHandler } from "./types";

export const noteTools: Record<string, ToolHandler> = {
  annotate_code: async ({ host, a, path, r }) => {
    // The step is settled before anything waits: a plan made meanwhile mustn't change which plan it means.
    // With `plan_id` (other agents) a step that plan doesn't have is an error, not a note on no step.
    const planId = planIdArg(a);
    if (planId !== undefined && !findPlan(host, planId)) return noSuchPlan(planId);
    const stepId =
      a.step !== undefined ? stepIdFor(host, a.step, planId) : undefined;
    if (planId !== undefined && a.step !== undefined && !stepId)
      return {
        ok: false,
        label: "No such step",
        result: `Error: that plan has no step ${a.step}.`,
      };
    if (!(await host.exists(path)))
      return {
        ok: false,
        label: `Couldn't find ${a.path}`,
        result: `Error: ${a.path} does not exist.`,
      };
    // lineCount loads the file without showing it: a note for a later step mustn't switch files
    const count = await host.lineCount(path);
    const start = Math.max(1, Math.min(count, Number(a.start_line) || 1));
    const end = Math.max(
      start,
      Math.min(count, Number(a.end_line) || start),
    );
    const kind: NoteKind = NOTE_KINDS.includes(a.kind) ? a.kind : "hint";
    addAnnotation(host.store, {
      path,
      startLine: start,
      endLine: end,
      kind,
      title: a.title || "Note",
      message: a.message || "",
      suggestion: a.suggestion ?? undefined,
      hints: Array.isArray(a.hints)
        ? a.hints.map((h: unknown) => String(h).trim()).filter(Boolean).slice(0, 3)
        : undefined,
      stepId,
    });
    // notes for a later step are saved quietly; don't pull the user away from the step they're on
    if (!stepId || stepId === currentStep(host)?.id)
      await host.openFile(path, {
        line: start,
        endLine: end + 8,
        focus: false,
      });
    if (stepId && stepId !== currentStep(host)?.id)
      return {
        ok: true,
        label: `Note for step ${a.step} on ${r(path)}:${start} — ${a.title || "note"}`,
        result: `Saved for step ${a.step}; it appears when the user reaches that step.`,
        path,
        line: start,
      };
    return {
      ok: true,
      label: `Note on ${r(path)}:${start}${end > start ? "-" + end : ""} — ${a.title || "note"}`,
      result: `Note shown on lines ${start}-${end}.`,
      path,
      line: start,
    };
  },
  clear_notes: async ({ host, a, path }) => {
    // with `plan_id` (other agents): only that plan's notes
    const planId = planIdArg(a);
    const plan = planId === undefined ? undefined : findPlan(host, planId);
    if (planId !== undefined && !plan) return noSuchPlan(planId);
    const n = clearNotes(
      host.store,
      a.path ? path : undefined,
      plan?.steps.map((s) => s.id),
    );
    return {
      ok: true,
      label: `Cleared ${n} note${n === 1 ? "" : "s"}`,
      result: `Cleared ${n}.`,
    };
  },
};

// Fallback for models without tool calling: <note ...>...</note> tags in the reply.
export function extractNoteTags(text: string): {
  clean: string;
  notes: { attrs: Record<string, string>; body: string }[];
} {
  const notes: { attrs: Record<string, string>; body: string }[] = [];
  const clean = text.replace(
    /<note\s+([^>]*)>([\s\S]*?)<\/note>/g,
    (_m, attrs: string, body: string) => {
      const a: Record<string, string> = {};
      for (const [, k, v] of attrs.matchAll(/(\w+)="([^"]*)"/g)) a[k] = v;
      notes.push({ attrs: a, body });
      return "";
    },
  );
  return { clean: clean.trim(), notes };
}
