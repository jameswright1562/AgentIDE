# AgentIDE Tutor for VS Code

The AgentIDE AI tutor, as a VS Code extension. Ask a question and the tutor opens the right file and
pins a note on the exact lines you should change, so you learn by doing. It is the same tutor as in the
AgentIDE app: the chat loop, the tools, the system prompt, guided plans and the Claude / ChatGPT
subscription support are shared code (see "What's shared with the app").

## What you get

- **AgentIDE visuals:** layered surfaces, blue-to-lilac accents, a branded welcome screen, richer message
  headers, rounded code and approval cards, and a focused composer. Animated text as in the app: replies
  fade in word by word as they stream, status text ("Thinking", "Reading the code…") shimmers, and the
  titles carry a slow gradient. In the editor, lines the tutor has just touched (a new note, an edit, an
  applied suggestion) glow briefly. All motion stops when your system requests reduced motion (and the
  editor glow follows VS Code's **Reduce Motion** setting). Light and high-contrast themes remain supported.
- **AgentIDE Midnight**, a bundled dark theme that matches the app's navy workbench and periwinkle/lilac
  palette, including syntax highlighting, terminal colours, tabs, menus, plans and code comments.
- **Tutor chat** in its own Activity Bar view: streaming replies with Markdown, rows for each thing the
  tutor did (click one to jump to the file), a status line saying what it is doing between replies, a model
  picker, New chat, and past chats for this workspace. Before the tutor runs your code or edits a file it
  shows an OK card with **Run** (or **Apply edit**), **Always allow until restart** and **Skip**. Edit cards
  also have **Compare**, which opens the change side by side in VS Code's diff view.
- **@ mentions:** type `@` in the chat box to attach `@file:<path>` (a file's contents, with a file picker),
  `@selection`, `@errors` (the Problems panel) or `@terminal` (the last run's output). The tutor gets the
  attached text; your message shows the mentions as chips.
- **Usage ring:** a small circle in the chat header shows how full the model's context is. Hover it for the
  numbers: prompt, cached and reply tokens, and what the whole chat has used (with the price, when the
  provider reports one: OpenRouter, or what a Claude turn would cost on the API). It is saved with each chat.
- **Chat controls:** find messages with **Ctrl+F** (or Command+F), move between matches, filter past chats,
  copy a whole reply as Markdown, copy or insert a code block, and export the chat as Markdown. Drafts are
  kept separately for each chat across webview reloads. **Jump to latest** returns to the newest reply
  without interrupting you while you read older messages. Explain file, Make a plan and Check work start
  editable prompts. The selected chat reopens after a window reload, even if it is a new empty chat.
- **Notes on your code**, as VS Code comment threads. Each note has a title, a kind (change, hint,
  explanation, watch out, nice work), a Markdown message and, when there is one, the suggestion as a code
  block. Buttons: **Apply suggestion**, **I've done it, check my work**, **Ask about this** (type a question in
  the reply box, or leave it empty to start a draft in the chat) and **Dismiss**. A note can carry a ladder of
  hints: **Next hint** opens them one at a time (Hint 1 → Hint 2 → the solution). In hints-first mode the
  solution stays hidden until you choose **Reveal solution**. Notes move with your code as you edit.
- **Memory:** the tutor remembers things between chats: your preferences and goals (in every workspace) and
  how this project works (this workspace only). It saves them with a `remember` tool as you talk. The Memory
  view lists them; add, edit or delete any of them, or turn memory off with `agentide.memory.enabled`.
  **Export Learning Journal…** writes your concepts, open notes, memories and plans to one Markdown file.
- **Connections (MCP):** give the tutor tools from Figma, Jira and Confluence, or any MCP server. Open
  **AgentIDE: Connections…** (the plug button in the chat header). Each server is a card: connect, sign in,
  see its tools, and choose when the tutor asks before using one (**Changes**: only tools that can change
  something, the default; **Every call**; **Never**). See "Connections" below.
- **Inline suggestions:** grey ghost text as you type, Tab to accept, from your own llama.cpp
  fill-in-the-middle model or a small chat model on any OpenAI-compatible provider. The status bar item
  ("Inline: …") switches the mode (single line, multi-line, off) and the model.
- **Guided plans** in the Plan view under the chat: steps grouped by phase with a status icon, the current
  step opened up to show why, what to do, "done when" and files. Buttons in the view title: Back, Show me where,
  Check my work, Done and next step; the "..." menu exports the plan as `PLAN-<name>.md` or deletes it. Only
  the notes for the active plan's current step are shown. Create another plan with **Make a Plan** and click
  a saved plan to activate it. Each plan keeps its progress and notes across reloads. Deleting a plan removes
  only that plan and its notes. Switching, navigation and deletion wait until the tutor finishes its turn.
  Existing single plans migrate automatically. Plans and notes are saved per workspace.
- **Plans from Claude Code and OpenCode:** ask either one for a plan and it appears in the Plan view,
  with notes pinned on the code. See "Plans from other agents" below.
- **Run a file** (the tutor's `run_file`): runs the file in an integrated terminal ("AgentIDE Run") and reads
  back the output and exit code. It uses the same commands as the app (`swift`, `python3`, `node`, `go`, `rustc`…).
  If your shell has no shell integration, it falls back to running the file as a plain process shown in a
  pseudo-terminal (no real TTY, so programs may not show a prompt until they print a newline).
- **Repo instructions and several folders.** `.agentide/rules.md` (your own rules for the tutor, e.g. "use
  SwiftUI, avoid force-unwraps") and `CLAUDE.md` / `AGENTS.md` in each workspace folder (and nested ones for
  the folders you are working in) are given to the tutor. In a multi-root workspace, paths read as
  `<folder name>/path`, exactly as in the app.

## Install

You need VS Code 1.100 or newer on an Apple Silicon Mac (the package contains the Claude and Codex programs
for macOS arm64).

```bash
code --install-extension agentide-tutor-darwin-arm64-0.3.0.vsix
```

To try it without touching your normal setup, install into a throwaway profile:

```bash
code --user-data-dir /tmp/agentide-profile --extensions-dir /tmp/agentide-ext \
     --install-extension agentide-tutor-darwin-arm64-0.3.0.vsix
code --user-data-dir /tmp/agentide-profile --extensions-dir /tmp/agentide-ext .
```

The package is large (about 260 MB) because it carries the `claude` and `codex` programs.

### Keep your VS Code up to date automatically

The repo's git hooks (`.githooks/`) rebuild the extension and install it into your everyday VS Code after
every commit, merge or pull that changes its code (`vscode/`, `src/core`, `src/shared`, `src/main`). It runs in
the background and logs to `.git/agentide-install.log`. Each build is versioned
`<major>.<minor>.<number of commits>`, so VS Code treats it as an update: choose **Restart Extensions** when it
asks, or turn on `extensions.autoRestart` to have VS Code do that by itself. Turn the hooks on once per clone:

```bash
git config core.hooksPath .githooks
```

`npm run install:local` (in `vscode/`) does the same build and install by hand.

## Settings

### Match the AgentIDE app

Run **AgentIDE: Use AgentIDE Midnight Theme and Smooth Animations** from the Command Palette, or click the
theme link in a new chat. It selects the bundled theme and turns on the app's animated editor: a smoothly
blinking cursor that glides as you type (`editor.cursorBlinking: smooth`,
`editor.cursorSmoothCaretAnimation: on`) and smooth scrolling in the editor, lists and terminal.
**AgentIDE: Use Smooth Editor Animations** turns on only the cursor and scrolling. Installing the extension
changes neither: they apply only when you run one of these. To switch back, use **Preferences: Color Theme**
and those settings.

Open Settings and search for "AgentIDE", or edit these in `settings.json`:

| Setting                                                                         | What it does                                                                                                                                                                                        |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agentide.providers`                                                            | Your own providers, added to the built-in ones (OpenAI, Ollama, LM Studio, Claude and ChatGPT subscriptions, OpenCode Go, NanoGPT). Add any OpenAI-compatible API with an `id`, `name` and `baseUrl`; an entry with a built-in `id` changes that one. |
| `agentide.chat.provider`, `agentide.chat.model`                                 | Which provider and model the tutor uses. **AgentIDE: Choose Provider and Model…** lists the provider's models.                                                                                      |
| `agentide.chat.temperature`, `agentide.chat.maxTokens`                          | Sampling and the longest reply.                                                                                                                                                                     |
| `agentide.chat.useTools`                                                        | Turn off for models that cannot call tools; the tutor then pins notes with `<note>` tags instead. Subscriptions always use tools.                                                                   |
| `agentide.learning.enabled`, `.language`, `.background`, `.goal`, `.strictness` | Learning mode: what you are learning, and how much the tutor gives away (`hints`, `balanced`, `direct`).                                                                                            |
| `agentide.memory.enabled`                                                       | Let the tutor remember things between chats (on by default).                                                                                                                                        |
| `agentide.inline.mode`, `.provider`, `.model`, `.debounceMs`, `.maxTokens`      | Inline suggestions: `line`, `block` (up to about 12 lines) or `off`; `llamacpp-fim` or a provider id; the model for a chat provider.                                                               |
| `agentide.mcp.servers`                                                          | The MCP servers on the Connections screen (easiest to manage there). Sign-ins and tokens stay in secret storage.                                                                                   |
| `agentide.editor.animations`                                                    | The brief glow on lines the tutor touches.                                                                                                                                                          |
| `agentide.log.level`                                                            | How much goes to the "AgentIDE Tutor" output channel: `off`, `error`, `warn`, `info` (default), `debug`, `trace`. **AgentIDE: Show Log** opens it. Keys are never logged; prompts only at `trace`. |

The settings use the same shape as the app's `settings.json`, so providers copy across.

### API keys

Run **AgentIDE: Set API Key…**, pick the provider and paste the key. It goes into VS Code's secret storage
(your Mac's Keychain), never into `settings.json`. **AgentIDE: Remove an API Key…** deletes it. Local servers
such as LM Studio and Ollama need no key.

### Claude and ChatGPT subscriptions

Pick "Claude (your subscription)" or "ChatGPT (your subscription)" with **Choose Provider and Model…**
(models such as `haiku`, `sonnet`, `opus` for Claude). Then:

1. Run **AgentIDE: Sign in to Claude or ChatGPT…**. It opens a terminal and starts the program's own sign-in,
   which opens your browser.
2. Run **AgentIDE: Check Subscription Sign-in** to see who you are signed in as.

The extension uses the sign-in the `claude` / `codex` programs keep on your Mac. If `claude auth status`
says the method is `api_key`, chats are billed to that API key, not to a plan.
Both programs' own tools (shell, files, web) are switched off; the tutor's tools reach them through a small
local MCP server, so notes, plans, runs and OK cards behave the same as with any other provider.

Each chat keeps its Claude session or Codex thread: a follow-up resumes it and sends only the new
message, so earlier turns come from the provider's cache instead of being pasted in again. A new chat, a
different model, Stop, or an error starts afresh. These sessions are saved by the programs themselves, so
they also appear in `claude --resume` and `codex resume` for the project folder.

### OpenCode Go and NanoGPT

Both are built in. Choose "OpenCode Go (your subscription)" or "NanoGPT (your subscription)" with **Choose
Provider and Model…**, then run **AgentIDE: Set API Key…** and paste the key from your account
([opencode.ai/auth](https://opencode.ai/auth) or [nano-gpt.com/api](https://nano-gpt.com/api)).

- **OpenCode Go** uses `https://opencode.ai/zen/go/v1`. Each chat sends a stable `x-opencode-session` id
  and an `AgentIDE/…` user agent, as Go asks clients to. Use a model Go serves through its OpenAI-style
  endpoint (for example `glm-5.3`, `kimi-k3`, `deepseek-v4-pro`); models Go serves only through
  Anthropic- or Responses-style endpoints (such as `claude-haiku-5-5`, `gpt-6-luna`, `qwen3.8-max`) won't
  answer here.
- **NanoGPT** uses the subscription host, `https://api.nano-gpt.com/api/subscription/v1`, which lists and
  bills only the models your plan includes. Its model list also gives each model's context size, so the
  usage ring can show how full the context is.

## Connections

**AgentIDE: Connections…** opens a screen of cards:

- **Figma (desktop app):** no sign-in. Turn on the Figma desktop app's MCP server (Dev Mode's inspect panel, or
  Figma menu → Preferences), click **Connect**, select a frame and ask, for example, "Build the selected Figma
  frame in SwiftUI".
- **Figma (cloud):** signs in with your Figma account in the browser. Figma only admits apps it has approved,
  so if it refuses, use the desktop app card.
- **Jira & Confluence:** Atlassian's Rovo MCP server. **Sign in** with your Atlassian account in the browser, or
  **Use an API token** (your email and a personal token; your organisation's admin has to allow API-token access).
- **Found on this Mac:** MCP servers already set up for Claude Code, Codex or opencode; **Add** one to use it
  with every provider here.
- **Add your own:** a server URL (`https://…/mcp`) or the command that starts it (`npx -y @scope/server`).

Connected servers' tools reach every provider, including the Claude and ChatGPT subscriptions. Tools the
server marks as read-only run straight away; any other call shows an OK card with the tool and its
arguments first (unless you choose otherwise on the card). Browser sign-ins come back to
`http://127.0.0.1:33418/callback`, so that port needs to be free while you sign in.

## Plans from other agents

Claude Code and OpenCode (the apps or the command lines) can make plans that you then read and work
through in the Plan view. Ask either one "make a plan for…"; the plan shows up here, with notes pinned on the
code if the agent adds them. It can also read the plan, tick steps off and revise it. One agent can plan
across several repositories at once: one plan per repository, each in that repository's window.

A new plan from an agent opens in the Plan view only when you have no plan open there. Otherwise it is saved
in the Plan view's list (a status bar message says so) and you open it when you're ready. Every plan has an
id the agent passes back, so its notes and ticks land on its own plan, never on the one you have open. While
the tutor is replying, agents can't change the plan you have open or the notes on your code; they're told to
try again.

Connect them once with **AgentIDE: Connect Claude Code and OpenCode to the Plan View…** (`npm run
install:local` does the same after each build). It is safe to repeat, and it:

- puts a launcher at `~/.agentide/mcp/agentide-mcp`;
- registers an `agentide` MCP server with Claude Code (`claude mcp add --scope user`) and OpenCode
  (`opencode mcp add --global`);
- installs the **agentide-plans** skill (`vscode/skill/agentide-plans/SKILL.md`) in `~/.agents/skills`, linked
  from `~/.claude/skills`, which tells the agents when and how to use the tools.

Start a new session in each app afterwards. The tools are the plan and note tools only (`create_plan`,
`get_plan`, `complete_step`, `annotate_code`, `clear_notes`); the agents keep their own file and shell tools.

How a call finds your window: every VS Code window with the extension runs a small MCP server on localhost
and lists itself in `~/.agentide/windows/` (its port, a token, its folders). The agents don't connect to a
window directly. They start the launcher, which sends each call to the window that has the agent's project
open (its `workspace` argument, else its working directory). So one global setup serves every project. When
no window has the project open, the launcher opens its git repository (the folder with `.git`, so worktrees
work too) in a new VS Code window and waits up to 20 seconds for the extension to start there. It never opens
a folder outside a git repository, your home folder or `/`, and never sends a call to a window for another
project. If VS Code asks whether to trust the folder, the call waits on you; trust it and ask the agent to try
again. The new window takes the profile of the window you used last, so that profile needs the extension too
(`npm run install:local` updates every profile that already has it). If you turned the `agentide` server off in OpenCode's config, connecting leaves it off and says so.
If the extension can't find `claude` or `opencode`, the command says which one.

## Commands

All start with "AgentIDE:": New Chat, Stop the Tutor, Choose Provider and Model…, Switch to an Earlier Chat…,
Export Chat as Markdown…,
Ask the Tutor About This Code (also in the editor's right-click menu), Make a Plan…, Plan: Back / Done, Next Step /
Show Me Where / Check My Work / Export as Markdown / Delete, Clear All Notes, Set / Remove API Key,
Sign in…, Check Subscription Sign-in, Connections: Figma, Jira and MCP Servers…, Inline Suggestions…,
Remember Something… / Forget Everything, Export Learning Journal…, Connect Claude Code and OpenCode to the Plan View…, Show Log.
**Use AgentIDE Midnight Theme and Smooth Animations** selects the bundled colour theme and the animated editor.

## What's shared with the app

The Electron app and this extension run the same code for everything that is not user interface:

| Shared (`src/core/`, `src/main/`)                | Used for                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `core/agent.ts`                                  | The chat loop: streaming, tool calls, OK cards, token-limit notices, `<note>` fallback |
| `core/tools.ts`, `core/context.ts`               | Tool definitions and implementations; the system prompt, repo instructions             |
| `core/plan.ts`, `core/notes.ts`, `core/chats.ts` | Plan steps and Markdown export; note rules (and hint ladders); saved chats             |
| `core/memory.ts`, `core/journal.ts`              | The tutor's memory between chats; the learning journal                                 |
| `core/openai.ts`, `main/chat-stream.ts`          | OpenAI-compatible streaming; picking a provider                                        |
| `core/inline.ts`, `core/fim-client.ts`           | Inline suggestions: the chat-model prompt and clean-up; the llama.cpp FIM client       |
| `main/agents.ts`, `main/mcp-bridge.ts`           | Claude Agent SDK and Codex SDK runs (and resuming them), and the tool bridge           |
| `main/mcp-client.ts`, `main/own-mcp.ts`          | Connections to MCP servers (with browser sign-in); the servers set up for other tools  |
| `main/runner.ts`                                 | Which command runs which kind of file                                                  |

Each side supplies a `Host` (`core/host.ts`): the app with Monaco and its store, the extension in
`vscode/src/host.ts` with the VS Code API.

## Build, test, package

Use Node 22 (vsce misses files under Node 26).

```bash
cd vscode
npm install
npm run typecheck       # extension, shared core, webview and browser tests
npm run build          # dist/extension.js and the chat webview
npm run package        # agentide-tutor-darwin-arm64-<version>.vsix
npm test               # integration tests in a real VS Code (see below)
npm run test:ui        # Chromium tests of the actual webview bundle (requires Google Chrome)
npm run test:all       # typechecks, browser tests and VS Code integration tests
```

Tests start VS Code from `/Applications/Visual Studio Code.app` (override with `VSCODE_EXE`) in an isolated
profile under `VSX_SCRATCH` (default: the system temp folder), on small projects they create there. VS Code
puts a unix socket in its user-data folder and the path is limited to about 100 characters, so on long paths set
`VSX_TEST_USER_DIR` to a short real folder. On macOS, the runner automatically uses a temporary
`/Users/Shared/avsx-*` profile when the scratch path is too long. Suites: `node dist-test/run.js dev` (tools, notes, plans, run_file,
chat against a scripted server, cancellation and persistence regressions, memory, a real MCP server, inline suggestions,
and LM Studio if it is running), `multiroot`, `installed` (the `.vsix` installed into a profile) and `real` (short turns with
your Claude and ChatGPT subscriptions, including resuming a session, only with `AGENTIDE_REAL_AI=1`).

Browser tests use an isolated mocked VS Code message bridge, not a real AI account. They cover AgentIDE
Midnight, dark, light and both high-contrast themes, 280–800 px panels, reduced motion, entrance and hover
animations, streamed-word fades, the status row, @ mentions, the usage tooltip, keyboard and IME input,
approval cards, draft persistence, history filtering/deletion, Markdown, clipboard messages, export messages,
search and scroll behaviour, and the Connections screen.
Screenshots and failure traces go to `test-results/`. Set `PLAYWRIGHT_CHANNEL=chromium` to use a Playwright
Chromium install instead of Google Chrome (`npx playwright install chromium`). Live subscription tests are
opt-in and are not part of `test:all`.

## Publishing

Every push to `main` that changes the extension (`vscode/`, `src/core`, `src/shared`, `src/main` or the workflow)
runs `.github/workflows/release.yml`. It typechecks the extension and the desktop app, builds, packages, checks
the package (`scripts/check-vsix.sh`), then publishes it to the VS Code Marketplace, to Open VSX, and as a GitHub
release `v<version>` with the `.vsix` attached.

The version is `<major>.<minor>` from `package.json` plus the commit count (`scripts/version.sh`), the same as
`npm run install:local`, so VS Code never swaps your newer local build for an older release. To start a new
minor version, change `version` in `package.json`. Versions only go up: if pushed history is rewritten so the
commit count drops, the registries refuse the release.

The published build leaves out the agent SDKs' `claude` and `codex` binaries (`scripts/release.vscodeignore`),
so it is about 8 MB and one package for every platform. To use the Claude or ChatGPT subscription providers,
install Claude Code and the Codex CLI so `claude` and `codex` are on your PATH; API-key providers need
neither. Local `install:local` builds still bundle both.

One-time setup, with no tokens stored anywhere:

- **VS Code Marketplace:** open the `agentide` publisher's page, select **Trusted Publishing**, then **Create**:
  repository owner `jameswright1562`, repository `AgentIDE`, workflow `release.yml`, no environment. The repo is
  private, so the workflow has to run within 48 hours of creating the policy, or the policy expires and needs
  reopening.
- **Open VSX:** under **Settings → Trusted publishers**, add namespace `agentide`, repository
  `jameswright1562/AgentIDE` and workflow `release.yml`. For a private repo the entry stays pending until the
  first publish, which needs the registration code shown there: save it as the repository secret
  `OVSX_REGISTRATION_CODE` before the next release. The code expires, and once that release is out the secret
  can be deleted.

If a run stops partway, use **Re-run failed jobs**: each step skips what is already published. The GitHub
release is made last, so once it exists the version is out everywhere.

## Limits

- Tested on macOS on Apple Silicon only. The published package installs on every platform, but some features
  assume macOS (the Plan view link's launcher, `run_file`'s commands).
- No Xcode or Simulator builds; `run_file` runs single files and Swift packages (`swift run`).
- Inline suggestions skip the Claude and ChatGPT subscriptions: they take seconds per request.
- Figma's cloud server may refuse apps it hasn't approved; the desktop app server works without sign-in.
