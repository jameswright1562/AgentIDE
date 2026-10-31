// Guided plans: create_plan and complete_step.
import { createPlan, setStepStatus } from "../plan";
import type { ToolHandler } from "./types";

export const planTools: Record<string, ToolHandler> = {
  create_plan: async ({ host, a }) => {
    const steps = Array.isArray(a.steps) ? a.steps : [];
    if (!steps.length)
      return {
        ok: false,
        label: "Plan had no steps",
        result: "Error: steps must be a non-empty array.",
      };
    const plan = createPlan(
      host,
      String(a.title || "Plan"),
      String(a.summary || ""),
      steps,
    );
    host.planCreated?.(plan);
    return {
      ok: true,
      label: `Plan: ${plan.title} (${plan.steps.length} steps)`,
      result: `Plan created with ${plan.steps.length} steps:\n${plan.steps.map((st, i) => `${i + 1}. ${st.title}`).join("\n")}\nNow pin notes for each step with annotate_code (step = number) on the exact lines to change, starting with step 1.`,
    };
  },
  complete_step: async ({ host, a }) => {
    const i = Number(a.step) - 1;
    if (!host.store.plan()?.steps[i])
      return {
        ok: false,
        label: "No such step",
        result: "Error: no plan, or no step with that number.",
      };
    setStepStatus(host, i, "done");
    return {
      ok: true,
      label: `Step ${a.step} done ✓`,
      result: "Marked done. The user moves on with the Next button.",
    };
  },
};
