// run_file for the tutor: run the file in an integrated terminal and capture what it prints.
// With shell integration (the default for zsh/bash/fish) the user gets their normal terminal, with
// real input; without it we fall back to a plain child process shown in a pseudo-terminal.
import * as vscode from 'vscode'
import { spawn, type ChildProcess } from 'child_process'
import { runCommandFor, shellQuote } from '../../src/main/runner'
import type { LastRun, RunOutcome } from '../../src/core/host'

const TERMINAL = 'AgentIDE Run'
const LIMIT_MS = 60_000
const COMMAND_LIMIT_MS = 120_000
const SHELL_START_MS = 15_000 // how long a new terminal's shell gets to start and report its commands
// OSC sequences (VS Code's shell integration marks) and colour codes
const clean = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '')

export class Runner {
  last: LastRun | null = null
  via: 'terminal' | 'process' | null = null // how the last run was captured
  forceProcess = false // tests: skip shell integration
  private terminal: vscode.Terminal | undefined // a real shell, reused between runs
  private pseudo: vscode.Terminal | undefined // the fallback's pseudo-terminal
  private noIntegration = false // the shell never reported its commands: go straight to the fallback

  constructor(ctx: vscode.ExtensionContext) {
    ctx.subscriptions.push(
      vscode.window.onDidCloseTerminal((t) => {
        if (t === this.terminal) this.terminal = undefined
        if (t === this.pseudo) this.pseudo = undefined
      })
    )
  }

  describe(file: string, root?: string): { command: string; cwd: string } {
    return runCommandFor(file, root)
  }

  async run(file: string, root?: string): Promise<RunOutcome> {
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file)
    if (doc?.isDirty) await doc.save()
    const { command, cwd } = this.describe(file, root)
    return this.execute(command, cwd, command, LIMIT_MS)
  }

  // The tutor's run_command. Pagers are off so git/gh don't wait for a keypress.
  // `&&`, not `;`: the shell runs it as `cd <cwd> && …`, and a failed cd must stop it there.
  command(command: string, cwd: string): Promise<RunOutcome> {
    return this.execute(`export PAGER=cat GIT_PAGER=cat GH_PAGER=cat && ${command}`, cwd, command, COMMAND_LIMIT_MS)
  }

  private execute(command: string, cwd: string, shown: string, limit: number): Promise<RunOutcome> {
    this.last = { command: shown, state: 'running', code: null, output: '' }
    const exec = (this.forceProcess ? Promise.resolve(null) : this.viaShellIntegration(command, cwd))
      .then((r) => (this.via = r ? 'terminal' : 'process') && (r ?? this.viaChildProcess(command, cwd)))
      .then((r) => {
        this.last = { command: shown, state: 'done', code: r.code, output: r.output }
        return r
      })
    // Like the app: after the limit report what we have and leave the program running.
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<RunOutcome>((resolve) => {
      timer = setTimeout(() => resolve({ code: null, output: (this.last?.output ?? '') + `\n[still running after ${limit / 1000}s]` }), limit)
    })
    return Promise.race([exec, late]).finally(() => clearTimeout(timer))
  }

  // --- the integrated terminal, if its shell reports command output

  private async viaShellIntegration(command: string, cwd: string): Promise<RunOutcome | null> {
    if (this.noIntegration) return null
    // Turned off in settings: it will never report, so don't wait for it.
    if (vscode.workspace.getConfiguration('terminal.integrated').get('shellIntegration.enabled') === false) {
      this.noIntegration = true
      return null
    }
    const fresh = !this.terminal
    const terminal = this.terminal ?? (this.terminal = vscode.window.createTerminal({ name: TERMINAL, cwd }))
    terminal.show(true)
    // A new shell first runs its start-up files (nvm, oh-my-zsh…), which can take several seconds.
    const si = terminal.shellIntegration ?? (await waitForIntegration(terminal, fresh ? SHELL_START_MS : 4000))
    if (!si) {
      // Don't wait again on every run, and don't leave an idle terminal beside the fallback's.
      this.noIntegration = true
      this.terminal = undefined
      terminal.dispose()
      return null
    }
    let output = ''
    let execution: vscode.TerminalShellExecution | undefined
    // Only our own command's end counts: executeCommand interrupts a program still running from an
    // earlier run, and that program's end event arrives after we start listening.
    const exit = new Promise<number | undefined>((resolve) => {
      const sub = vscode.window.onDidEndTerminalShellExecution((e) => {
        if (e.terminal !== terminal || e.execution !== execution) return
        sub.dispose()
        resolve(e.exitCode)
      })
    })
    execution = si.executeCommand(`cd ${shellQuote(cwd)} && ${command}`)
    // read() ends when the command does
    for await (const chunk of execution.read()) {
      output += clean(chunk)
      if (this.last) this.last.output = output
    }
    const code = await exit
    // zsh marks a missing final newline with "%" and pads the line with spaces
    output = output.replace(/(^|\n)%[ ]{8,}$/, '$1')
    return { code: code ?? null, output: output.trim() ? output : '(no output)' }
  }

  // --- fallback: a child process, echoed into a pseudo-terminal (no tty, so prompts without a newline may lag)

  private viaChildProcess(command: string, cwd: string): Promise<RunOutcome> {
    return new Promise((resolve) => {
      const write = new vscode.EventEmitter<string>()
      const close = new vscode.EventEmitter<number | void>()
      let child: ChildProcess | undefined
      let output = ''
      const pty: vscode.Pseudoterminal = {
        onDidWrite: write.event,
        onDidClose: close.event,
        open: () => write.fire(`\x1b[38;5;111m▶ ${command}\x1b[0m\r\n`),
        close: () => child?.kill(),
        handleInput: (data) => {
          write.fire(data === '\r' ? '\r\n' : data)
          child?.stdin?.write(data === '\r' ? '\n' : data)
        }
      }
      this.pseudo?.dispose()
      this.pseudo = vscode.window.createTerminal({ name: TERMINAL, pty })
      this.pseudo.show(true)
      const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1' }
      // npm injects this into development hosts; nvm rejects it during login-shell startup.
      for (const key of Object.keys(env)) if (key.toLowerCase() === 'npm_config_prefix') delete env[key]
      child = spawn(process.env.SHELL || '/bin/zsh', ['-lc', command], { cwd, env })
      const take = (d: Buffer) => {
        output += clean(d.toString())
        if (this.last) this.last.output = output
        write.fire(d.toString().replace(/\r?\n/g, '\r\n'))
      }
      child.stdout?.on('data', take)
      child.stderr?.on('data', take)
      child.on('error', (e) => resolve({ code: null, output: String(e) }))
      child.on('close', (code) => {
        write.fire(`\r\n\x1b[2m── finished with exit code ${code} ──\x1b[0m\r\n`)
        resolve({ code, output: output.trim() ? output : '(no output)' })
      })
    })
  }

  // The "Sign in" commands use the same terminal.
  runInTerminal(command: string, cwd?: string): void {
    const t = vscode.window.createTerminal({ name: 'AgentIDE Sign-in', cwd })
    t.show()
    t.sendText(command)
  }
}

function waitForIntegration(terminal: vscode.Terminal, ms: number): Promise<vscode.TerminalShellIntegration | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => (sub.dispose(), resolve(undefined)), ms)
    const sub = vscode.window.onDidChangeTerminalShellIntegration((e) => {
      if (e.terminal !== terminal) return
      clearTimeout(timer)
      sub.dispose()
      resolve(e.shellIntegration)
    })
  })
}
