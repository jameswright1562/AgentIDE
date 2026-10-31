// Runs the current file in a pseudo-terminal (so readLine() etc. work), captures
// the output for the tutor, and turns compiler errors into editor squiggles.
import { monaco } from './monaco'
import { get, set, toast, folderOf, type Problem } from './store'
import { getModel, saveAll, saveFile, uri } from './editor/workspace'
import { iosRunLabel, selectedDevice } from './ios'

export const RUN_ID = 'run'
let raw = ''
const listeners = new Set<(d: string) => void>()
let size = { cols: 120, rows: 24 }
let pending: ((r: { code: number | null; output: string }) => void) | null = null

export const runBuffer = () => raw
export const onRunData = (fn: (d: string) => void) => (listeners.add(fn), () => listeners.delete(fn))
export const setRunSize = (cols: number, rows: number) => (size = { cols, rows })

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\r/g, '')

window.api.onTermData((id, d) => {
  if (id !== RUN_ID) return
  raw += d
  listeners.forEach((l) => l(d))
  const output = (get().run.output + stripAnsi(d)).slice(-60000)
  set({ run: { ...get().run, output } })
})

window.api.onTermExit((id, code) => {
  if (id !== RUN_ID) return
  const r = get().run
  set({ run: { ...r, state: 'done', code } })
  const banner = `\r\n\x1b[2m── finished with exit code ${code} ──\x1b[0m\r\n`
  raw += banner
  listeners.forEach((l) => l(banner))
  const problems = parseProblems(r.output)
  applyProblems(problems)
  pending?.({ code, output: r.output })
  pending = null
})

type RunOutcome = { code: number | null; output: string; launched?: boolean }

// Starts `command` in the Run tab's pty. Resolves when it exits.
async function startRun(cmd: { command: string; cwd: string }, shown: string, path: string | null, ios = false): Promise<RunOutcome> {
  pending?.({ code: null, output: get().run.output })
  const header = `\x1b[38;5;111m▶ ${shown}\x1b[0m\r\n`
  raw = header
  listeners.forEach((l) => l('\x1bc' + header))
  set({ run: { state: 'running', command: shown, output: '', code: null, path, ios }, panelVisible: true, panelTab: 'run' })
  await window.api.termCreate(RUN_ID, cmd.cwd, size.cols, size.rows, cmd.command)
  return new Promise((resolve) => {
    pending = resolve
  })
}

// The tutor's run_command, in the Run tab. Pagers are off so git/gh don't wait for a keypress.
export function runShellForTutor(command: string, cwd: string): Promise<RunOutcome> {
  return startRun({ command: `export PAGER=cat GIT_PAGER=cat GH_PAGER=cat; ${command}`, cwd }, command, null)
}

const cleanError = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

// In an iOS project Run builds the app and launches it in the Simulator; `script` runs just the current file instead.
// In a workspace with several folders, that only applies to files in the app's folder.
export function runsIosApp(path: string | null): boolean {
  const { project, root } = get().ios
  return !!project && (!path || get().folders.length < 2 || folderOf(path)?.path === root)
}

export async function runFile(path = get().activePath, opts: { script?: boolean } = {}): Promise<RunOutcome> {
  if (!opts.script && runsIosApp(path)) return runIosApp()
  if (!path) {
    toast('Open a file to run it')
    return { code: null, output: '' }
  }
  if (get().dirty[path]) await saveFile(path)
  let cmd: { command: string; cwd: string }
  try {
    cmd = await window.api.runCommand(path, folderOf(path)?.path ?? get().root ?? undefined)
  } catch (e) {
    toast(cleanError(e))
    return { code: null, output: '' }
  }
  return startRun(cmd, cmd.command, path)
}

