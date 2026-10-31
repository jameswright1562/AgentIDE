# AgentIDE

A desktop code editor with a built-in AI tutor. When you ask a question, the tutor opens the right file
and pins a note right under the lines you should change, so you learn by doing rather than copy-pasting.
It works with your Claude or ChatGPT subscription, or any OpenAI-compatible API.

## Run it

```bash
npm install
npm run dev        # development, with hot reload
npm run dist       # builds release/mac-arm64/AgentIDE.app
```

## Features

- **Editor:** Monaco (the editor inside VS Code) with tabs, a file explorer, search across files, a
  quick file finder (⌘P), a command palette (⇧⌘P), a built-in terminal, and resizable panels.
- **Workspaces:** open one folder, or several at once (File → Add Folder to Workspace…, or open a VS Code
  `.code-workspace` file). Search, ⌘P, the language servers and the tutor all work across them, and
  the tutor follows each repo's `CLAUDE.md` / `AGENTS.md`.
- **Run (F5):** runs the current file (`swift`, `python3`, `node`, `go`, `rustc`, `cc`, …) in an
  interactive panel. Compiler errors appear as red squiggles and in the Problems tab, each with an
  "Explain" button.
- **AI tutor (⌘L):** chats with you, uses the code as context, and can call tools to:
  - open a file
  - pin notes to lines (*change / hint / explanation / watch out / nice work*)
  - create lesson files
  - make edits
  - run your code
  - run a shell command such as `git status` or `gh pr view` (you approve every command; there's no
    "always allow" for these)
  - record concepts you've learned
- **Note cards:** each note is a card inline in the editor, with Apply, "I've done it — check my work",
  and "Ask about this". Notes move with the code as you edit and are kept between sessions.
- **Inline suggestions:** grey "ghost" completions as you type. Tab accepts one; ⌥\ asks for one.
  Choose single-line, multi-line or off from the status bar. For fast, private suggestions, run your
  own fill-in-the-middle model with llama.cpp (see below).
- **Swift language server:** uses Xcode's `sourcekit-lsp` for autocomplete, errors as you type,
  ⌘-click to go to a definition, docs on hover, parameter hints, inferred-type labels, quick fixes and
  Format Document. Needs Xcode (or the Command Line Tools).
- **TypeScript / JavaScript language server:** the same help for `.ts`, `.tsx`, `.js` and friends, using
  `typescript-language-server`, so it understands the whole project: imports, `tsconfig.json` settings
  and path aliases, across packages. It's bundled and runs on AgentIDE's own Node, so there's nothing to
  install. It uses the project's own TypeScript when it has one in `node_modules`.
- **Guided plans:** ask for "a step-by-step plan for…". The tutor writes the plan (context, phases, numbered
  steps, each with a "done when" check), pins notes on the code for each step, and a guide bar walks you
  through it with Back / Check my work / Done — next step. Plans can be saved as Markdown.
- **⌘K inline edit:** select some code, describe the change you want, and review it before applying.
- **Learning Hub:**
  - Learning mode on/off.
  - How much the tutor gives away: hints first, balanced, or direct answers.
  - A roadmap of topics for the language you're learning.
  - One-click "Next lesson", "Check my exercises", "Explain the last error" and "Quiz me".
  - A list of concepts you've learned.

## VS Code extension

The tutor also runs inside VS Code. See [`vscode/README.md`](vscode/README.md) for installation,
configuration and testing. Its chat includes searchable history, find-in-chat, saved drafts, Markdown
export, copy/insert controls and guided plans with notes on your code. It also has things the app doesn't
yet: @ mentions, a usage ring with per-chat totals, memory between chats, a learning journal, and a
Connections screen for MCP servers such as Figma and Jira. Both have inline suggestions, hint ladders on
notes, the project rules file (`.agentide/rules.md`), and the OpenCode Go and NanoGPT subscriptions.

After installing the extension's development dependencies (`npm --prefix vscode install`), run
`npm test` from this folder for the extension typechecks, browser UI tests and VS Code integration tests.
The browser tests require Google Chrome; live AI subscription tests are opt-in.

## AI providers

Settings → AI Providers.

**Your subscription.** "Claude (your subscription)" and "ChatGPT (your subscription)" use your own plan,
with no API key, through the Claude Agent SDK and the Codex SDK. Click Sign in if Settings says you
aren't signed in. The tutor's tools reach them through a small MCP server inside the app
(`src/main/mcp-bridge.ts`).

**OpenCode Go and NanoGPT.** Built-in providers for both subscriptions: paste the key from your account.

**Any OpenAI-compatible API.** Presets for:

- OpenAI
- OpenRouter
- Anthropic and Gemini (through their OpenAI-compatible endpoints)
- Groq, Mistral, DeepSeek, Together, xAI
- Ollama and LM Studio (local)
- Any custom base URL, with extra headers if needed

**Your own FIM model (inline suggestions only).** "llama.cpp FIM (local)" talks to a local `llama-server`
running a fill-in-the-middle model, such as the one trained in `~/model-train`. Start it in a terminal:

    llama-server -m <model.gguf> --port 8012 -c 8192 -ngl 99 --cache-reuse 256

Settings shows whether the server is running and which model it serves, and the status bar shows the
model next to "Inline:". If the server is off, suggestions stay quiet (no pop-ups) and resume by
themselves once it starts. The prompt matches how the model was trained: the code before and after the
cursor, in the same layout llama.cpp's `/infill` builds (`src/shared/fim.ts`). Single-line mode stops at
the end of the line; multi-line mode shows up to 12 lines. Using other open files as extra context is
supported but off by default, as it did not help accuracy in testing. It is not a chat provider.

API keys are encrypted with the macOS Keychain. For models that don't support tool calling, untick
"Use tool calling". The tutor then marks notes with tags in its reply, and the app still pins them
into the editor.

## Layout

```
src/main        Electron main process: files, OpenAI-compatible streaming client, Claude / Codex agent
                SDKs and the MCP bridge for their tools, iOS build and run, terminal, settings
src/preload     safe bridge between the main process and the window (window.api)
src/renderer    React UI
  ai/           tutor loop (agent.ts), tools (tools.ts), prompt context, inline completions
  editor/       open files and models (workspace.ts), note cards in the editor (annotations.ts)
  components/   panels, chat, settings, explorer…
```
