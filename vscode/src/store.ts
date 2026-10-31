// Where the extension keeps the tutor's notes and plan: in memory, saved per workspace
// (workspaceState) so they survive reloads, like the app's per-workspace saved state.
import * as vscode from "vscode";

import type { Annotation, Plan, PlanState } from "../../src/core/types";

import type { TutorStore } from "../../src/core/host";

const NOTES = "agentide.notes";
const PLAN = "agentide.plan";
const PLANS = "agentide.plans";

export class ExtStore implements TutorStore {
  private _notes: Annotation[] = [];
  private _plans: PlanState = { plans: [], activePlanId: null };
  readonly onNotes = new vscode.EventEmitter<void>();
  readonly onPlan = new vscode.EventEmitter<void>();

  constructor(private state: vscode.Memento) {
    this._notes = state
      .get<Annotation[]>(NOTES, [])
      .filter((n) => n.status === "open");
    const saved = state.get<PlanState>(PLANS);
    const legacy =
      saved === undefined ? state.get<Plan | null>(PLAN, null) : null;
    this._plans = saved ?? {
      plans: legacy ? [legacy] : [],
      activePlanId: legacy?.id ?? null,
    };
    if (saved === undefined) void state.update(PLANS, this._plans);
  }

  notes = (): Annotation[] => this._notes;
  planState = (): PlanState => this._plans;
  plan = (): Plan | null =>
    this._plans.plans.find((p) => p.id === this._plans.activePlanId) ?? null;

  setNotes(notes: Annotation[]): void {
    this._notes = notes;
    // dismissed and applied notes are history: don't keep them
    void this.state.update(
      NOTES,
      notes.filter((n) => n.status === "open"),
    );
    this.onNotes.fire();
  }

  setPlan(plan: Plan | null): void {
    const previous = this._plans.plans;
    const plans = !plan
      ? []
      : previous.some((p) => p.id === plan.id)
        ? previous.map((p) => (p.id === plan.id ? plan : p))
        : [...previous, plan];
    this.setPlanState({ plans, activePlanId: plan?.id ?? null });
  }

  setPlanState(state: PlanState): void {
    this._plans = state;
    void this.state.update(PLANS, state);
    this.onPlan.fire();
    this.onNotes.fire(); // which notes show depends on the current step
  }
}
