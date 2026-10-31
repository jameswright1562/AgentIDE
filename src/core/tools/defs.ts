// The tool definitions the model sees: names, descriptions and argument schemas.
import type { ToolDef } from "../../shared/types";
import { MAX_MEMORY } from "../memory";

const fn = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): ToolDef => ({
  type: "function",
  function: {
    name,
    description,
    parameters: { type: "object", properties, required },
  },
});

const str = (description: string) => ({ type: "string", description });
const int = (description: string) => ({ type: "integer", description });

// `ios`: the host can build and launch Xcode projects, which changes what run_file does.
// `commands`: the host can run shell commands (run_command).
export function makeToolDefs(
  opts: {
    ios?: boolean;
    commands?: boolean;
    delegate?: boolean;
    memory?: boolean;
  } = {},
): ToolDef[] {
  const defs = [
    fn(
      "open_file",
      "Switch the user's editor to a file, optionally scrolling to a line.",
      {
        path: str("Path relative to the workspace"),
        line: int("Line to reveal"),
      },
      ["path"],
    ),
    fn(
      "read_file",
      "Read a file with line numbers. Use before annotating a file that is not the active one.",
      {
        path: str("Path relative to the workspace"),
        start_line: int("First line (optional)"),
        end_line: int("Last line (optional)"),
      },
      ["path"],
    ),
    fn("list_files", "List all files in the workspace.", {}),
    fn(
      "search_code",
      "Search all workspace files for text. Returns matching lines.",
      { query: str("Text to find") },
      ["query"],
    ),
    fn(
      "annotate_code",
      "Pin a tutor note to specific lines. Opens the file in the user's editor and shows an inline card under the code. Use this to show the user exactly where and what to change.",
      {
        path: str("File path relative to the workspace"),
        start_line: int("First line the note refers to (1-based)"),
        end_line: int("Last line the note refers to (defaults to start_line)"),
        kind: {
          type: "string",
          enum: ["change", "hint", "explain", "warning", "praise"],
          description:
            "change = user should edit this; hint = nudge; explain = teaching; warning = bug/pitfall; praise = well done",
        },
        title: str("Short title, max ~8 words"),
        message: str(
          "Markdown explanation shown in the card. Explain the concept and why.",
        ),
        suggestion: str(
          "Optional complete replacement text for lines start_line..end_line, with indentation",
        ),
        hints: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional hint ladder, 1-3 hints from a gentle nudge to nearly the answer. The user opens them one at a time before seeing the suggestion.",
        },
        step: int(
          "When a plan exists: the plan step number (1-based) this note belongs to. It is only shown while the user is on that step.",
        ),
      },
      ["path", "start_line", "kind", "title", "message"],
    ),
    fn(
      "create_plan",
      "Create a step-by-step plan the user works through in the editor (Back / Next). Use for multi-step tasks or when the user asks for a plan. Afterwards, attach notes to each step with annotate_code (step = number) on the exact lines to change, and create_file for any new files the plan needs (with TODO comments, not the finished code). Do not implement the steps yourself.",
      {
        title: str("Short plan title"),
        summary: str(
          'Markdown with sections: "## What we\'re building" (the goal, in plain words; a small table if it helps), "## Why this order" (dependencies), "## Open questions" (decisions needed), "## Out of scope" (later work). Explain any jargon.',
        ),
        steps: {
          type: "array",
          description:
            "Ordered steps, small enough to finish one at a time (usually 3-10)",
          items: {
            type: "object",
            properties: {
              title: str(
                'Imperative title, e.g. "Add the onboarding state enum"',
              ),
              goal: str("One sentence: why this step matters"),
              details: str(
                "Markdown: exactly what to do, naming files, types and functions",
              ),
              files: {
                type: "array",
                items: { type: "string" },
                description:
                  "Files this step touches (relative paths; may include files to create)",
              },
              verify: str(
                '"Done when…": a concrete check, e.g. "Build succeeds and the welcome screen shows", or the tests to add and run',
              ),
              phase: str(
                'Optional phase heading this step belongs to, e.g. "Phase 1: data model". Number steps straight through across phases.',
              ),
              optional: {
                type: "boolean",
                description:
                  "True if the step is nice-to-have or waits on a decision",
              },
            },
            required: ["title", "details"],
          },
        },
      },
      ["title", "summary", "steps"],
    ),
    fn(
      "complete_step",
      'Mark a plan step as done, only after checking that the code in the file meets the step\'s "done when" check.',
      { step: int("Step number (1-based)") },
      ["step"],
    ),
    fn("clear_notes", "Remove open tutor notes, from one file or everywhere.", {
      path: str("Optional file path; omit for all files"),
    }),
    fn(
      "create_file",
      "Create a new file (e.g. the next lesson or an exercise) and open it. Fails if it already exists.",
      {
        path: str("Path relative to the workspace"),
        content: str("Full file contents"),
      },
      ["path", "content"],
    ),
    fn(
      "edit_file",
      "Replace lines in a file directly (undoable with ⌘Z). Only when the user asks you to make the change. Re-read the range with read_file right before editing and pass its exact text as old_text; the edit is refused if the file has changed. For several edits in one file, go bottom to top so line numbers stay valid.",
      {
        path: str("Path relative to the workspace"),
        start_line: int("First line to replace"),
        end_line: int(
          "Last line to replace (inclusive). Use start_line - 1 to insert before start_line.",
        ),
        old_text: str(
          "Exact current text of lines start_line..end_line (empty string when inserting)",
        ),
        new_text: str("Replacement text"),
      },
      ["path", "start_line", "end_line", "old_text", "new_text"],
    ),
    fn(
      "run_file",
      "Save and run a file, returning its output and exit code (60s limit)." +
        (opts.ios
          ? " In an iOS project (Xcode project in the folder) this instead builds the whole app and launches it in the Simulator, whatever the path, and returns the build errors or the first console output."
          : ""),
      { path: str("Path; defaults to the active file") },
    ),
    fn(
      "record_concept",
      "Record that the user has learned a concept, for their progress tracker.",
      {
        name: str('Concept name, e.g. "Optionals and if-let"'),
        summary: str("One-sentence summary in plain words"),
        confidence: int("How well they seem to know it, 1-5"),
      },
      ["name", "summary"],
    ),
    fn(
      "ask_user",
      "Ask the user a question and wait for their answer before continuing. Use it when the request is ambiguous or you need a decision only they can make. Give 2-4 short options when you can; the user can also type their own answer.",
      {
        question: str("The question, one or two sentences"),
        options: {
          type: "array",
          items: { type: "string" },
          description: "Optional short answer choices shown as buttons",
        },
      },
      ["question"],
    ),
  ];
  if (opts.commands)
    defs.push(
      fn(
        "run_command",
        "Run a shell command in a workspace folder and get its output and exit code (2-minute limit), e.g. `git status`, `git log --oneline -5`, `gh pr view 123`, `npm test`. The user sees the exact command on an OK card and must approve it every time. Prefer read-only commands. Never commit, push, switch branches, stash, reset or delete unless the user asked for exactly that. Don't start servers or anything that never exits.",
        {
          command: str("The command, as you would type it in zsh"),
          cwd: str(
            "Where to run it: a workspace folder name or a path inside one; defaults to the first folder",
          ),
          reason: str("One short sentence for the user saying why"),
        },
        ["command"],
      ),
    );
  if (opts.memory)
    defs.push(
      fn(
        "remember",
        "Save something to remember in later chats: a preference, a goal, how the project works, or a concept the user finds hard. Keep it to one short sentence. Never store secrets or personal data.",
        {
          text: str(`What to remember, one sentence (max ${MAX_MEMORY} characters)`),
          scope: {
            type: "string",
            enum: ["user", "project"],
            description:
              '"user" for things about the user (all projects), "project" for this codebase',
          },
          replaces: str(
            "Optional id of an existing memory this corrects or updates",
          ),
        },
        ["text"],
      ),
      fn(
        "forget",
        "Delete a memory that is wrong or no longer true.",
        { id: str("The memory's id, from the list in your instructions") },
        ["id"],
      ),
    );
  if (opts.delegate)
    defs.push(
      fn(
        "delegate",
        "Hand a read-only research task to a helper with its own short conversation, and get back only its summary. Use it when you would otherwise read many files or search widely (where is X used, how does Y work across files) so your own context stays small. The helper can only read: it cannot edit, run anything or ask the user, and it cannot delegate further. Give it a self-contained task.",
        {
          task: str(
            "What to find out, with enough detail to work without this conversation",
          ),
        },
        ["task"],
      ),
    );
  return defs;
}

export const toolDefs: ToolDef[] = makeToolDefs({ ios: true, commands: true });
