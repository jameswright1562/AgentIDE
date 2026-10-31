import { get, set, saveSettings, toast } from './store'
import { addFolderToWorkspace, closeTab, getEditor, openFile, openFolder, openWorkspaceFile, saveAll, saveFile, saveWorkspaceAs, workspaceName } from './editor/workspace'
import { runFile } from './run'
import { refreshIos, screenshotSimulator } from './ios'
import { askTutor, focusChat, newChat } from './ai/agent'
import { clearNotes } from './editor/annotations'
import { exportPlan, finishAndNext, goToStep } from './plan'
import type { InlineMode } from '@shared/types'

export interface Command {
  id: string
  label: string
  keys?: string // shown in the palette, e.g. ⌘S
  run: () => void
}

export async function pickFolder(): Promise<void> {
  const p = await window.api.openFolderDialog()
  if (p) await openFolder(p)
}

export async function pickWorkspace(): Promise<void> {
  const p = await window.api.openWorkspaceDialog()
  if (p) await openWorkspaceFile(p)
}

export async function pickFolderToAdd(): Promise<void> {
  const p = await window.api.openFolderDialog('Add Folder to Workspace')
  if (p) await addFolderToWorkspace(p)
}

export async function pickSaveWorkspace(): Promise<void> {
  const { folders, workspaceFile } = get()
  if (!folders.length) return toast('Open a folder first')
  const dir = workspaceFile ? workspaceFile.replace(/\/[^/]*$/, '') : folders[0].path.replace(/\/[^/]*$/, '')
  const p = await window.api.saveWorkspaceDialog(`${dir}/${workspaceName().replace(/ \+ /g, '-')}.code-workspace`)
  if (p) await saveWorkspaceAs(p)
}

export async function newLearningProject(language = get().settings?.learning.language || 'Swift'): Promise<void> {
  const dir = await window.api.createLearningProject(language)
  if (!dir) return
  await openFolder(dir)
  const files = await window.api.listAllFiles(dir)
  const first = files.find((f) => /^01-/.test(f))
  if (first) await openFile(dir + '/' + first)
  set({ sidebarView: 'learn', sidebarVisible: true })
  toast(`Created ${dir.split('/').pop()} — press F5 to run, ⌘L to ask the tutor`)
}

// Creates a minimal SwiftUI iOS app (src/main/swiftui-starter.ts), opens it and shows ContentView.
export async function newSwiftUIApp(): Promise<void> {
  const dir = await window.api.createSwiftUIApp()
  if (!dir) return
  await openFolder(dir)
  const files = await window.api.listAllFiles(dir)
  const first = files.find((f) => f.endsWith('ContentView.swift'))
  if (first) await openFile(dir + '/' + first)
  toast(`Created ${dir.split('/').pop()}: press F5 to build and run it in the Simulator`)
}

export async function newFile(): Promise<void> {
  const root = get().root
  if (!root) return toast('Open a folder first')
  const name = prompt('New file name (relative to the project):')
  if (!name) return
  const path = root + '/' + name.replace(/^\/+/, '')
  try {
    await window.api.createFile(path, '')
    set({ fsVersion: get().fsVersion + 1 })
    await openFile(path)
  } catch (e) {
    toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }
}

const cycleInline = () => {
  const s = get().settings!
  const order: InlineMode[] = ['off', 'line', 'block']
  const mode = order[(order.indexOf(s.inline.mode) + 1) % order.length]
  saveSettings({ inline: { ...s.inline, mode } })
  toast(`Inline suggestions: ${mode === 'off' ? 'off' : mode === 'line' ? 'single line' : 'multi-line'}`)
}

const explainSelection = (verb: string) => () => {
  const ed = getEditor()
  const sel = ed?.getSelection()
  if (!ed || !sel) return
  const what = sel.isEmpty() ? `line ${sel.startLineNumber}` : `lines ${sel.startLineNumber}-${sel.endLineNumber}`
  askTutor(`${verb} ${what}.`)
}