// xcodebuild, then install + launch in the Simulator with the app's print() output streaming into the Run tab.
// Stop closes the app too (the script's exit trap, see src/main/ios.ts).
async function runIosApp(): Promise<RunOutcome> {
  const { project, scheme, root } = get().ios
  const device = selectedDevice()
  if (!project || !root) return { code: null, output: '' }
  if (!scheme) {
    toast('No scheme found: open the project in Xcode once, or check the Run tab for xcodebuild errors')
    return { code: null, output: '' }
  }
  if (!device) {
    toast('No iPhone/iPad simulator found. Install one in Xcode (Settings › Components)')
    return { code: null, output: '' }
  }
  await saveAll()
  let plan
  try {
    plan = await window.api.iosRunPlan(root, project, scheme, device)
  } catch (e) {
    toast(cleanError(e))
    return { code: null, output: '' }
  }
  return startRun(plan, iosRunLabel(), null, true)
}

// For the tutor. The app keeps running after it launches, so the run never "finishes":
// give it a few seconds after the launch line, then report what the console printed.
export function runIosForTutor(): Promise<RunOutcome> {
  return new Promise((resolve) => {
    let launchedAt = 0
    const timer = setInterval(() => {
      const out = get().run.output
      if (!launchedAt && /Launching \S+ \(press Stop/.test(out)) launchedAt = Date.now()
      if (launchedAt && Date.now() - launchedAt > 4000) finish({ code: null, output: out, launched: true })
      else if (Date.now() - started > 300000) finish({ code: null, output: out + '\n[still building after 5 minutes]' })
    }, 500)
    const started = Date.now()
    const finish = (r: RunOutcome) => {
      clearInterval(timer)
      resolve(r)
    }
    runIosApp().then(finish)
  })
}

export function stopRun(): void {
  window.api.termKill(RUN_ID)
  set({ run: { ...get().run, state: 'done' } })
}

// file:line:col: error: message  (swiftc, clang, gcc, go, rustc-ish) and Python tracebacks
export function parseProblems(output: string): Problem[] {
  const out: Problem[] = []
  const re = /^(\/[^:\n]+):(\d+):(?:(\d+):)?\s*(error|warning|note|fatal error)?:?\s*(.+)$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(output))) {
    if (!m[4] && !/error/i.test(m[5])) continue
    const severity = m[4] === 'warning' ? 'warning' : m[4] === 'note' ? 'info' : 'error'
    out.push({ path: m[1], line: +m[2], col: m[3] ? +m[3] : 1, severity, message: m[5].trim() })
  }
  const py = [...output.matchAll(/File "([^"]+)", line (\d+)/g)]
  if (py.length) {
    const last = py[py.length - 1]
    const msg = output.trim().split('\n').pop() || 'Error'
    out.push({ path: last[1], line: +last[2], col: 1, severity: 'error', message: msg })
  }
  return out.filter((p, i) => out.findIndex((q) => q.path === p.path && q.line === p.line && q.message === p.message) === i)
}

function applyProblems(problems: Problem[]): void {
  for (const m of monaco.editor.getModels()) monaco.editor.setModelMarkers(m, 'run', [])
  const byPath = new Map<string, Problem[]>()
  for (const p of problems) byPath.set(p.path, [...(byPath.get(p.path) || []), p])
  for (const [path, list] of byPath) {
    const model = getModel(path) || monaco.editor.getModel(uri(path))
    if (!model) continue
    monaco.editor.setModelMarkers(
      model,
      'run',
      list.map((p) => ({
        startLineNumber: p.line,
        startColumn: p.col,
        endLineNumber: p.line,
        endColumn: model.getLineMaxColumn(Math.min(p.line, model.getLineCount())),
        message: p.message,
        severity: p.severity === 'error' ? monaco.MarkerSeverity.Error : p.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info
      }))
    )
  }
  set({ problems })
}

// Run any shell command in the Run tab (used for signing in to Claude / ChatGPT).
export function runInPanel(command: string, cwd?: string): void {
  void startRun({ command, cwd: cwd || get().root || '' }, command, null)
}
