// What other agents (Claude Code, OpenCode…) get from the extension's MCP server: plans and notes only.
// Those agents already have their own file, search and shell tools, so the tutor's file-editing and
// run tools stay out. Shared by the server (which runs the calls) and the stdio launcher (which lists them).
//
// Agents name the plan they mean with plan_id: a window can hold several plans (the user's own, the
// tutor's, other agents'), and the one open in the Plan view is whichever the user chose.
import { makeToolDefs } from "../../../src/core/tools/defs";
import type { ToolDef } from "../../../src/shared/types";

export const AGENT_TOOLS = [
  "create_plan",
  "get_plan",
  "complete_step",
  "annotate_code",
  "clear_notes",
] as const;

export const isAgentTool = (name: string): boolean =>
  (AGENT_TOOLS as readonly string[]).includes(name);

// Shown to the agent when it connects (Claude Code adds this to its system prompt).
export const INSTRUCTIONS =
  "AgentIDE shows plans in the user's VS Code. When the user asks for a plan, roadmap or step-by-step " +
  "breakdown of a coding task, make it with create_plan so it appears in VS Code's Plan view, then give " +
  "them a short summary in chat. Pass workspace on every call: the absolute path of the repository the " +
  "plan is for (your working directory, or another repository when you plan across several). Each one " +
  "goes to that repository's VS Code window, which is opened if needed. create_plan returns a plan_id: " +
  "pass it to get_plan, complete_step and annotate_code for that plan. " +
  "If a call says VS Code can't be reached, tell the user instead of working around it. " +
  "If you have the agentide-plans skill, read it before making a plan.";

type Schema = { properties: Record<string, unknown>; required?: string[] };

const planId = (description: string) => ({ type: "string", description });

const get_plan: ToolDef = {
  type: "function",
  function: {
    name: "get_plan",
    description:
      "Read a plan in the user's VS Code: every step's status (done or not), which step the user is on, its notes' locations, and the ids, titles and progress of the other plans in that window. Call it before making a plan for work that may already have one, and to see what the user has finished.",
    parameters: {
      type: "object",
      properties: {
        plan_id: planId(
          "Which plan to read. Omit it for the plan open in the Plan view (the list of other plans shows every id).",
        ),
      },
      required: [],
    },
  },
};

const create_plan = (core: ToolDef): ToolDef => {
  const p = core.function.parameters as Schema;
  return {
    type: "function",
    function: {
      name: "create_plan",
      description:
        "Create a step-by-step plan and show it in the user's VS Code (the Plan view in the AgentIDE sidebar), where they read it, step through it and see notes pinned on the code. Use it when the user asks for a plan; for several repositories, one plan per repository, each with its own workspace. Write the plan only: don't start implementing unless the user asks. Returns the plan's plan_id. The plan opens in the Plan view if the user has no other plan open there; otherwise it is saved in the Plan view's list. Afterwards you may pin notes on the exact lines of each step with annotate_code (plan_id, and step = the step's number).",
      parameters: {
        ...core.function.parameters,
        properties: {
          ...p.properties,
          replace: planId(
            "The plan_id of a plan to replace, when revising a plan you made earlier, instead of adding a new one. Its notes go too; its progress is lost.",
          ),
        },
      },
    },
  };
};

// Extra arguments for the core tools agents share with the tutor.
const extra: Partial<Record<(typeof AGENT_TOOLS)[number], { properties: Record<string, unknown>; required?: string[] }>> = {
  complete_step: {
    properties: { plan_id: planId("The plan the step is in (create_plan returned it; get_plan lists them).") },
    required: ["plan_id"],
  },
  annotate_code: {
    properties: {
      plan_id: planId("The plan the step belongs to. Needed with step; leave both out for a note on no plan."),
    },
  },
  clear_notes: {
    properties: {
      plan_id: planId(
        "Only clear this plan's notes. Without it, every open note in the window goes, the user's own included.",
      ),
    },
  },
};

// Any call says which project it is for, so it reaches that project's VS Code window.
const workspace = {
  type: "string",
  description:
    "Absolute path of the repository this call is for (your working directory, or another repository you are planning for). The call goes to the VS Code window that has it open, and VS Code opens it if no window has. Relative file paths are resolved against it.",
};

export function agentToolDefs(): ToolDef[] {
  const core = makeToolDefs();
  const find = (name: string) => core.find((t) => t.function.name === name)!;
  return AGENT_TOOLS.map((name): ToolDef => {
    const def =
      name === "get_plan"
        ? get_plan
        : name === "create_plan"
          ? create_plan(find(name))
          : find(name);
    const params = def.function.parameters as Schema;
    const more = extra[name];
    return {
      ...def,
      function: {
        ...def.function,
        parameters: {
          ...params,
          properties: { ...params.properties, ...more?.properties, workspace },
          required: [...(params.required ?? []), ...(more?.required ?? [])],
        },
      },
    };
  });
}
