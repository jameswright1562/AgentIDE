// What other agents (Claude Code, OpenCode…) get from the extension's MCP server: plans and notes only.
// Those agents already have their own file, search and shell tools, so the tutor's file-editing and
// run tools stay out. Shared by the server (which runs the calls) and the stdio launcher (which lists them).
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
  "them a short summary in chat. get_plan shows the current plan and what the user has finished; " +
  "complete_step ticks a step off. Pass workspace (your current working directory) on every call. " +
  "If a call says VS Code can't be reached, tell the user instead of working around it. " +
  "If you have the agentide-plans skill, read it before making a plan.";

const get_plan: ToolDef = {
  type: "function",
  function: {
    name: "get_plan",
    description:
      "Read the plans in the user's VS Code: the active plan with every step's status (done or not), which step the user is on, its notes' locations, and the titles of any other plans. Call it before making a plan for work that may already have one, and to see what the user has finished.",
    parameters: { type: "object", properties: {}, required: [] },
  },
};

const create_plan = (core: ToolDef): ToolDef => {
  const p = core.function.parameters as { properties: Record<string, unknown> };
  return {
    type: "function",
    function: {
      name: "create_plan",
      description:
        "Create a step-by-step plan and show it in the user's VS Code (the Plan view in the AgentIDE sidebar), where they read it, step through it and see notes pinned on the code. Use it when the user asks for a plan. Write the plan only: don't start implementing unless the user asks. Afterwards you may pin notes on the exact lines of each step with annotate_code (step = the step's number).",
      parameters: {
        ...core.function.parameters,
        properties: {
          ...p.properties,
          replace: {
            type: "boolean",
            description:
              "true to replace the active plan (when revising the plan you made earlier) instead of adding a new one. Its notes go too; its progress is lost.",
          },
        },
      },
    },
  };
};

// Any call can say which project it is for, so it reaches the right VS Code window when several are open.
const workspace = {
  type: "string",
  description:
    "Absolute path of the project you are working in (your current working directory). Needed to reach the right VS Code window when several are open.",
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
    const params = def.function.parameters as {
      properties: Record<string, unknown>;
    };
    return {
      ...def,
      function: {
        ...def.function,
        parameters: {
          ...params,
          properties: { ...params.properties, workspace },
        },
      },
    };
  });
}
