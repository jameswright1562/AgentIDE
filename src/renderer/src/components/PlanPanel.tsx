import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  CircleDot,
  FileDown,
  ListChecks,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Fragment, useState } from "react";
import {
  activatePlan,
  deletePlan,
  exportPlan,
  finishAndNext,
  goToStep,
} from "../plan";
import { askTutor, focusChat } from "../ai/agent";
import { basename, rel, useStore } from "../store";

import Markdown from "./Markdown";

const PLAN_PROMPT = "Make a step-by-step plan for: ";

// Sidebar: the whole plan, every step and its status.
export default function PlanPanel() {
  const plan = useStore((s) => s.plan);
  const plans = useStore((s) => s.planState.plans);
  const notes = useStore((s) => s.annotations);
  const busy = useStore((s) => s.chatBusy);

  if (!plan)
    return (
      <div className="plan-panel">
        <div className="side-header">
          <span>Plan</span>
        </div>
        <div className="plan-empty">
          <ListChecks size={26} />
          <p>
            Ask the tutor for a plan and it will break the work into steps, pin
            notes on the code for each step, and guide you through them with{" "}
            <b>Back</b> and <b>Next</b>.
          </p>
          <button
            className="btn primary"
            onClick={() => focusChat(PLAN_PROMPT)}
          >
            <Sparkles size={14} /> Make a plan…
          </button>
          <div className="plan-examples">
            {[
              "Add a settings screen to this app",
              "Turn this file into a small to-do list app",
              "Add input validation with helpful error messages",
            ].map((ex) => (
              <button
                key={ex}
                disabled={busy}
                onClick={() => askTutor(PLAN_PROMPT + ex)}
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      </div>
    );

  const done = plan.steps.filter((s) => s.status === "done").length;
  return (
    <div className="plan-panel">
      <div className="side-header">
        <span title={plan.title}>Plan</span>
        <div className="side-actions">
          <button
            disabled={busy}
            title="Make another plan"
            onClick={() => focusChat(PLAN_PROMPT)}
          >
            <Sparkles size={14} />
          </button>
          <button
            title="Save the plan as a Markdown file in the project"
            onClick={exportPlan}
          >
            <FileDown size={14} />
          </button>
          <button
            disabled={busy}
            title="Delete this plan and its notes"
            onClick={() =>
              confirm(`Delete the plan “${plan.title}” and its notes?`) &&
              deletePlan()
            }
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
      <div className="plan-body">
        <label>
          Saved plans
          <select
            aria-label="Saved plans"
            value={plan.id}
            disabled={busy}
            onChange={(event) => activatePlan(event.target.value)}
            style={{ width: "100%", margin: "6px 0 12px" }}
          >
            {plans.map((saved) => (
              <option key={saved.id} value={saved.id}>
                {saved.title}
              </option>
            ))}
          </select>
        </label>
        <h3 className="plan-title">{plan.title}</h3>
        <div className="roadmap-progress">
          <div style={{ width: `${(done / plan.steps.length) * 100}%` }} />
        </div>
        <div className="plan-count">
          {done} of {plan.steps.length} steps done
        </div>
        {plan.summary && (
          <details className="plan-summary">
            <summary>Overview</summary>
            <Markdown text={plan.summary} />
          </details>
        )}
        <ol className="plan-steps">
          {plan.steps.map((s, i) => {
            const n = notes.filter(
              (a) => a.stepId === s.id && a.status === "open",
            ).length;
            const current = i === plan.current;
            const phase =
              s.phase && s.phase !== plan.steps[i - 1]?.phase ? s.phase : null;
            return (
              <Fragment key={s.id}>
                {phase && <li className="plan-phase">{phase}</li>}
                <li
                  className={
                    "plan-step" +
                    (current ? " current" : "") +
                    (s.status === "done" ? " done" : "")
                  }
                  onClick={() => goToStep(i)}
                >
                  {s.status === "done" ? (
                    <CheckCircle2 size={15} />
                  ) : current ? (
                    <CircleDot size={15} />
                  ) : (
                    <Circle size={15} />
                  )}
                  <div>
                    <b>
                      {i + 1}. {s.title}
                    </b>
                    {s.files.length > 0 && (
                      <span className="plan-files">
                        {s.files.map((f) => basename(f)).join(", ")}
                      </span>
                    )}
                    {n > 0 && (
                      <span className="plan-notes">
                        {n} note{n > 1 ? "s" : ""} on the code
                      </span>
                    )}
                    {s.optional && (
                      <span className="plan-optional">optional</span>
                    )}
                  </div>
                </li>
              </Fragment>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

// Above the editor: the current step, with Back / Next.
export function PlanGuide() {
  const plan = useStore((s) => s.plan);
  const busy = useStore((s) => s.chatBusy);
  const notes = useStore((s) => s.annotations);
  const [open, setOpen] = useState(true);
  if (!plan) return null;
  const step = plan.steps[plan.current];
  if (!step) return null;
  const i = plan.current;
  const last = i === plan.steps.length - 1;
  const stepNotes = notes.filter(
    (a) => a.stepId === step.id && a.status === "open",
  );
  return (
    <div className="plan-guide">
      <div className="plan-guide-top">
        <span className="plan-guide-badge">
          <ListChecks size={13} /> Step {i + 1} of {plan.steps.length}
        </span>
        <span className="plan-dots">
          {plan.steps.map((s, j) => (
            <i
              key={s.id}
              className={
                (s.status === "done" ? "done " : "") +
                (j === i ? "current" : "")
              }
              title={`${j + 1}. ${s.title}`}
              onClick={() => goToStep(j)}
            />
          ))}
        </span>
        {step.phase && <span className="plan-guide-phase">{step.phase}</span>}
        <b className="plan-guide-title">{step.title}</b>
        {step.optional && <span className="plan-optional">optional</span>}
        {step.status === "done" && (
          <span className="plan-guide-done">
            <Check size={12} /> done
          </span>
        )}
        <span className="plan-guide-spacer" />
        <button
          className="plan-guide-toggle"
          title={open ? "Hide details" : "Show details"}
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>
      {open && (
        <div className="plan-guide-body">
          {step.goal && <p className="plan-guide-goal">{step.goal}</p>}
          {step.details && <Markdown text={step.details} />}
          {step.files.length > 0 && (
            <div className="plan-guide-files">
              Files:{" "}
              {step.files.map((f) => (
                <code key={f}>{rel(f)}</code>
              ))}
            </div>
          )}
          {step.verify && (
            <div className="plan-guide-verify">
              <b>Done when:</b> {step.verify}
            </div>
          )}
          {stepNotes.length === 0 && (
            <div className="plan-guide-hint">
              No notes on the code for this step yet. Ask the tutor to point out
              where to start.
            </div>
          )}
        </div>
      )}
      <div className="plan-guide-actions">
        <button
          className="btn small"
          disabled={busy || i === 0}
          onClick={() => goToStep(i - 1)}
        >
          <ChevronLeft size={13} /> Back
        </button>
        <button
          className="btn small"
          disabled={busy}
          onClick={() =>
            askTutor(
              stepNotes.length
                ? `Explain step ${i + 1} ("${step.title}") of the plan in more detail.`
                : `For step ${i + 1} ("${step.title}") of the plan, pin notes (annotate_code with step ${i + 1}) on the exact lines I need to change.`,
            )
          }
        >
          <Sparkles size={13} />{" "}
          {stepNotes.length ? "Explain this step" : "Show me where"}
        </button>
        <button
          className="btn small"
          disabled={busy}
          onClick={() =>
            askTutor(
              `I've done step ${i + 1} ("${step.title}"). Check my work against the plan, and if it's right, call complete_step with step ${i + 1}.`,
            )
          }
        >
          <Check size={13} /> Check my work
        </button>
        <span className="plan-guide-spacer" />
        <button
          className="btn small primary"
          disabled={busy}
          onClick={finishAndNext}
        >
          {last ? (
            <>
              <Check size={13} /> Finish
            </>
          ) : (
            <>
              Done — next step <ChevronRight size={13} />
            </>
          )}
        </button>
      </div>
    </div>
  );
}
