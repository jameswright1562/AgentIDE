# Usage ring, log verbosity, leaner turns, install

## What we're building
| Piece | What the user sees |
|---|---|
| Usage ring | A small progress circle in the chat; hover shows tokens used, context window size, and last-turn input/output/cached |
| Logging | An "AgentIDE Tutor" Output channel with an `agentide.log.level` setting (off / error / warn / info / debug / trace) |
| Token efficiency | Claude and ChatGPT turns reuse their session instead of replaying the whole transcript |
| Install | Build the .vsix and install it into VS Code |

## Is the Claude/ChatGPT turn token-efficient today?
Not really. `streamAgent` in `src/main/agents.ts` starts a **fresh** run every turn: Claude uses `persistSession: false` and Codex calls `startThread` each time. Earlier turns are pasted back in as text by `prompt()` (line 165), tool results included, so a long chat re-sends every file you read on every turn. That also gives the provider's prompt cache a much weaker prefix to match. I haven't measured this, so step 2 adds the usage numbers that will show the real cost. Step 6 fixes it.

## Why this order
Usage events (1-2) feed the ring (3-4) and the logs (5). Resuming sessions (6) comes after, so you can compare token counts before and after.

## Open questions
- Codex's SDK may not report a context window size, so we'd need a small model-to-size table. Which ChatGPT models do you use most?
- Should debug logs include prompt text? I'd say no by default (only at `trace`), since it can contain your code.

## Out of scope
Cost in money, per-chat usage history, and the Electron app's UI.

## Steps

## Phase 1: usage data

### 1. Add a usage event to the stream protocol ✅

**Add a `usage` variant to `ChatStreamEvent`.**

In `src/shared/types.ts` (line 139) add:
```ts
| { type: "usage"; input: number; output: number; cached: number; window?: number }
```
`input` is all prompt tokens for the turn, `cached` the part served from cache, `window` the model's context size if the provider tells us.

Without this, the numbers have no way to travel from the SDKs to the webview.

**Files:** `src/shared/types.ts`

**Where to change things:**

- `src/shared/types.ts:143` — Add a usage event

**Done when:** `npx tsc --noEmit` in `vscode/` still passes (switches on the event type may need a `case`).

### 2. Emit usage from Claude, Codex and OpenAI-style providers ✅

**Read the token counts each SDK already returns.**

- Claude (`runClaude`, `agents.ts:347`): the `result` message has `usage` (`input_tokens`, `cache_read_input_tokens`, `output_tokens`) and `modelUsage[model].contextWindow`. Send a `usage` event there.
- Codex (`runCodex`, `agents.ts:387`): handle `ev.type === 'turn.completed'` and read `ev.usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`). Use a small table for `window` since it isn't reported.
- OpenAI-compatible (`openai.ts`): ask for `stream_options: { include_usage: true }` and forward the final `usage` chunk.

Log the raw object first while you write this, so you see the real field names.

**Files:** `src/main/agents.ts`, `src/core/openai.ts`

**Where to change things:**

- `src/main/agents.ts:347` — Claude: send usage from the result message
- `src/main/agents.ts:399` — Codex: send usage on turn.completed

**Done when:** A test turn against the fake LLM yields one `usage` event with non-zero input and output.

### 3. Keep usage in the chat and send it to the webview ✅

**Store the latest usage per chat and put it in `ViewState`.**

Add `usage?: { used: number; window?: number; input: number; output: number; cached: number }` to `ViewState` in `protocol.ts:6`. In `ChatController`, keep it next to `_history` and save it in the session snapshot so it survives reload. Handle the event in the transport's `onEvent` wrapper (`chat.ts:55`) before passing it on.

Reset it on new chat and on switch chat.

**Files:** `vscode/src/chat.ts`, `vscode/src/protocol.ts`

**Done when:** `postState()` includes `usage` after a turn, and a new chat clears it.

### 4. Draw the hoverable progress circle ✅

**An SVG ring in the chat header showing used / window.**

Use a `<circle>` with `stroke-dasharray` for the arc. Colour it normal under 70%, warning to 90%, error above. Put the details in a tooltip element shown on `:hover` and `:focus-visible` (so keyboard users get it): `12,400 / 200,000 tokens (6%)`, plus input, output, cached. Give it `role="img"` and an `aria-label`. If `window` is unknown, show the used count and a dashed ring.

