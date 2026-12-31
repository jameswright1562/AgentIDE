// Guided plans: the tutor splits a task into steps, pins notes for each step on the code, and the
// user walks through them one at a time. Pure logic over a Host; each front end adds its own UI.
import type { Host } from "./host";
import { rel, resolvePath } from "./paths";
import {
  uid,
  type Annotation,
  type Plan,
  type PlanStep,
  type StepInput,
  type WorkspaceFolder,
} from "./types";

// `activate: false` saves the plan without switching the Plan view to it (another agent's plan while
// the user is working through theirs).
export function createPlan(
  host: Host,
  title: string,
  summary: string,
  steps: StepInput[],
  { activate = true }: { activate?: boolean } = {},
): Plan {
  const folders = host.folders();
  const plan: Plan = {
    id: uid(),
    title: title || "Plan",
    summary: summary || "",
    current: 0,
    createdAt: Date.now(),
    steps: steps.map((s) => ({
      id: uid(),
      title: s.title || "Step",
      goal: s.goal || "",
      details: s.details || "",
      files: (s.files || []).map((f) => resolvePath(folders, String(f))),
      verify: s.verify || undefined,
      phase: s.phase || undefined,
      optional: !!s.optional || undefined,
      status: "todo",
    })),
  };
  if (activate) host.store.setPlan(plan);
  else {
    const state = host.store.planState();
    host.store.setPlanState({ ...state, plans: [...state.plans, plan] });
  }
  return plan;
}

// A plan by id, or the active plan when no id is given.
export function findPlan(host: Host, id?: string): Plan | undefined {
  if (id === undefined) return host.store.plan() ?? undefined;
  return host.store.planState().plans.find((p) => p.id === id);
}

// Save a changed plan in place; which plan is active stays as it was.
function updatePlan(host: Host, plan: Plan): void {
  const state = host.store.planState();
  host.store.setPlanState({
    ...state,
    plans: state.plans.map((p) => (p.id === plan.id ? plan : p)),
  });
}

export const currentStep = (host: Host): PlanStep | undefined =>
  host.store.plan()?.steps[host.store.plan()!.current];

// The open notes of a step, in reading order.
export function stepNotes(host: Host, step: PlanStep): Annotation[] {
  return host.store
    .notes()
    .filter((a) => a.stepId === step.id && a.status === "open")
    .sort((a, b) => (a.path === b.path ? a.startLine - b.startLine : 0));
}

// Show a step: switch to it, then open its first note (or first file) so you land on the code.
export async function goToStep(host: Host, index: number): Promise<void> {
  const plan = host.store.plan();
  if (!plan || index < 0 || index >= plan.steps.length) return;
  host.store.setPlan({ ...plan, current: index });
  const step = plan.steps[index];
  const first = stepNotes(host, step)[0];
  if (first)
    await host.openFile(first.path, {
      line: first.startLine,
      endLine: first.endLine + 8,
      focus: false,
    });
  else if (step.files[0] && (await host.exists(step.files[0])))
    await host.openFile(step.files[0], { focus: false });
}

// `planId` picks a plan other than the active one.
export function setStepStatus(
  host: Host,
  index: number,
  status: PlanStep["status"],
  planId?: string,
): void {
  const plan = findPlan(host, planId);
  if (!plan?.steps[index]) return;
  updatePlan(host, {
    ...plan,
    steps: plan.steps.map((s, i) => (i === index ? { ...s, status } : s)),
  });
}

// "Done — next step"
export async function finishAndNext(host: Host): Promise<void> {
  const plan = host.store.plan();
  if (!plan) return;
  setStepStatus(host, plan.current, "done");
  if (plan.current < plan.steps.length - 1)
    await goToStep(host, plan.current + 1);
  else host.toast("🎉 Plan complete!");
}

export function activatePlan(host: Host, id: string): boolean {
  const state = host.store.planState();
  if (!state.plans.some((p) => p.id === id)) return false;
  host.store.setPlanState({ ...state, activePlanId: id });
  return true;
}

// Deletes the active plan, or the plan with id `planId`, and its notes. Deleting the active plan
// activates the first one left; deleting another plan leaves the active one alone.
export function deletePlan(host: Host, planId?: string): void {
  const plan = findPlan(host, planId);
  if (!plan) return;
  host.store.setNotes(
    host.store
      .notes()
      .filter((a) => !a.stepId || !plan.steps.some((s) => s.id === a.stepId)),
  );
  const state = host.store.planState();
  const plans = state.plans.filter((p) => p.id !== plan.id);
  const activePlanId =
    state.activePlanId === plan.id ? (plans[0]?.id ?? null) : state.activePlanId;
  host.store.setPlanState({ plans, activePlanId });
}

// 1-based step number from the AI -> step id, in the active plan or the plan with id `planId`
export function stepIdFor(
  host: Host,
  n: unknown,
  planId?: string,
): string | undefined {
  const i = Number(n) - 1;
  return Number.isInteger(i) ? findPlan(host, planId)?.steps[i]?.id : undefined;
}

export function planMarkdown(
  plan: Plan,
  notes: Annotation[],
  folders: WorkspaceFolder[],
): string {
  const r = (p: string) => rel(folders, p);
  const lines = [
    `# ${plan.title}`,
    "",
    plan.summary.trim(),
    "",
    "## Steps",
    "",
  ];
  plan.steps.forEach((s, i) => {
    if (s.phase && s.phase !== plan.steps[i - 1]?.phase)
      lines.push(`## ${s.phase}`, "");
    lines.push(
      `### ${i + 1}. ${s.title}${s.optional ? " (optional)" : ""}${s.status === "done" ? " ✅" : ""}`,
      "",
    );
    if (s.goal) lines.push(`**Why:** ${s.goal}`, "");
    if (s.details) lines.push(s.details.trim(), "");
    if (s.files.length)
      lines.push(
        `**Files:** ${s.files.map((f) => "`" + r(f) + "`").join(", ")}`,
        "",
      );
    const mine = notes.filter(
      (a) => a.stepId === s.id && a.status !== "dismissed",
    );
    if (mine.length) {
      lines.push("**Where to change things:**", "");
      for (const n of mine)
        lines.push(`- \`${r(n.path)}:${n.startLine}\` — ${n.title}`);
      lines.push("");
    }
    if (s.verify) lines.push(`**Done when:** ${s.verify}`, "");
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

// Where "Export plan" writes it: PLAN-<slug>.md in the first folder.
export function planFilePath(plan: Plan, root: string): string {
  const slug =
    plan.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "plan";
  return `${root}/PLAN-${slug}.md`;
}

// The prompts behind the plan buttons, so both front ends ask the same thing.
export const planPrompts = {
  make: "Make a step-by-step plan for: ",
  explain: (i: number, s: PlanStep) =>
    `Explain step ${i + 1} ("${s.title}") of the plan in more detail.`,
  showMe: (i: number, s: PlanStep) =>
    `For step ${i + 1} ("${s.title}") of the plan, pin notes (annotate_code with step ${i + 1}) on the exact lines I need to change.`,
  check: (i: number, s: PlanStep) =>
    `I've done step ${i + 1} ("${s.title}"). Check my work against the plan, and if it's right, call complete_step with step ${i + 1}.`,
};
