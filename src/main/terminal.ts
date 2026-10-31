import type { WebContents } from 'electron'
import { homedir } from 'os'
import * as pty from 'node-pty'

const terms = new Map<string, pty.IPty>()

// With `command`, runs it in a login shell and exits when it finishes (used by Run).
export function createTerminal(wc: WebContents, id: string, cwd: string | undefined, cols: number, rows: number, command?: string): void {
  killTerminal(id)
  const shell = process.env.SHELL || '/bin/zsh'
  const term = pty.spawn(shell, command ? ['-lc', command] : ['-l'], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: cwd || homedir(),
    env: { ...process.env, TERM_PROGRAM: 'AgentIDE', COLORTERM: 'truecolor' } as Record<string, string>
  })
  terms.set(id, term)
  term.onData((d) => !wc.isDestroyed() && wc.send('term:data', id, d))
  term.onExit(({ exitCode }) => {
    if (terms.get(id) !== term) return // replaced by a newer process with the same id
    terms.delete(id)
    if (!wc.isDestroyed()) wc.send('term:exit', id, exitCode)
  })
}

export const writeTerminal = (id: string, data: string) => terms.get(id)?.write(data)
export const resizeTerminal = (id: string, cols: number, rows: number) => {
  try {
    terms.get(id)?.resize(Math.max(cols, 2), Math.max(rows, 2))
  } catch {
    /* terminal already gone */
  }
}
export function killTerminal(id: string): void {
  terms.get(id)?.kill()
  terms.delete(id)
}
export function killAll(): void {
  for (const t of terms.values()) t.kill()
  terms.clear()
}
