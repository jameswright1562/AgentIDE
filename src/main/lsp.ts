// Runs language servers (e.g. sourcekit-lsp) and relays their JSON-RPC messages to the window.
// The protocol itself is spoken in the renderer; this only does process + Content-Length framing.
import { spawn, type ChildProcess } from 'child_process'
import type { WebContents } from 'electron'
import { bundledFile } from './bundled'

interface Server {
  proc: ChildProcess
  buf: Buffer
  err: string // the end of stderr, to say why a server stopped
}

const servers = new Map<string, Server>()

// With `electronNode`, `command` is a script inside the app's node_modules (e.g.
// "typescript-language-server/lib/cli.mjs"), run with Electron's own copy of Node so the Mac needs no Node.
export function start(wc: WebContents, id: string, command: string, args: string[], cwd: string, electronNode = false): void {
  stop(id)
  const script = electronNode ? bundledFile(command) : null
  if (electronNode && !script) throw new Error(`${command} is missing from this copy of AgentIDE`)
  const proc = spawn(script ? process.execPath : command, script ? [script, ...args] : args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: script ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env
  })
  const server: Server = { proc, buf: Buffer.alloc(0), err: '' }
  servers.set(id, server)

  proc.stdout!.on('data', (chunk: Buffer) => {
    server.buf = Buffer.concat([server.buf, chunk])
    for (;;) {
      const headerEnd = server.buf.indexOf('\r\n\r\n')
      if (headerEnd < 0) return
      const m = /Content-Length:\s*(\d+)/i.exec(server.buf.subarray(0, headerEnd).toString())
      if (!m) {
        server.buf = server.buf.subarray(headerEnd + 4) // junk header: skip it
        continue
      }
      const len = Number(m[1])
      if (server.buf.length < headerEnd + 4 + len) return
      const body = server.buf.subarray(headerEnd + 4, headerEnd + 4 + len).toString('utf8')
      server.buf = server.buf.subarray(headerEnd + 4 + len)
      try {
        if (!wc.isDestroyed()) wc.send('lsp:message', id, JSON.parse(body))
      } catch {
        /* malformed message */
      }
    }
  })
  // servers log a lot here; we only keep the end, for the "why did it stop" message
  proc.stderr!.on('data', (chunk: Buffer) => (server.err = (server.err + chunk).slice(-400)))
  proc.on('error', (e) => !wc.isDestroyed() && wc.send('lsp:exit', id, String(e.message)))
  proc.on('exit', (code) => {
    if (servers.get(id)?.proc !== proc) return // replaced by a restart
    servers.delete(id)
    const why = server.err.trim().split('\n').pop()?.slice(0, 160)
    if (!wc.isDestroyed()) wc.send('lsp:exit', id, `exited with code ${code}${why ? `: ${why}` : ''}`)
  })
}

export function send(id: string, msg: unknown): void {
  const s = servers.get(id)
  if (!s?.proc.stdin?.writable) return
  const body = JSON.stringify(msg)
  s.proc.stdin.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`)
}

export function stop(id: string): void {
  const s = servers.get(id)
  if (!s) return
  servers.delete(id)
  s.proc.kill()
}

export function stopAll(): void {
  for (const id of [...servers.keys()]) stop(id)
}
