import { dirname, folderOf, rel, resolvePath } from "./paths";

// Builds the system prompt: who the tutor is, how to use its tools, and a live
// snapshot of the workspace (open file with line numbers, cursor, run output...).
import type { Host } from "./host";
import { openNotes } from "./notes";
import { memoryPrompt } from "./memory";

export function numbered(text: string, start = 1): string {
  const lines = text.split("\n");
  const w = String(start + lines.length - 1).length;
  return lines
    .map((l, i) => `${String(start + i).padStart(w)}| ${l}`)
    .join("\n");
}

let fileListCache: { key: string; at: number; files: string[] } | null = null;
export async function fileList(host: Host): Promise<string[]> {
  const key = host.key();
  if (!key) return [];
  if (
    fileListCache &&
    fileListCache.key === key &&
    Date.now() - fileListCache.at < 5000
  )
    return fileListCache.files;
  const files = await host.listFiles();
  fileListCache = { key, at: Date.now(), files };
  return files;
}

export const STYLE = {
  hints:
    'Be Socratic. Never write the full solution in chat unprompted. Point to the exact line with a note, explain the concept, and give a hint or a guiding question. Give the note a ladder of 1-3 `hints`, from a gentle nudge to nearly the answer; the user opens them one at a time. Put a reference solution in `suggestion` only when it helps; the IDE hides it until every hint is open and the user asks to see it.',
  balanced:
    "Explain the why, then show the minimal change. Use notes with a `suggestion` so the learner can apply it with one click after reading the explanation.",
  direct:
    "Be concise and practical. Show the fix directly via notes with `suggestion`, with a short explanation.",
};

// The repos' own instructions, as Claude Code and Codex read them: each folder's top-level
// CLAUDE.md / AGENTS.md always, and nested ones for the folders you're working in. Plus AgentIDE's
// own rules file, .agentide/rules.md (e.g. "use SwiftUI, avoid force-unwraps").
const TOP_LEVEL = [".agentide/rules.md", "CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md"];
const NESTED = ["CLAUDE.md", "AGENTS.md"];
const PER_FILE = 24000;
const BUDGET = 60000;

export async function repoInstructions(
  host: Host,
): Promise<{ text: string; others: string[] }> {
  const folders = host.folders();
  const wanted: string[] = [];
  for (const f of folders)
    for (const n of TOP_LEVEL) wanted.push(`${f.path}/${n}`);
  for (const p of [host.activePath(), ...host.openTabs()]) {
    const f = p && folderOf(folders, p);
    if (!p || !f) continue;
    for (let dir = dirname(p); dir.startsWith(f.path + "/"); dir = dirname(dir))
      for (const n of NESTED) wanted.push(`${dir}/${n}`);
  }
  const parts: string[] = [];
  const used = new Set<string>();
  let budget = BUDGET;
  for (const path of [...new Set(wanted)]) {
    if (budget <= 0 || !(await host.exists(path))) continue;
    let text = "";
    try {
      text = (await host.readText(path)).trim();
    } catch {
      continue;
    }
    const cut = Math.min(PER_FILE, budget);
    parts.push(
      `### ${rel(folders, path)}\n${text.length > cut ? text.slice(0, cut) + "\n…(cut; read_file for the rest)" : text}`,
    );
    used.add(path);
    budget -= Math.min(text.length, cut);
  }
  const others = (await fileList(host)).filter(
    (f) =>
      /(^|\/)(CLAUDE|AGENTS)\.md$/.test(f) &&
      !used.has(resolvePath(folders, f)),
  );
  return { text: parts.join("\n\n"), others };
}

