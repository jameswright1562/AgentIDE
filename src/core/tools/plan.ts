// Guided plans: create_plan, complete_step and get_plan (get_plan is only offered to other agents, see
// vscode/src/agent-link/tools.ts).
import { createPlan, deletePlan, planMarkdown, setStepStatus } from "../plan";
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
    // `replace` (other agents only): revise the active plan instead of adding a second one
    if (a.replace === true) deletePlan(host);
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
  get_plan: async ({ host, folders }) => {
    const plan = host.store.plan();
    if (!plan)
      return {
        ok: true,
        label: "No plan yet",
        result: "There is no plan in this workspace yet.",
      };
    const done = plan.steps.filter((s) => s.status === "done").length;
    const others = host.store
      .planState()
      .plans.filter((p) => p.id !== plan.id)
      .map((p) => `- ${p.title}`);
    return {
      ok: true,
      label: `Plan: ${plan.title}`,
      result: [
        `Active plan: "${plan.title}": ${done} of ${plan.steps.length} steps done.`,
        ...plan.steps.map(
          (s, i) =>
            `${i + 1}. [${s.status === "done" ? "x" : " "}] ${s.title}${i === plan.current ? "  <- the user is on this step" : ""}`,
        ),
        "",
        planMarkdown(plan, host.store.notes(), folders),
        ...(others.length ? ["", "Other plans in this workspace:", ...others] : []),
      ].join("\n"),
    };
  },
};
