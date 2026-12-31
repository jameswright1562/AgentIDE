// Types the tutor's logic shares with both front ends (the Electron app and the VS Code extension).
// The app's store re-exports these, so existing imports keep working.
import type { ChatMessage } from "../shared/types";

export type NoteKind =
  | "change"
  | "hint"
  | "explain"
  | "warning"
  | "praise"
  | "edit";

// A tutor note pinned to lines in a file.
export interface Annotation {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  kind: NoteKind;
  title: string;
  message: string;
  suggestion?: string;
  status: "open" | "applied" | "dismissed";
  collapsed: boolean;
  revealed: boolean; // solution shown (hints-first learning mode hides it)
  hints?: string[]; // a ladder of hints, gentle first, shown one at a time before the solution
  hintsShown?: number; // how many of them the user has opened
  createdAt: number;
  stepId?: string; // belongs to a plan step: only shown while that step is current
}

// A guided plan: the tutor breaks a task into steps and pins notes for each step on the code.
export interface PlanStep {
  id: string;
  title: string;
  goal: string; // why this step matters
  details: string; // Markdown: what to do
  files: string[]; // absolute paths this step touches
  verify?: string; // how to tell it worked
  phase?: string; // e.g. "Phase 1: conditional steps"; steps are still numbered 1..n across phases
  optional?: boolean; // nice to have, or waiting on a decision
  status: "todo" | "done";
}

export interface Plan {
  id: string;
  title: string;
  summary: string; // Markdown: context and approach
  steps: PlanStep[];
  current: number; // index into steps
  createdAt: number;
}

export interface PlanState {
  plans: Plan[];
  activePlanId: string | null;
}

export type Decision = "approved" | "session" | "denied";

export type ChatEntry =
  | { id: string; role: "user"; content: string; context?: string }
  | { id: string; role: "assistant"; content: string; streaming?: boolean }
  | {
      id: string;
      role: "tool";
      name: string;
      label: string;
      ok: boolean;
      path?: string;
      line?: number;
    }
  | { id: string; role: "error"; content: string }
  // the AI wants to run code or edit a file and is waiting for the user's OK
  | {
      id: string;
      role: "confirm";
      tool: "run_file" | "edit_file" | "run_command" | "mcp";
      title: string;
      command?: string;
      cwd?: string; // run_command: where it runs
      reason?: string; // run_command: why the AI wants it; mcp: what the tool does
      before?: string;
      after?: string;
      lang?: string;
      path?: string; // edit_file: the file and the lines it replaces (end < start inserts), for a diff view
      startLine?: number;
      endLine?: number;
      status: "pending" | "approved" | "session" | "denied";
    }
  // the AI asked a question (ask_user) and is waiting for the user's answer
  | {
      id: string;
      role: "question";
      question: string;
      options?: string[];
      status: "pending" | "answered";
      answer?: string;
    }
  // the reply stopped at the token limit, or the turn at the limit on tool rounds ("steps")
  | {
      id: string;
      role: "notice";
      content: string;
      action?: "continue";
      limit?: "tokens" | "steps";
    };

export interface ChatMeta {
  id: string;
  title: string;
  updatedAt: number;
}

// Token use of a chat's latest answer (the usage ring in the extension's chat header).
export interface ChatUsage {
  used: number; // input + output tokens: roughly what the context holds now
  input: number; // prompt tokens (includes `cached`)
  output: number;
  cached: number; // part of the prompt served from the provider's cache
  window?: number; // the model's context size, when the provider says
  model: string;
  total?: { input: number; output: number; cost?: number }; // everything this chat has used so far
}

export interface ChatSession extends ChatMeta {
  createdAt: number;
  entries: ChatEntry[];
  history: ChatMessage[];
  usage?: ChatUsage;
}

// Something the tutor remembers between chats (see memory.ts).
export type MemoryScope = "user" | "project";
export interface Memory {
  id: string;
  text: string;
  scope: MemoryScope; // about the user (every project), or about this project
  createdAt: number;
  updatedAt?: number;
}

export interface WorkspaceFolder {
  path: string;
  name: string; // shown in the Explorer and used as the path prefix when there are several
}

export interface StepInput {
  title: string;
  goal?: string;
  details?: string;
  files?: string[];
  verify?: string;
  phase?: string;
  optional?: boolean;
}

export interface ToolOutcome {
  result: string;
  label: string;
  ok: boolean;
  path?: string;
  line?: number;
  planId?: string; // create_plan: the plan it made
}

export const uid = (): string => Math.random().toString(36).slice(2, 10);