export const commands: Command[] = [
  { id: 'openFolder', label: 'File: Open Folder…', keys: '⌘O', run: pickFolder },
  { id: 'openWorkspace', label: 'File: Open Workspace (.code-workspace)…', run: pickWorkspace },
  { id: 'addFolder', label: 'File: Add Folder to Workspace…', run: pickFolderToAdd },
  { id: 'saveWorkspace', label: 'File: Save Workspace As…', run: pickSaveWorkspace },
  { id: 'newFile', label: 'File: New File…', keys: '⌘N', run: newFile },
  { id: 'newLearningProject', label: 'Learn: New Learning Project…', run: () => newLearningProject() },
  { id: 'newSwiftUIApp', label: 'iOS: New SwiftUI App…', run: newSwiftUIApp },
  { id: 'save', label: 'File: Save', keys: '⌘S', run: () => saveFile() },
  { id: 'saveAll', label: 'File: Save All', keys: '⌥⌘S', run: saveAll },
  { id: 'closeTab', label: 'File: Close Tab', keys: '⌘W', run: () => closeTab() },
  { id: 'quickOpen', label: 'Go to File…', keys: '⌘P', run: () => set({ overlay: 'quickOpen' }) },
  { id: 'palette', label: 'Show All Commands', keys: '⇧⌘P', run: () => set({ overlay: 'palette' }) },
  { id: 'settings', label: 'Preferences: Open Settings', keys: '⌘,', run: () => set({ overlay: 'settings', settingsTab: 'providers' }) },
  { id: 'toggleSidebar', label: 'View: Toggle Sidebar', keys: '⌘B', run: () => set({ sidebarVisible: !get().sidebarVisible }) },
  { id: 'togglePanel', label: 'View: Toggle Panel', keys: '⌘J', run: () => set({ panelVisible: !get().panelVisible }) },
  { id: 'toggleChat', label: 'View: Toggle AI Tutor', keys: '⌘L', run: () => (get().chatVisible ? set({ chatVisible: false }) : focusChat()) },
  { id: 'focusChat', label: 'AI: Ask the Tutor', keys: '⌘L', run: () => focusChat() },
  { id: 'terminal', label: 'View: Terminal', keys: '⌃`', run: () => set({ panelVisible: true, panelTab: 'terminal' }) },
  { id: 'search', label: 'View: Search in Files', keys: '⇧⌘F', run: () => set({ sidebarVisible: true, sidebarView: 'search' }) },
  { id: 'explorer', label: 'View: Explorer', keys: '⇧⌘E', run: () => set({ sidebarVisible: true, sidebarView: 'explorer' }) },
  { id: 'learn', label: 'View: Learning Hub', run: () => set({ sidebarVisible: true, sidebarView: 'learn' }) },
  { id: 'run', label: 'Run: Run Current File (or the iOS app)', keys: 'F5', run: () => runFile() },
  { id: 'runScript', label: 'Run: Run Current File Only (not the iOS app)', run: () => runFile(undefined, { script: true }) },
  { id: 'iosPick', label: 'iOS: Choose Scheme and Simulator…', run: () => (get().ios.project ? set({ ios: { ...get().ios, menuOpen: true } }) : toast('Open a folder that contains an Xcode project')) },
  { id: 'iosScreenshot', label: 'iOS: Take Simulator Screenshot', run: () => (get().ios.project ? screenshotSimulator() : toast('Open a folder that contains an Xcode project')) },
  { id: 'iosRefresh', label: 'iOS: Reload Schemes and Simulators', run: () => refreshIos() },
  { id: 'inlineEdit', label: 'AI: Edit Selection with Instruction', keys: '⌘K', run: () => window.dispatchEvent(new CustomEvent('inline-edit')) },
  { id: 'cycleInline', label: 'AI: Cycle Inline Suggestions (off / line / block)', run: cycleInline },
  { id: 'triggerInline', label: 'AI: Trigger Inline Suggestion', keys: '⌥\\', run: () => getEditor()?.trigger('cmd', 'editor.action.inlineSuggest.trigger', {}) },
  { id: 'explain', label: 'Tutor: Explain Selection', run: explainSelection('Explain') },
  { id: 'whyWrong', label: "Tutor: Why Doesn't This Work?", run: explainSelection("Why doesn't this work? Point me at the problem in") },
  { id: 'review', label: 'Tutor: Review This File', run: () => askTutor('Review this file. Leave notes on anything I should improve and explain why.') },
  { id: 'nextLesson', label: 'Tutor: Give Me the Next Lesson', run: () => askTutor('Give me the next lesson as a new file, building on what I already know.') },
  { id: 'quiz', label: 'Tutor: Quiz Me', run: () => askTutor('Quiz me with 3 short questions on what I have learned so far. One at a time.') },
  { id: 'explainError', label: 'Tutor: Explain the Last Error', run: () => askTutor('Explain the error from my last run and point me at the line to fix.') },
  { id: 'makePlan', label: 'Plan: Make a Step-by-Step Plan…', run: () => focusChat('Make a step-by-step plan for: ') },
  { id: 'planNext', label: 'Plan: Done — Next Step', run: () => finishAndNext() },
  { id: 'planBack', label: 'Plan: Previous Step', run: () => get().plan && goToStep(get().plan!.current - 1) },
  { id: 'planShow', label: 'View: Plan', run: () => set({ sidebarVisible: true, sidebarView: 'plan' }) },
  { id: 'planExport', label: 'Plan: Save as Markdown', run: () => exportPlan() },
  { id: 'clearNotes', label: 'Tutor: Clear All Notes', run: () => clearNotes() },
  { id: 'newChat', label: 'AI: New Chat', run: newChat },
  { id: 'toggleLearning', label: 'Learn: Toggle Learning Mode', run: () => {
      const s = get().settings!
      saveSettings({ learning: { ...s.learning, enabled: !s.learning.enabled } })
      toast(`Learning mode ${s.learning.enabled ? 'off' : 'on'}`)
    } },
  { id: 'undo', label: 'Edit: Undo', keys: '⌘Z', run: () => editCommand('undo') },
  { id: 'redo', label: 'Edit: Redo', keys: '⇧⌘Z', run: () => editCommand('redo') },
  { id: 'selectAll', label: 'Edit: Select All', keys: '⌘A', run: () => editCommand('selectAll') },
  { id: 'devtools', label: 'Developer: Reload Window', run: () => location.reload() }
]