Add a Playwright test next to the reasoning dropdown test (`webview.spec.ts:446`).

**Files:** `vscode/webview/main.ts`, `vscode/webview/webview.css`, `vscode/test-ui/webview.spec.ts`

**Done when:** Playwright: after a `state` message with usage, the ring has the right `stroke-dashoffset` and hovering shows the context size text.

## Phase 2: logging

### 5. Add a logger with a verbosity setting ✅

**One `Log` class writing to an Output channel, filtered by level.**

New `vscode/src/log.ts`: `vscode.window.createOutputChannel('AgentIDE Tutor')`, methods `error/warn/info/debug/trace`, a numeric level, and timestamps. Add `agentide.log.level` (enum, default `info`) in `package.json` next to `agentide.chat.reasoning` (line 489), read it in `SettingsStore.reload` and update the logger live on change. Add a command `AgentIDE: Show Log`.

Because `src/main/agents.ts` can't import `vscode`, give it a tiny `setLogger(fn)` hook instead.

**Files:** `vscode/src/log.ts`, `vscode/package.json`, `vscode/src/settings.ts`

**Done when:** Changing the setting changes what appears in the channel without reloading.

### 6. Instrument the code paths worth seeing ✅

**Log at the right level.**

- info: turn start/end, provider and model, duration, usage totals
- warn/error: failures, aborts, friendly-error input (raw message)
- debug: every tool call name and result size, approvals, queue changes, settings reloads
- trace: request payload sizes, stderr from the Claude CLI (already captured in `agents.ts:334`), full prompts

Never log API keys; log provider ids only.

**Files:** `vscode/src/chat.ts`, `src/main/agents.ts`, `vscode/src/host.ts`

**Done when:** At `debug` a normal question with one tool call shows start, tool, usage and end lines.

## Phase 3: efficiency

### 7. Stop replaying the whole transcript each turn ✅

**Resume the provider's session instead of re-sending history.**

- Claude: keep the `session_id` from the `result` message per chat, set `persistSession: true` and pass `resume: sessionId`; then send only the new user message.
- Codex: keep `thread.id` and call `codex.resumeThread(id, opts)`.
- Fall back to `prompt()` when there is no session, or the history was edited (steer, delete).
- Also shorten old tool results (for example keep the first 2 KB) in `prompt()`.

Compare the `usage` log before and after on a 10-turn chat.

**Files:** `src/main/agents.ts`, `vscode/src/chat.ts`

**Done when:** Turn 10's input tokens are clearly lower than before, and the existing lifecycle tests still pass.

## Phase 4: ship

### 8. Build, package and install the extension ✅

**Rebuild, run the tests, then install the .vsix.**

From `vscode/`: run the existing build and package scripts (check `scripts` in `package.json`), run `node dist-test/run.js`, then `code --install-extension <file>.vsix --force` and reload the window. Check the ring and the Output channel in the real window.

**Files:** `vscode/package.json`

**Done when:** The new .vsix is installed, the ring shows tokens after a question, and `AgentIDE Tutor` appears in the Output dropdown.

## Outcome (26 Oct 2026)

- **Usage:** Claude reports the latest model call's prompt and the context size; Codex's numbers now come from its
  own session log (the last call, and the model's context window), because `turn.completed` adds up every call.
  The ring is saved with each chat, and its tooltip adds up what the whole chat used (with the price when the
  provider reports one).
- **Logging:** the "AgentIDE Tutor" channel and `agentide.log.level` as planned; debug adds tool calls, approvals,
  queue changes, edits, runs and settings reloads; prompts only at trace.
- **Resuming:** each chat keeps its Claude session id or Codex thread id. A follow-up whose earlier messages are
  unchanged resumes it and sends only the new message (Codex also gets a few lines on where you are now, since
  its instructions were fixed when the thread began). New chats, another model, Stop, errors or trimmed history
  start afresh. Measured with the real subscriptions: turn 2 of a Claude chat read 17,859 of its 19,255 prompt
  tokens from the cache, and a Codex follow-up 13,056 of 13,207. The prompt is about the same size as before
  (the provider still holds the whole conversation), so the saving is that it is cached, not that it is smaller.
- **Install:** built, tested and installed as `agentide-tutor-darwin-arm64-0.3.0.vsix`.
