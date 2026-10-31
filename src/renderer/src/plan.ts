// Guided plans: the tutor splits a task into steps, pins notes for each step on the code,
// and the guide bar walks you through them one at a time (Back / Next).
// The logic is in src/core/plan.ts (shared with the VS Code extension); this binds it to the app.
import * as core from "../../core/plan";
import {
  get,
  set,
  useStore,
  rel,
  toast,
  type Plan,
  type PlanStep,
} from "./store";
import { openFile } from "./editor/workspace";
import { appHost } from "./host";

import type { StepInput } from "../../core/types";

export type { StepInput };

export const createPlan = (
  title: string,
  summary: string,
  steps: StepInput[],
): Plan => core.createPlan(appHost, title, summary, steps);
export const currentStep = (): PlanStep | undefined =>
  core.currentStep(appHost);
export const activatePlan = (id: string): boolean =>
  !get().chatBusy && core.activatePlan(appHost, id);
export const goToStep = async (index: number): Promise<void> => {
  if (!get().chatBusy) await core.goToStep(appHost, index);
};
export const setStepStatus = (
  index: number,
  status: PlanStep["status"],
): void => core.setStepStatus(appHost, index, status);
export const finishAndNext = async (): Promise<void> => {
  if (!get().chatBusy) await core.finishAndNext(appHost);
};
export const deletePlan = (): void => {
  if (!get().chatBusy) core.deletePlan(appHost);
};
export const stepIdFor = (n: unknown): string | undefined =>
  core.stepIdFor(appHost, n);
export const planMarkdown = (plan: Plan): string =>
  core.planMarkdown(plan, get().annotations, get().folders);

export async function exportPlan(): Promise<void> {
  const { plan, root } = get();
  if (!plan || !root) return;
  const path = core.planFilePath(plan, root);
  if (
    (await window.api.exists(path)) &&
    !confirm(`${rel(path)} already exists. Overwrite it?`)
  )
    return;
  await window.api.writeFile(path, planMarkdown(plan));
  set({ fsVersion: get().fsVersion + 1 });
  await openFile(path);
  toast(`Saved ${rel(path)}`);
}

// Keep the plan across restarts, per workspace (openWorkspace() in workspace.ts reads it back).
useStore.subscribe((st, prev) => {
  if (!st.wsKey || st.planState === prev.planState || st.wsKey !== prev.wsKey)
    return;
  try {
    localStorage.setItem("plans:" + st.wsKey, JSON.stringify(st.planState));
  } catch {
    /* storage full or blocked: the plan still works for this session */
  }
});