// Edit-menu actions: send them to whatever has focus (the code editor, a terminal, or a text box).
function editCommand(cmd: 'undo' | 'redo' | 'selectAll'): void {
  const ed = getEditor()
  const el = document.activeElement as HTMLElement | null
  if (ed && (ed.hasTextFocus() || el?.closest('.monaco-editor'))) {
    ed.trigger('menu', cmd === 'selectAll' ? 'editor.action.selectAll' : cmd, null)
    return
  }
  if (el?.closest('.xterm')) {
    if (cmd === 'selectAll') window.dispatchEvent(new CustomEvent('terminal-select-all'))
    return
  }
  document.execCommand(cmd)
}

export const runCommand = (id: string) => commands.find((c) => c.id === id)?.run()

// Physical Ctrl on the user's keyboard sends ⌘ (Cmd), so these read as Ctrl+S etc. for them.
export function handleKey(e: KeyboardEvent): boolean {
  const mod = e.metaKey || (window.api.platform !== 'darwin' && e.ctrlKey)
  const k = e.key.toLowerCase()
  const map: [boolean, string][] = [
    [mod && !e.shiftKey && !e.altKey && k === 's', 'save'],
    [mod && e.altKey && k === 's', 'saveAll'],
    [mod && !e.shiftKey && k === 'p', 'quickOpen'],
    [mod && e.shiftKey && k === 'p', 'palette'],
    [mod && k === 'o', 'openFolder'],
    [mod && !e.shiftKey && k === 'n', 'newFile'],
    [mod && k === 'w', 'closeTab'],
    [mod && k === ',', 'settings'],
    [mod && !e.shiftKey && k === 'b', 'toggleSidebar'],
    [mod && k === 'j', 'togglePanel'],
    [mod && !e.shiftKey && k === 'l', 'toggleChat'],
    [mod && e.shiftKey && k === 'f', 'search'],
    [mod && e.shiftKey && k === 'e', 'explorer'],
    [e.ctrlKey && (e.key === '`' || e.code === 'Backquote'), 'terminal'],
    [e.key === 'F5', 'run'],
    [mod && !e.shiftKey && k === 'k', 'inlineEdit']
  ]
  const hit = map.find(([cond]) => cond)
  if (!hit) return false
  runCommand(hit[1])
  return true
}
