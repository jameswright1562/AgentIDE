// Tools the tutor can call. They act on the real editor through the Host: switching files,
// pinning notes to lines, creating lesson files, running code.
import type { ToolDef } from "../shared/types";
import { numbered, fileList } from "./context";
import type { Host } from "./host";
import { NOTE_KINDS, addAnnotation, clearNotes } from "./notes";
import { folderOf, rel, resolvePath } from "./paths";
import { createPlan, currentStep, setStepStatus, stepIdFor } from "./plan";
import { MAX_MEMORY, forget, remember } from "./memory";
import {
  uid,
  type NoteKind,
  type ToolOutcome,
  type WorkspaceFolder,
} from "./types";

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

// edit_file's lines, as both the OK card and the edit read them: end_line below start_line (or
// missing) inserts before start_line, and `end` is then start - 1.
export function editRange(a: { start_line?: unknown; end_line?: unknown }): {
  start: number;
  end: number;
  insert: boolean;
} {
  const start = Math.max(1, Number(a.start_line) || 1);
  const end = Number(a.end_line);
  const insert = !(end >= start);
  return { start, end: insert ? start - 1 : end, insert };
}

// run_command's folder: a workspace folder name or a path inside the workspace (default: the first folder).
export function commandDir(
  folders: WorkspaceFolder[],
  cwd: unknown,
): string | null {
  if (!cwd) return folders[0]?.path ?? null;
  const p = resolvePath(folders, String(cwd));
  return folderOf(folders, p) ? p : null;
}

