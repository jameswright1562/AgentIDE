# AgentIDE — roadmap

What's left to do, ordered by priority. **P0** means fix before relying on the app day to day, **P1**
means it makes the app properly good, and **P2** is for later. Questions for you are welcome.

## Decisions (22 Oct 2026)

- **Audience:** just you, so signing, notarisation and auto-update move to P2.
- **Platform:** Mac only. Windows and Linux builds are dropped for now.
- **Swift:** iOS / SwiftUI soon. Simulator build-and-run moves up to P1, straight after `sourcekit-lsp`.
- **AI permissions:** notes and new lesson files happen automatically. Running code and direct edits
  need your confirmation.
- **Security:** out of scope for this repo. No sandboxing or hardening work is planned.

## Where it stands (22 Oct 2026)

These work and were tested end to end against LM Studio with `google/gemma-4-e4b`:

- **Editor:**
  - Monaco editor, tabs that shrink with "…", file explorer, search across files.
  - ⌘P to find a file, ⇧⌘P for commands.
  - Several terminals; F5 runs the current file.
  - Compiler errors become red squiggles and entries in the Problems tab.
- **Tutor:**
  - Opens files and pins note cards to lines: Apply, "I've done it — check my work", reveal solution.
  - Can also create lesson files, run code and record concepts.
- **Other AI features:**
  - Inline ghost-text suggestions (Tab accepts), including from your own local llama.cpp FIM model.
  - ⌘K inline edit.
  - A searchable model picker, in Settings and in the tutor header.
  - Presets for any OpenAI-compatible provider; API keys encrypted with the Keychain.
  - Your Claude or ChatGPT subscription through the agent SDKs (23 Oct, tested with Claude Haiku and
    GPT-5.6 Luna).
- **iOS:** SwiftUI projects build and run in the Simulator with F5, and the tutor can do it too (23 Oct).
- **Learning Hub:** roadmap, quick actions, concept tracker, learning mode and how much help to give.
- **Packaging:** builds as `release/mac-arm64/AgentIDE.app`.

## Done 26 Oct 2026 (VS Code extension, tested with the scripted server, Claude Haiku and Codex)

- [x] **Review and fixes** across the extension and the shared core: `edit_file` at the end of a file (it could
  glue text onto the last line or overwrite it), a hang when a subscription tool call failed, the providers list
  hiding the subscriptions once you added your own, run exit codes after a timed-out run, the MCP bridge's start-up
  port, settings reloads finishing out of order, Codex's usage overstating the context, and streaming doing far
  more work per update than needed (in the extension host and the webview).
- [x] **Animated text, as in the app:** streamed replies fade in word by word, status text shimmers, titles have a
  slow gradient, and lines the tutor touches glow briefly in the editor. The theme command also turns on the app's
  smooth cursor and scrolling. All of it respects reduced motion.