export async function systemPrompt(
  host: Host,
  useTools: boolean,
): Promise<string> {
  const s = host.settings();
  const L = s.learning;
  const folders = host.folders();
  const r = (p: string) => rel(folders, p);
  const ed = host.editor();
  const parts: string[] = [];

  parts.push(
    `You are the AI pair-programmer and coding tutor built into ${host.product}. You can see the user's workspace and act inside the editor with tools.`,
  );

  if (L.enabled) {
    parts.push(`## Learning mode (ON)
The user is learning **${L.language}**. Background: ${L.background || "not stated"}. Goal: ${L.goal || "not stated"}.
Teaching style: ${STYLE[L.strictness]}
- When the user asks how to do something or why code is wrong, open the relevant file and attach a note (annotate_code) to the exact lines they should change, rather than dumping code in chat. Then reply in chat with a short summary that refers to the notes.
- Relate new ideas to languages they already know when useful. Introduce one concept at a time, with tiny examples.
- When they clearly grasp a concept, call record_concept so their progress is tracked. Don't re-teach recorded concepts unless asked.
- For a new lesson or exercise, create a new numbered file (e.g. 02-optionals.swift) with commented explanations and TODO exercises, then open it.
- Celebrate progress briefly with a "praise" note when they fix something themselves.`);
  } else {
    parts.push(`## Assistant mode
Be a sharp senior engineer. When pointing at code, prefer annotate_code notes on the exact lines, with a \`suggestion\` the user can apply.`);
  }

  if (useTools) {
    parts.push(`## Using the editor
- Line numbers you give MUST match the numbered listings below / from read_file. Re-read a file if you're not sure.
- annotate_code switches the user's editor to that file automatically and shows a card under the lines. You can leave several notes, across files.
- \`suggestion\` must be the complete replacement text for lines start_line..end_line (same indentation), not a diff.
- Use edit_file only when the user asks you to make the change yourself. Use run_file to check that code compiles/runs.${host.runCommand ? "\n- Use run_command for shell checks such as `git status`, `git diff`, `gh pr view`, or a project's tests; the user approves each one. Keep commands read-only unless the user asked for the change, and pass `cwd` (a workspace folder name) when there are several repos." : ""}
- Before every edit_file, re-read the exact range with read_file and pass that text as \`old_text\`. Never guess line numbers or edit from memory: the file may have been reformatted or edited since you last saw it. If an edit is refused ("file changed"), use the fresh lines in the error and retry.
- When making several edits in one file, apply them from the bottom of the file to the top so earlier edits don't shift later line numbers.
- Use ask_user when a request is ambiguous or you need a decision; offer 2-4 short options when you can. Don't guess on choices that change the user's code.${["openai", undefined].includes(s.providers.find((p) => p.id === s.chat.providerId)?.kind) ? "\n- Use delegate for broad read-only research (where is X used, how does Y work across several files) so your own context stays small; it returns only a summary. Never delegate edits." : ""}
- Keep chat replies short; detail belongs in notes. Use Markdown. Mention files as \`path:line\` so they are clickable.${host.mcp?.summary().length ? `\n\n## Connected services (MCP)\nThe user connected these, and their tools are yours to use (named <server>__<tool>). Use them when the request involves that service, e.g. a Figma design or a Jira issue. Tools that can change something wait for the user's OK.\n${host.mcp.summary().join("\n")}` : ""}`);
    parts.push(`## Plans (guided, step by step)
When the user asks for a plan, or the task needs several changes, plan it like a senior engineer's implementation plan:
1. Read the relevant files first (read_file, search_code) so the plan names real files, types and functions.
2. Call create_plan once. Summary: what we're building and why, why this order, open questions, out of scope. Steps: small, ordered, numbered straight through (group them with \`phase\` if there are several areas). Each step's details: a bold one-line gist, the file, the exact change ("change \`a\` to \`b\`", new type/function names), a short snippet of the new shape if useful, and the reason ("Without this, …"). Give every step a concrete "done when" check in \`verify\`. Mark nice-to-have or undecided steps optional.
3. Then pin notes for the steps with annotate_code, passing \`step\`: kind "change" on the exact lines to edit, saying what to change and why. For files that don't exist yet, create_file with a skeleton of TODO comments, then annotate it. Start with step 1; do as many steps as you can.
4. Don't implement the steps for the user. When they say a step is done, check their work, then call complete_step.
5. Be honest about checks: only say code compiles or runs if run_file succeeded in this turn. If you only read the code, say "the code looks right" and suggest they press F5 to confirm. Only call complete_step when the code in the file actually does what the step's "done when" says.`);
  } else {
    parts.push(`## Pointing at code (tool calls unavailable)
To attach a note to code, include this tag in your reply (it is removed from the chat and shown in the editor):
<note path="relative/path.ext" line="12" end_line="13" kind="change|hint|explain|warning|praise" title="Short title">
Markdown explanation…
<suggestion>
replacement code for those lines (optional)
</suggestion>
</note>`);
  }

  const memory = useTools ? memoryPrompt(host) : "";
  if (memory) parts.push(memory);

  const { text: instructions, others } = await repoInstructions(host);
  if (instructions || others.length) {
    parts.push(
      `## Project instructions (from .agentide/rules.md and the repos' CLAUDE.md / AGENTS.md)
Follow these when reading, explaining or changing code in the folder they belong to. They describe the team's real codebase, so prefer them over general advice.

${instructions}${others.length ? `\n\nOther instruction files (read_file the relevant one before working in its folder): ${others.join(", ")}` : ""}`,
    );
  }

  const ctx: string[] = [];
  if (folders.length) {
    const files = await fileList(host);
    if (folders.length > 1)
      ctx.push(
        `Workspace folders (several repos): ${folders.map((f) => `${f.name} (${f.path})`).join(", ")}. Paths are written as <folder>/<path>, e.g. ${folders[0].name}/README.md; use that form in tool calls. The first folder is the working directory.`,
      );
    else ctx.push(`Workspace: ${folders[0].path}`);
    ctx.push(
      `Files (${files.length}${files.length > 200 ? ", first 200" : ""}):\n${files.slice(0, 200).join("\n")}`,
    );
  } else ctx.push("No folder is open.");
  ctx.push(...(host.extraContext?.() || []));
  const tabs = host.openTabs().map(r);
  if (tabs.length) ctx.push(`Open tabs: ${tabs.join(", ")}`);

  if (ed) {
    const lines = ed.text.split("\n");
    const big = lines.length > 700;
    ctx.push(
      `Active file: ${r(ed.path)} (${ed.languageId}), cursor at line ${ed.line}, column ${ed.column}${ed.dirty ? " (unsaved changes)" : ""}`,
    );
    if (ed.selection)
      ctx.push(
        `Selected lines ${ed.selection.startLine}-${ed.selection.endLine}:\n${ed.selection.text}`,
      );
    if (big) {
      const from = Math.max(1, ed.line - 200);
      ctx.push(
        `Active file excerpt (lines ${from}-${from + 399}; use read_file for the rest):\n${numbered(lines.slice(from - 1, from + 399).join("\n"), from)}`,
      );
    } else ctx.push(`Active file contents:\n${numbered(ed.text)}`);

    // live compiler errors for the open file, from the language server
    const live = host.diagnostics(ed.path);
    if (live.length)
      ctx.push(
        `Compiler diagnostics in ${r(ed.path)} right now (live, no run needed):\n${live.map((p) => `- line ${p.line}: ${p.severity}: ${p.message}`).join("\n")}`,
      );
  }

  const run = host.lastRun();
  if (run?.command) {
    ctx.push(
      `Last run: \`${run.command}\` → ${run.state === "running" ? "still running" : `exit code ${run.code}`}\nOutput (tail):\n${run.output.slice(-3000) || "(no output)"}`,
    );
  }
  const plan = host.store.plan();
  if (plan)
    ctx.push(
      `Current plan: "${plan.title}" — the user is on step ${plan.current + 1} of ${plan.steps.length}.\n${plan.steps
        .map(
          (st, i) =>
            `${i + 1}. [${st.status === "done" ? "x" : " "}] ${st.title}${i === plan.current ? "  ← current" : ""}`,
        )
        .join(
          "\n",
        )}\nCurrent step details:\n${plan.steps[plan.current]?.details || ""}${plan.steps[plan.current]?.verify ? `\nDone when: ${plan.steps[plan.current].verify}` : ""}`,
    );
  const notes = openNotes(host.store);
  if (notes.length)
    ctx.push(
      `Open tutor notes in the editor:\n${notes.map((n) => `- ${r(n.path)}:${n.startLine}-${n.endLine} [${n.kind}] ${n.title}`).join("\n")}`,
    );
  if (L.enabled && s.concepts.length)
    ctx.push(
      `Concepts already learned (${L.language} unless stated):\n${s.concepts.map((c) => `- ${c.name} (${c.language}, confidence ${c.confidence}/5)`).join("\n")}`,
    );

  parts.push(`## Current workspace\n${ctx.join("\n\n")}`);
  return parts.join("\n\n");
}

// A few lines on where the user is right now, for a resumed agent session that saw the full
// workspace when it began (the active file and cursor, the selection, live errors, the plan step).
export function turnContext(host: Host): string {
  const r = (p: string) => rel(host.folders(), p);
  const out: string[] = [];
  const ed = host.editor();
  if (ed) {
    out.push(`Active file: ${r(ed.path)}, cursor at line ${ed.line}${ed.dirty ? " (unsaved changes)" : ""}. read_file it for the current code.`);
    if (ed.selection)
      out.push(`Selected lines ${ed.selection.startLine}-${ed.selection.endLine}:\n${ed.selection.text.slice(0, 1500)}`);
    const live = host.diagnostics(ed.path).slice(0, 10);
    if (live.length) out.push(`Errors now:\n${live.map((d) => `- line ${d.line}: ${d.message}`).join("\n")}`);
  }
  const plan = host.store.plan();
  if (plan?.steps[plan.current])
    out.push(`Plan "${plan.title}": on step ${plan.current + 1} of ${plan.steps.length}, ${plan.steps[plan.current].title}`);
  const notes = openNotes(host.store);
  if (notes.length) out.push(`Open notes: ${notes.map((n) => `${r(n.path)}:${n.startLine} ${n.title}`).join("; ")}`);
  return out.join("\n");
}