export async function runTool(
  host: Host,
  name: string,
  rawArgs: string,
): Promise<ToolOutcome> {
  // a connected MCP server's tool (Figma, Jira…)
  if (host.mcp?.owns(name)) {
    const d = host.mcp.describe(name);
    const out = await host.mcp.call(name, rawArgs);
    return {
      ok: out.ok,
      label: `${d?.server ?? "MCP"}: ${d?.title ?? name}${out.ok ? "" : " failed"}`,
      result: out.text,
    };
  }
  let a: any = {};
  try {
    a = rawArgs ? JSON.parse(rawArgs) : {};
  } catch {
    return {
      ok: false,
      label: `${name}: bad arguments`,
      result: "Error: arguments were not valid JSON.",
    };
  }
  const folders = host.folders();
  const r = (p: string) => rel(folders, p);
  const path = a.path
    ? resolvePath(folders, String(a.path))
    : host.activePath() || "";
  try {
    switch (name) {
      case "open_file": {
        if (!(await host.exists(path)))
          return {
            ok: false,
            label: `Couldn't find ${a.path}`,
            result: `Error: ${a.path} does not exist.`,
          };
        if (!(await host.openFile(path, { line: a.line, focus: false })))
          return {
            ok: false,
            label: `Couldn't open ${r(path)}`,
            result: `Error: ${a.path} exists but couldn't be opened in the editor (a folder, or not a text file).`,
          };
        return {
          ok: true,
          label: `Opened ${r(path)}${a.line ? ":" + a.line : ""}`,
          result: "Opened.",
          path,
          line: a.line,
        };
      }
      case "read_file": {
        const text = await host.readText(path);
        const lines = text.split("\n");
        const s = Math.max(1, a.start_line || 1);
        const e = Math.min(lines.length, a.end_line || lines.length);
        return {
          ok: true,
          label: `Read ${r(path)}`,
          result: numbered(lines.slice(s - 1, e).join("\n"), s),
          path,
        };
      }
      case "list_files": {
        const files = await fileList(host);
        return {
          ok: true,
          label: "Listed files",
          result: files.join("\n") || "(empty)",
        };
      }
      case "search_code": {
        const hits = folders.length ? await host.search(String(a.query)) : [];
        return {
          ok: true,
          label: `Searched for “${a.query}”`,
          result:
            hits
              .slice(0, 80)
              .map((h) => `${r(h.path)}:${h.line}: ${h.text.trim()}`)
              .join("\n") || "No matches.",
        };
      }
      case "annotate_code": {
        if (!(await host.exists(path)))
          return {
            ok: false,
            label: `Couldn't find ${a.path}`,
            result: `Error: ${a.path} does not exist.`,
          };
        // lineCount loads the file without showing it: a note for a later step mustn't switch files
        const count = await host.lineCount(path);
        const start = Math.max(1, Math.min(count, Number(a.start_line) || 1));
        const end = Math.max(
          start,
          Math.min(count, Number(a.end_line) || start),
        );
        const kind: NoteKind = NOTE_KINDS.includes(a.kind) ? a.kind : "hint";
        const stepId =
          a.step !== undefined ? stepIdFor(host, a.step) : undefined;
        addAnnotation(host.store, {
          path,
          startLine: start,
          endLine: end,
          kind,
          title: a.title || "Note",
          message: a.message || "",
          suggestion: a.suggestion ?? undefined,
          hints: Array.isArray(a.hints)
            ? a.hints.map((h: unknown) => String(h).trim()).filter(Boolean).slice(0, 3)
            : undefined,
          stepId,
        });
        // notes for a later step are saved quietly; don't pull the user away from the step they're on
        if (!stepId || stepId === currentStep(host)?.id)
          await host.openFile(path, {
            line: start,
            endLine: end + 8,
            focus: false,
          });
        if (stepId && stepId !== currentStep(host)?.id)
          return {
            ok: true,
            label: `Note for step ${a.step} on ${r(path)}:${start} — ${a.title || "note"}`,
            result: `Saved for step ${a.step}; it appears when the user reaches that step.`,
            path,
            line: start,
          };
        return {
          ok: true,
          label: `Note on ${r(path)}:${start}${end > start ? "-" + end : ""} — ${a.title || "note"}`,
          result: `Note shown on lines ${start}-${end}.`,
          path,
          line: start,
        };
      }
      case "create_plan": {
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
      }
      case "complete_step": {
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
      }
      case "clear_notes": {
        const n = clearNotes(host.store, a.path ? path : undefined);
        return {
          ok: true,
          label: `Cleared ${n} note${n === 1 ? "" : "s"}`,
          result: `Cleared ${n}.`,
        };
      }
      case "create_file": {
        if (!folders.length)
          return {
            ok: false,
            label: "No folder open",
            result:
              "Error: no folder is open. Ask the user to open or create a project.",
          };
        if (await host.exists(path))
          return {
            ok: false,
            label: `${a.path} already exists`,
            result: "Error: file exists. Choose another name or use edit_file.",
          };
        await host.createFile(path, String(a.content ?? ""));
        await host.openFile(path, { line: 1, focus: false });
        return {
          ok: true,
          label: `Created ${r(path)}`,
          result: "Created and opened.",
          path,
          line: 1,
        };
      }
      case "edit_file": {
        if (!(await host.exists(path)))
          return {
            ok: false,
            label: `Couldn't find ${a.path}`,
            result: `Error: ${a.path} does not exist.`,
          };
        if (a.old_text === undefined)
          return {
            ok: false,
            label: "edit_file: old_text missing",
            result:
              "Error: old_text is required. read_file the range, then pass its exact text (empty string when inserting).",
          };
        const range = editRange(a);
        let s = range.start;
        let e = range.end;
        const { insert } = range;
        const lines = (await host.readText(path)).split("\n");
        // Line numbers past the end would reach the editor as out-of-range positions, which it clamps
        // onto the last line (gluing text onto it, or overwriting it).
        if (s > lines.length + (insert ? 1 : 0))
          return {
            ok: false,
            label: `Edit refused: ${r(path)} has ${lines.length} lines`,
            result: `Error: start_line ${s} is past the end of the file, which has ${lines.length} lines. Nothing was edited. To add lines at the end, insert before line ${lines.length + 1} (start_line ${lines.length + 1}, end_line ${lines.length}).`,
            path,
          };
        if (!insert) e = Math.min(e, lines.length);
        const current = insert ? "" : lines.slice(s - 1, e).join("\n");
        const norm = (t: string) =>
          t
            .split("\n")
            .map((l) => l.trimEnd())
            .join("\n")
            .trimEnd();
        if (norm(current) !== norm(String(a.old_text))) {
          const from = Math.max(1, s - 3);
          const to = Math.min(lines.length, (insert ? s : e) + 3);
          return {
            ok: false,
            label: `Edit refused: ${r(path)} changed (lines ${s}-${insert ? s : e})`,
            result: `Error: file changed. Nothing was edited. Lines ${from}-${to} now read:\n${numbered(lines.slice(from - 1, to).join("\n"), from)}\nRetry with the correct line numbers and old_text.`,
            path,
            line: s,
          };
        }
        let newText = String(a.new_text ?? "");
        // Appending after the last line: the editor has no line there to insert before.
        if (insert && s === lines.length + 1) {
          if (lines[lines.length - 1] === "") {
            // ends with a newline: insert before the empty last line
            s = lines.length;
            e = s - 1;
          } else {
            // no final newline: rewrite the last line with the new text after it
            newText = `${lines[lines.length - 1]}\n${newText.replace(/\n$/, "")}`;
            s = e = lines.length;
          }
        }
        await host.openFile(path, { focus: false });
        const after = await host.replaceLines(path, s, e, newText);
        await host.openFile(path, { line: s, focus: false });
        // only a small window around the change, to keep the model's context small
        const all = after.split("\n");
        const added = String(a.new_text ?? "").split("\n").length;
        const from = Math.max(1, s - 5);
        const to = Math.min(all.length, s + added - 1 + 5);
        return {
          ok: true,
          label: `Edited ${r(path)}:${s}`,
          result: `Done. Lines ${from}-${to} now:\n${numbered(all.slice(from - 1, to).join("\n"), from)}`,
          path,
          line: s,
        };
      }
      case "run_command": {
        const dir = commandDir(host.folders(), a.cwd);
        if (!host.runCommand)
          return {
            ok: false,
            label: "run_command is not available here",
            result: "Error: this editor cannot run commands.",
          };
        if (!dir)
          return {
            ok: false,
            label: "run_command: folder not in the workspace",
            result:
              "Error: cwd must be a workspace folder or a path inside one.",
          };
        // the shell would otherwise run the command wherever its terminal happens to be
        if (!(await host.exists(dir)))
          return {
            ok: false,
            label: `run_command: ${r(dir)} doesn't exist`,
            result: `Error: the folder ${r(dir)} does not exist, so nothing was run. Check the path with list_files.`,
          };
        const cmd = String(a.command);
        const out = await host.runCommand(cmd, dir);
        const short = cmd.length > 60 ? cmd.slice(0, 57) + "…" : cmd;
        return {
          ok: out.code === 0,
          label: `Ran ${short} → exit ${out.code ?? "?"}`,
          result: `Exit code: ${out.code}\n${out.output.slice(-12000)}`,
        };
      }
      case "run_file": {
        const out = await host.run(path);
        if (out.ios && out.launched)
          return {
            ok: true,
            label: "Built and launched the app in the Simulator",
            result: `Built and launched; the app is still running in the Simulator. Console output so far:\n${out.output.slice(-6000)}`,
            path,
          };
        if (out.ios)
          return {
            ok: out.code === 0,
            label: `Build and run → exit ${out.code ?? "?"}`,
            result: `Exit code: ${out.code}\n${out.output.slice(-6000)}`,
            path,
          };
        return {
          ok: out.code === 0,
          label: `Ran ${r(path)} → exit ${out.code ?? "?"}`,
          result: `Exit code: ${out.code}\n${out.output.slice(-6000)}`,
          path,
        };
      }
      case "remember": {
        if (!host.memory)
          return {
            ok: false,
            label: "Memory is off",
            result: "Error: memory is not available here.",
          };
        const text = String(a.text ?? "").trim();
        if (!text)
          return {
            ok: false,
            label: "remember: nothing to save",
            result: "Error: text is required.",
          };
        const m = await remember(
          host,
          text,
          a.scope === "user" || a.scope === "project" ? a.scope : undefined,
          a.replaces ? String(a.replaces) : undefined,
        );
        return {
          ok: true,
          label: `Remembered: ${m.text.length > 60 ? m.text.slice(0, 57) + "…" : m.text}`,
          result: `Saved as ${m.id} (${m.scope}).`,
        };
      }
      case "forget": {
        const gone = host.memory ? await forget(host, String(a.id ?? "")) : null;
        return gone
          ? { ok: true, label: `Forgot: ${gone.text.slice(0, 60)}`, result: "Deleted." }
          : {
              ok: false,
              label: "No such memory",
              result: "Error: no memory with that id.",
            };
      }
      case "record_concept": {
        const s = host.settings();
        const found = s.concepts.find(
          (c) => c.name.toLowerCase() === String(a.name).toLowerCase(),
        );
        const concept = {
          id: found?.id || uid(),
          name: String(a.name),
          summary: String(a.summary || ""),
          language: s.learning.language,
          learnedAt: Date.now(),
          confidence: Math.max(1, Math.min(5, Number(a.confidence) || 3)),
        };
        await host.saveConcepts([
          ...s.concepts.filter((c) => c.id !== concept.id),
          concept,
        ]);
        return {
          ok: true,
          label: `Learned: ${concept.name}`,
          result: "Recorded.",
        };
      }
    }
    return {
      ok: false,
      label: `Unknown tool ${name}`,
      result: `Error: unknown tool ${name}`,
    };
  } catch (e) {
    // not every rejection is an Error (some editor APIs reject with a string)
    const msg = String((e as Error)?.message ?? e).replace(
      /^Error invoking remote method '[^']+': (Error: )?/,
      "",
    );
    return { ok: false, label: `${name} failed`, result: `Error: ${msg}` };
  }
}

// Fallback for models without tool calling: <note ...>...</note> tags in the reply.
export function extractNoteTags(text: string): {
  clean: string;
  notes: { attrs: Record<string, string>; body: string }[];
} {
  const notes: { attrs: Record<string, string>; body: string }[] = [];
  const clean = text.replace(
    /<note\s+([^>]*)>([\s\S]*?)<\/note>/g,
    (_m, attrs: string, body: string) => {
      const a: Record<string, string> = {};
      for (const [, k, v] of attrs.matchAll(/(\w+)="([^"]*)"/g)) a[k] = v;
      notes.push({ attrs: a, body });
      return "";
    },
  );
  return { clean: clean.trim(), notes };
}