- [x] **OpenCode Go and NanoGPT subscriptions** as built-in providers (with Go's per-chat session header, and
  NanoGPT's subscription host and context sizes). Built-in providers now always show, even after you add your own.
- [x] **Connections (MCP) for Figma, Jira and Confluence**, and any MCP server: a Connections screen with a card per
  server, browser sign-in or API tokens, a choice of when the tutor asks before a tool call, and servers found in
  your Claude Code / Codex / opencode settings. Their tools reach every provider.
- [x] **Memory between chats:** the tutor saves preferences, goals and project facts with a `remember` tool; a
  Memory view to edit them.
- [x] **Inline suggestions in VS Code:** ghost text from your llama.cpp FIM model or a chat model, with its own
  model setting.
- [x] **The usage plan** (`PLAN-usage-ring-log-verbosity-leaner-turns-in.md`): the usage ring (saved per chat, with
  the chat's total and cost when known), the log level setting, and Claude / Codex turns that resume their session
  instead of resending the transcript.

## P0 — correctness and essentials

All done on 22 Oct 2026 and tested in the app with `google/gemma-4-e4b`.

- [x] **Ask before the AI runs code or edits files.** Before `run_file` or `edit_file`, the chat shows a
  card with the exact command, or the old and new lines. Buttons: Run / Apply edit, *Always allow until
  restart*, Skip. Notes and new lesson files stay automatic.
- [x] **Crash screen.** Each area (sidebar, editor, bottom panel, AI tutor, settings, palette, each note
  card) has its own crash screen with *Try again*, *Reload window* and *Details*. The rest of the window
  keeps working.
- [x] **Undo/Redo.** ⌘Z already worked from the keyboard, but Edit → Undo / Redo / Select All picked
  from the menu bar did nothing in the code editor. They now go to whatever has focus. Copy and paste
  were already fine in both the editor and the terminal.
- [x] **Keep chats across restarts.** Chats are saved per project in the app's data folder. The newest
  chat reopens on start, and a history button in the tutor header lists past chats (open or delete).
- [x] **Cut-off replies.** When a reply hits the token limit, a notice offers *Continue* or *Raise the
  limit*. It also explains when a "thinking" model used the whole limit before writing anything.
- [x] **Inline suggestion limits.** Only one request runs at a time (a new one cancels the old). Recent
  answers are cached (up to 100). After an error, suggestions pause for 30 s with a single message. And
  when the tutor and suggestions share a local server, suggestions wait while the tutor is replying.

## P1 — core IDE features

### Swift and iOS (decided: iOS / SwiftUI soon)

- [x] **`sourcekit-lsp` first** (done 23 Oct 2026, details under Code intelligence).
- [x] **Open SwiftUI projects** (done 23 Oct 2026). Finds an `.xcworkspace` / `.xcodeproj` at the top
  level or one level down. A title-bar chip ("MyApp › iPhone 18 Pro") picks the scheme and simulator,
  remembered per project. Swift packages aren't handled yet.
- [x] **Build and run in the iOS Simulator** (done 23 Oct 2026). F5 / ▶ builds with `xcodebuild`, boots
  the device, installs and launches the app, and streams `print()` output into the Run tab. Build
  errors go to Problems with squiggles; Stop closes the app. "Run Current File Only" still runs a single
  file. The tutor's `run_file` builds and launches the app too, behind the usual OK card.
  - "iOS: New SwiftUI App…" (also on the Welcome and Learn screens) makes a ready-to-build starter
    project. No code signing; any `.swift` file you add inside the app folder is compiled automatically.
  - Screenshot button (camera in the title bar) saves the Simulator screen to `~/Pictures/AgentIDE/`.
  - *Known gaps:* the screenshot isn't sent to the tutor yet. Live errors don't see an Xcode project's
    other files, so a type from another file can show a false "Cannot find … in scope" (real builds are
    fine; fixing it needs a `buildServer.json`). Workspaces with CocoaPods and projects with several
    app targets are untested. Xcode 27 has no Simulator.app, so the device window opens in DeviceHub.
- [ ] **A tutor track for SwiftUI:** views, `@State` / `@Binding`, lists and navigation, a first small
  app.

### Code intelligence

- [x] **Swift language server (`sourcekit-lsp`)**, done 23 Oct 2026. Works on loose lesson files with no
  project setup:
  - autocomplete
  - errors as you type (in the editor and the Problems tab, and shared with the tutor)
  - go to definition (⌘-click / F12), including into Swift's own library as a read-only tab
  - hover docs and parameter hints
  - inferred-type labels (`let name: String`)
  - quick fixes (e.g. "Change 'let' to 'var'")
  - Format Document (⇧⌥F)

  A status-bar item shows the server's state; click it to restart. You can turn it off in
  Settings → Editor.
  - *Known limit (sourcekit-lsp):* in script-style files, after a top-level statement such as
    `score = score + 10`, go-to-definition on standard-library names like `print` returns nothing.
    Hover docs still work, and so does go-to-definition on your own names.
- [x] **TypeScript and JavaScript language server (`typescript-language-server`)**, done 23 Oct 2026. Built
  for a large TypeScript monorepo (cloud functions and a web app), and it works on any folder:
  - autocomplete that knows the whole project, including adding the `import` line for you
  - errors as you type (editor, Problems tab, and shared with the tutor), real ones only: unused code
    shows faded rather than as a problem
  - go to definition (⌘-click / F12) across files and packages, e.g. from a function into
    a shared package, and through path aliases
  - hover docs, parameter hints, quick fixes, Format Document (⇧⌥F)
  - faint labels for inferred types and argument names (turned off by "Show inferred types")
  - works on `.ts .tsx .js .jsx .mjs .cjs .mts .cts`. It needs no Node on your Mac: it runs on
    AgentIDE's own copy.
  - uses the folder's own `node_modules/typescript` when it has one, so errors match what the project
    builds with, otherwise a bundled TypeScript 6. Each file is checked with its nearest `tsconfig.json`.
  - Monaco's own TypeScript help (one file at a time, no project, so it invented errors) is switched off
    while the server is on, and comes back if you turn the server off in Settings → Editor.
  - A "TypeScript" item in the status bar shows its state; click it to restart. If it can't start you get
    a short message, not a crash.
  - *Known limits:* one server per workspace folder, so nested packages use the folder's top-level TypeScript;
    a package on a different TypeScript version can get false errors that way. A package whose dependencies
    aren't installed shows real "Cannot find module" errors. Find references, rename and the outline aren't
    wired up yet (see below), so those are off for TypeScript for now. Format Document uses TypeScript's own
    style, not Prettier. The server takes a few hundred MB on a large monorepo. Switching the setting while the app is
    running needs a restart to switch Monaco's own help fully.
- [ ] Language servers for Python (pyright) and others, through the same bridge.
- [ ] Format on save (`swift-format`, prettier, black). Manual Format Document works for Swift.
- [ ] Rename a symbol and find its references (via the language server).

### Editor and workspace

- [x] **Multi-folder workspaces** (done 23 Oct 2026), e.g. a web app + `ios` together:
  - File → Open Workspace… opens a VS Code `.code-workspace` file (comments allowed). Add Folder to
    Workspace… and Save Workspace As… build one up; right-click a folder to remove it, or a
    `.code-workspace` file to open it.
  - The Explorer shows each folder as a section. Search, ⌘P and the tutor cover every folder; paths read
    as `ios/Sources/…` and `web/src/…`.
  - Each folder gets its own Swift and TypeScript language server, so `ios/buildServer.json` (SweetPad) is
    used and cross-module types resolve.
  - The tutor follows each repo's `CLAUDE.md` / `AGENTS.md`: top-level ones always, nested ones (e.g.
    `web/packages/app/CLAUDE.md`) when you're working under them, and it's told where the
    rest are.
  - F5 builds the iOS app only for files in the app's folder; other files run on their own.
  - Notes, plans, chats and open tabs are kept per workspace and carried over when you add or remove
    folders or save it under a new name. Recent workspaces appear on the Welcome screen.
  - *Not yet:* the workspace file's own `settings` are ignored.
- [ ] Split editor: two files side by side.
- [ ] A diff view for tutor and ⌘K edits, instead of only showing the replacement code. (Done in the VS Code
  extension on 26 Oct 2026: **Compare** on an edit card opens VS Code's diff view.)
- [ ] **Git:** changed files in the explorer, diff, stage, commit, branches.
- [ ] Find and replace across files.
- [ ] Drag and drop in the explorer, and multi-select.
- [ ] Open a file by dragging it onto the window, and "Open Recent" in the File menu.
- [ ] A light theme and a theme picker.
- [ ] **Windows-style keymap option:** Home/End go to the start/end of the line, Ctrl+Backspace deletes a
  word, Windows-like word movement. Shortcuts editable in Settings.
- [ ] Remember window size and position.

### AI

- [x] **Run commands for the tutor** (done 23 Oct 2026). A `run_command` tool lets the tutor run things like
  `git status`, `git log` or `gh pr view` in a workspace folder. Every command shows on an OK card with the
  folder and the reason, with only Run and Skip: no "always allow". Output streams into the Run tab and goes
  back to the tutor (2-minute limit; pagers off so `git`/`gh` don't wait for a key). Tested with Claude Haiku
  on a multi-folder TypeScript and iOS workspace: both approved commands ran, and a skipped one was reported honestly.
  - *Worth knowing:* "Always allow until restart" on an edit card lets the tutor edit any file without asking
    again until you restart AgentIDE.

- [x] **The tutor as a VS Code extension** (done 23 Oct 2026, in `vscode/`). Chat in the sidebar, notes as
  comment threads on the code, guided plans as a tree view, Claude / ChatGPT subscriptions and any
  OpenAI-compatible API. The tutor's logic now lives in `src/core/` and runs against a small `Host`
  interface, so the app and the extension share the chat loop, tools, system prompt and plan logic.
  Packages to a `.vsix` with `npm run package` (in `vscode/`). Inline ghost text arrived on 26 Oct 2026.
  *Not yet:* Xcode / Simulator runs (the extension runs single files).

- [x] **Use your Claude or ChatGPT subscription** (done 23 Oct 2026). Two providers in Settings → AI
  Providers chat through your own plan instead of an API key:
  - **Claude** through the Claude Agent SDK, **ChatGPT** through the Codex SDK. Both ship their own
    `claude` / `codex` program, so nothing else needs installing; they use the sign-in those keep on
    this Mac. Settings shows who you're signed in as, with Sign in / Switch account buttons.
  - The SDKs' own tools (shell, file edits, browser…) are switched off. The tutor's IDE tools reach
    them through a small MCP server inside AgentIDE, so notes, plans, runs and OK cards work the same
    as with any other provider. Your own Codex MCP servers and plugins are switched off for these runs.
  - Model lists come from your account (Codex) or the Claude model names. Tested: Claude Haiku and
    GPT-5.6 Luna both pinned notes, made a guided plan, and ran code after the OK card.
  - *Known limits:* replies take a few seconds to start (the SDK starts a process each turn). Ghost-text
    suggestions skip these providers for that reason. Earlier turns are sent as a transcript each time.
    Codex saves each turn as a session in `~/.codex/sessions`, so they appear in `codex resume`.

- [x] **Fast inline suggestions from your own llama.cpp FIM model** (done 23 Oct 2026). A new
  "llama.cpp FIM (local)" provider, for ghost text only:
  - Uses the same prompt layout the model was trained on (the code around the cursor, wrapped as
    llama.cpp's `/infill` does). Checked byte for byte against `build_dataset.py` and `preview.py`
    on real files. The training data never used the real file name for the current file (it is always
    the word `filename`), and a test on files the model had not seen showed the real path did not help.
  - Line mode stops at the end of the line; multi-line mode shows up to 12 lines and stops before it
    starts re-typing code that already follows the cursor. Typing cancels the last request.
  - Settings shows if the server is running and which model it serves; the status bar shows the model,
    or a quiet "server off" and resumes by itself. New installs use it by default; existing settings
    switch to it once, if the server is already running.
  - Speed on this Mac with the 1.5B model: about 60 ms for the model on a short line, 200 to 350 ms from
    keystroke to ghost text, a few hundred ms to about 1.2 s for a multi-line block.
  - Still to do: tune the model further, and try other open files as context if a future model gains
    from them.

- [x] **Guided plans** (done 23 Oct 2026). Ask "Make a step-by-step plan for…" (or use the Plan sidebar). The
  tutor:
  - reads the code, then writes a plan modelled on the "iOS onboarding flow" plan: what we're building, why
    this order, open questions, out of scope, then numbered steps grouped into phases, each with the
    file, the exact change, the reason and a "Done when" check
  - pins notes on the exact lines for each step; a step's notes only show while you're on that step

  A guide bar above the editor walks you through it: Back, Explain this step / Show me where, Check my
  work, Done — next step. The plan is saved per project and can be saved as `PLAN-….md`.
  - *Known limit:* small local models sometimes claim code "runs" without running it. The prompt now
    forbids this, but bigger models follow plans and checks more reliably.

- [x] **@ mentions in chat** (`@file`, `@selection`, `@errors`, `@terminal`) to choose the context
  precisely. Done in the VS Code extension on 26 Oct 2026; not yet in the app.
- [ ] Paste screenshots into chat, for models that accept images.
- [ ] **Agent mode:** multi-file changes shown as a reviewable diff, with checkpoints you can undo.
- [x] **Project rules file** (`.agentide/rules.md`) added to the tutor's instructions, e.g. "use
  SwiftUI, avoid force-unwraps". Done 26 Oct 2026 (shared code, so in both).
- [x] Show token use and cost per chat. Done in the VS Code extension on 26 Oct 2026: the usage ring's tooltip
  adds up the chat, with the price when the provider reports one (OpenRouter, Claude). No price table yet.
- [ ] Prompt caching, for providers that support it. (Partly done 26 Oct 2026: Claude and ChatGPT subscription
  chats resume their session, so earlier turns are read from the cache. The live workspace snapshot still sits
  in the system prompt, which limits caching for API providers.)
- [ ] Search over the whole codebase (embeddings), so the AI finds relevant code in big projects.
- [x] MCP (Model Context Protocol) support, so the AI can use external tools. Done in the VS Code extension on
  26 Oct 2026 (the Connections screen); the app still only passes your Claude Code / Codex servers to those two
  subscriptions.
- [ ] Choose a model per task: a cheap one for inline suggestions, a strong one for the tutor (partly
  done: suggestions have their own provider and model in both, including your own local FIM model), another
  for ⌘K.
- [ ] Inline suggestions that predict your next edit, not just text at the cursor.

## P1 — learning features

- [x] **Hint ladder on each note:** Hint 1 → Hint 2 → Solution, instead of a single reveal. Done 26 Oct 2026
  in both: `annotate_code` takes up to three `hints`, and the note opens them one at a time.
- [ ] **Auto-graded exercises:** the tutor writes tests (Swift Testing / XCTest) for each exercise, and
  a "Check" button runs them and shows pass/fail per exercise.
- [ ] **Explain on hover:** hover a Swift keyword or API (`guard`, `Optional`, `map`) for a plain-English
  explanation, cached so it's instant.
- [ ] **Review:** concepts come back as short quizzes on a spaced-repetition schedule.
- [ ] **Line-by-line results:** show each line's value next to it as you type, like an Xcode
  Playground.
- [ ] **Explain errors automatically** when a run fails in learning mode (setting, off by default to
  save tokens).
- [x] **Learning journal:** export all notes and concepts to Markdown. Done in the VS Code extension on
  26 Oct 2026 (with memories and plans too); not yet in the app.
- [ ] **Progress page:** concepts over time, streaks, exercises passed.
- [ ] Roadmaps built from your goal (e.g. "a SwiftUI workout tracker"), not just the fixed list.

## P2 — later

- [ ] SwiftUI live previews (hard: needs Xcode's preview tooling or a rebuild-and-screenshot loop).
- [ ] Code-signing and notarisation (only needed if others will use it), and automatic updates.
- [ ] *(Dropped for now)* Windows and Linux builds.
- [ ] Plugins and extensions.
- [ ] Settings sync between machines.
- [ ] Automated tests: unit tests for the tools and the stream parser, and end-to-end tests that drive
  the app (as I did with the DevTools protocol while testing).
- [ ] Split the 9 MB renderer bundle to start faster: load Monaco language workers and other heavy
  parts only when needed.

## Open questions for you

1. Day to day, will you use local models (LM Studio) or a cloud provider? Small local models need
   simpler prompts and fewer tools; cloud models can do agent-style multi-file work.
2. Do you want Git built in, or will you use the terminal or another app for Git?
3. Should the shortcuts copy Windows/VS Code exactly (Ctrl+Shift+P etc. on your Ctrl key), or is the
   current setup fine?
