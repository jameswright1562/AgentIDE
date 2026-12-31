---
name: agentide-plans
description: Put plans in the user's VS Code. Use whenever the user asks you to make, draft, write or revise a plan, roadmap, implementation plan or step-by-step breakdown for a coding task (in one repository or several); asks to see or put a plan "in VS Code"; or asks what is left on a plan they already have there. Covers the agentide MCP tools create_plan, get_plan, complete_step, annotate_code and clear_notes.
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

| Tool            | Use it to                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------- |
| `create_plan`   | Add a plan. Returns its `plan_id`. `replace: "<plan_id>"` swaps out a plan, for revisions     |
| `get_plan`      | Read a plan (`plan_id`, or the one open in the Plan view): steps, progress, the other plans   |
| `annotate_code` | Pin a note on lines of a file; shown as a card in the editor under those lines                |
| `complete_step` | Tick a step off (`plan_id` and the 1-based `step`)                                            |
| `clear_notes`   | Remove open notes. Pass `plan_id` to remove only that plan's                                  |

Pass `workspace` on every call: the absolute path of the repository the call is for (usually your working
directory). Each call goes to the VS Code window that has that repository open, and VS Code opens it in a new
window if none has (only a git repository or worktree, opened at its root). Relative file paths are relative
to `workspace`.

A window can hold several plans: the user's, the tutor's, and other agents'. So keep the `plan_id` that
`create_plan` gives you and pass it to every later call about that plan. `complete_step` needs it, and so does
`annotate_code` when you pass `step`.

## Making a plan

1. Call `get_plan` for that workspace first. It lists every plan in that window with its id, so you can see
   whether the work already has one: then revise it with `replace` (if it's yours) or ask the user, rather
   than adding a near-duplicate next to it.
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
   text for those lines), `plan_id` and `step` (the step number). The editor only shows the notes of the step
   the user is on; the rest appear as they reach it.
5. Tell the user where the plan is. The answer to `create_plan` says whether it opened in the Plan view (the
   AgentIDE icon in the sidebar) or was saved in the Plan view's list because they had another plan open; then
   they click it in the list to open it.

## Work across several repositories

Make one plan per repository, each `create_plan` with that repository as `workspace`, and keep each
`plan_id` with its repository. Each plan shows in that repository's VS Code window. Say in each plan's
summary what the other repositories' plans cover, so the user can follow the order.

## Revising and progress

- To change a plan you made earlier, `get_plan` with its `plan_id`, then `create_plan` again with
  `replace` set to that `plan_id`. The old plan and its notes are replaced and its ticks are lost, so call
  `complete_step` again for steps that stay done, with the new `plan_id`. Only replace a plan you made in this
  conversation or that the user asked you to revise; otherwise leave it and add a new one.
- Call `complete_step` when you have checked that a step's "done when" holds. The user moves the current step
  with Next in VS Code; you can't.

## When a call fails

- "Pass plan_id": the call is about a step, and the plan open in VS Code may not be yours. Pass the
  `plan_id` from `create_plan`, or call `get_plan` to find it.
- "The tutor in VS Code is in the middle of a reply…": the plan open in the Plan view can't change right
  now. Wait a minute and try again. Plans that aren't open can still change.
- "…isn't inside a git repository": AgentIDE only opens git repositories. Pass `workspace` set to one of the
  folders listed, or ask the user to open the project in VS Code.
- "…didn't start there…": VS Code opened the repository but the extension isn't running there, usually
  because VS Code is asking the user whether to trust the folder, or because the window opened in a VS Code
  profile without AgentIDE. Tell the user, then try again once they've sorted it.
- "VS Code wasn't found" or "Couldn't reach VS Code": tell the user. Offer to write the plan to a Markdown
  file instead; don't do it unasked.
- The tools aren't there at all: the server isn't connected. Ask the user to run **AgentIDE: Connect Claude
  Code and OpenCode…** from VS Code's Command Palette, then start a new session.
