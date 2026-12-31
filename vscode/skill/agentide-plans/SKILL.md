---
name: agentide-plans
description: Put plans in the user's VS Code. Use whenever the user asks you to make, draft, write or revise a plan, roadmap, implementation plan or step-by-step breakdown for a coding task; asks to see or put a plan "in VS Code"; or asks what is left on a plan they already have there. Covers the agentide MCP tools create_plan, get_plan, complete_step, annotate_code and clear_notes.
---

# Plans in VS Code (AgentIDE)

The `agentide` MCP server shows plans in the **Plan** view of the AgentIDE Tutor extension in the user's
VS Code: steps grouped by phase, the current step opened up with why / what to do / "done when" / files,
notes pinned on the code, and Back / Next buttons. The user reads and works through the plan there, so a
plan made with these tools is one they can act on, not just a chat message.

The tools are named `mcp__agentide__create_plan` in Claude Code and `agentide_create_plan` in OpenCode
(same for the others).

## When to use it

- The user asks for a plan, roadmap or breakdown of a coding task: make it with `create_plan`, then give a
  short summary in chat (the steps in one line each, and any open questions).
- Skip it for a one-step change; a plan of one step is noise.
- Make the plan only. Don't start implementing it unless the user asks: they review it in VS Code first.

## The tools

| Tool            | Use it to                                                                         |
| --------------- | --------------------------------------------------------------------------------- |
| `get_plan`      | Read the active plan: each step's status, which step the user is on, other plans  |
| `create_plan`   | Add a plan (`replace: true` swaps the active plan, for revisions)                 |
| `annotate_code` | Pin a note on lines of a file; shown as a card in the editor under those lines    |
| `complete_step` | Tick a step off (1-based number)                                                  |
| `clear_notes`   | Remove open notes, from one file or everywhere                                    |

Pass `workspace` on every call: the absolute path of the project you are working in (your working
directory). It routes the call to the right VS Code window when several are open. File paths are relative
to the project root.

## Making a plan

1. If the work may already have a plan, call `get_plan` first.
2. Read enough of the code to name real files, types and functions. A specific plan is worth far more than a
   generic one.
3. Call `create_plan` with:
   - `title`: short.
   - `summary`: Markdown with the sections `## What we're building`, `## Why this order`,
     `## Open questions` and `## Out of scope`. Explain any jargon.
   - `steps`: usually 3 to 10, each small enough to finish on its own. Per step: `title` (imperative, e.g.
     "Add the onboarding state enum"), `goal` (one sentence: why it matters), `details` (Markdown: exactly what
     to do), `files` (relative paths, including files to create), `verify` (a concrete "done when": a command
     to run, or what the user should see), and optionally `phase` ("Phase 1: data model"; number steps
     straight through across phases) and `optional: true` for nice-to-haves.
4. Optionally pin notes with `annotate_code` where a step touches specific existing code: `path`,
   `start_line` (read the file first so the lines are right), `kind` (`change`, `hint`, `explain`, `warning`
   or `praise`), a title of about eight words, a Markdown `message`, an optional `suggestion` (the replacement
   text for those lines) and `step` (the step number). The editor only shows the notes of the step the user is
   on; the rest appear as they reach it.
5. Tell the user the plan is in VS Code's Plan view (the AgentIDE icon in the sidebar).

## Revising and progress

- To change a plan you made earlier, `get_plan`, then `create_plan` again with `replace: true`. The old plan
  and its notes are replaced and its ticks are lost, so call `complete_step` again for steps that stay done.
  Only replace a plan you made in this conversation or that the user asked you to revise; otherwise leave it
  and add a new one.
- Call `complete_step` when you have checked that a step's "done when" holds. The user moves the current step
  with Next in VS Code; you can't.

## When a call fails

- "VS Code isn't open…": tell the user. Offer to write the plan to a Markdown file instead; don't do it
  unasked.
- "No open VS Code window has … open": pass `workspace` set to one of the folders listed, or ask the user to
  open the project in VS Code.
- The tools aren't there at all: the server isn't connected. Ask the user to run **AgentIDE: Connect Claude
  Code and OpenCode…** from VS Code's Command Palette, then start a new session.
