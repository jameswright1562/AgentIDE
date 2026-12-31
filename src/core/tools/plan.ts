// Guided plans: create_plan, complete_step and get_plan. get_plan, `plan_id` and create_plan's `replace`
// are only offered to other agents (see vscode/src/agent-link/tools.ts); the tutor works on the active plan.
import { createPlan, deletePlan, findPlan, planMarkdown, setStepStatus } from "../plan";
import type { Plan, ToolOutcome } from "../types";
import type { ToolHandler } from "./types";

// The `plan_id` a call names, if any.
export const planIdArg = (a: any): string | undefined =>
  a.plan_id === undefined || a.plan_id === null ? undefined : String(a.plan_id);

export const noSuchPlan = (id: string): ToolOutcome => ({
  ok: false,
  label: "No such plan",
  result: `Error: no plan has plan_id ${id}. get_plan lists every plan's id.`,
});

const progress = (p: Plan) =>
  `${p.steps.filter((s) => s.status === "done").length} of ${p.steps.length} steps done`;

export const planTools: Record<string, ToolHandler> = {
  create_plan: async ({ host, a, activatePlan = true }) => {
    const steps = Array.isArray(a.steps) ? a.steps : [];
    if (!steps.length)
      return {
        ok: false,
        label: "Plan had no steps",
        result: "Error: steps must be a non-empty array.",
      };
    if (!steps.every((s: unknown) => !!s && typeof s === "object" && !Array.isArray(s)))
      return {
        ok: false,
        label: "Plan had bad steps",
        result: "Error: each step must be an object with a title and details.",
      };
    // `replace`: the plan_id of a plan to revise. Checked before anything changes, so a bad call
    // never deletes the plan it meant to replace.
    if (a.replace !== undefined && a.replace !== null && a.replace !== false) {
      const old = typeof a.replace === "string" ? findPlan(host, a.replace) : undefined;
      if (!old)
        return {
          ok: false,
          label: "No plan to replace",
          result: `Error: replace takes the plan_id of the plan to replace, and no plan has ${JSON.stringify(a.replace)}. get_plan lists every plan's id.`,
        };
      deletePlan(host, old.id);
    }
    const plan = createPlan(
      host,
      String(a.title || "Plan"),
      String(a.summary || ""),
      steps,
      { activate: activatePlan },
    );
    if (activatePlan) host.planCreated?.(plan);
    return {
      ok: true,
      label: `Plan: ${plan.title} (${plan.steps.length} steps)`,
      result: `Plan created with ${plan.steps.length} steps:\n${plan.steps.map((st, i) => `${i + 1}. ${st.title}`).join("\n")}\nNow pin notes for each step with annotate_code (step = number) on the exact lines to change, starting with step 1.`,
      planId: plan.id,
    };
  },
  complete_step: async ({ host, a }) => {
    const id = planIdArg(a);
    const plan = findPlan(host, id);
    if (id !== undefined && !plan) return noSuchPlan(id);
    const i = Number(a.step) - 1;
    if (!plan?.steps[i])
      return {
        ok: false,
        label: "No such step",
        result: "Error: no plan, or no step with that number.",
      };
    setStepStatus(host, i, "done", plan.id);
    return {
      ok: true,
      label: `Step ${a.step} done ✓`,
      result: "Marked done. The user moves on with the Next button.",
    };
  },
  get_plan: async ({ host, a, folders }) => {
    const id = planIdArg(a);
    const plan = findPlan(host, id);
    if (id !== undefined && !plan) return noSuchPlan(id);
    const state = host.store.planState();
    const where = (p: Plan) =>
      p.id === state.activePlanId ? "open in the Plan view" : "saved, not open";
    const others = state.plans
      .filter((p) => p.id !== plan?.id)
      .map((p) => `- "${p.title}" (plan_id ${p.id}, ${where(p)}): ${progress(p)}`);
    if (!plan)
      return {
        ok: true,
        label: "No plan open",
        result: others.length
          ? ["No plan is open in the Plan view. Saved plans:", ...others].join("\n")
          : "There is no plan in this workspace yet.",
      };
    const open = plan.id === state.activePlanId;
    return {
      ok: true,
      label: `Plan: ${plan.title}`,
      result: [
        `Plan "${plan.title}" (plan_id ${plan.id}, ${where(plan)}): ${progress(plan)}.`,
        ...plan.steps.map(
          (s, i) =>
            `${i + 1}. [${s.status === "done" ? "x" : " "}] ${s.title}${open && i === plan.current ? "  <- the user is on this step" : ""}`,
        ),
        "",
        planMarkdown(plan, host.store.notes(), folders),
        ...(others.length ? ["", "Other plans in this workspace:", ...others] : []),
      ].join("\n"),
    };
  },
};
