// The page a browser sign-in sends the browser back to: a small local web server, and the page it shows.
import { createServer, type Server as HttpServer } from 'http'

const CALLBACK_PORT = 33418 // fixed: sign-in providers only send you back to an address registered up front
export const REDIRECT = `http://127.0.0.1:${CALLBACK_PORT}/callback`

export class CallbackServer {
  private callbacks = new Map<string, (code: string) => void>() // OAuth state -> waiting sign-in
  private server: HttpServer | null = null

  waitForCode(state: string): { code: Promise<string>; cancel(): void } {
    let timer: NodeJS.Timeout | undefined
    const cancel = () => {
      clearTimeout(timer)
      this.callbacks.delete(state)
    }
    const code = new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => {
        cancel()
        reject(new Error('Sign-in timed out. Try again.'))
      }, 5 * 60_000)
      this.callbacks.set(state, (value) => {
        cancel()
        resolve(value)
      })
      this.start().catch((e) => {
        cancel()
        reject(e)
      })
    })
    code.catch(() => undefined) // reported where it is awaited; a cancelled wait is never awaited
    return { code, cancel }
  }

  private start(): Promise<void> {
    if (this.server) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        const u = new URL(req.url ?? '/', REDIRECT)
        const code = u.searchParams.get('code')
        const done = this.callbacks.get(u.searchParams.get('state') ?? '')
        const ok = u.pathname === '/callback' && !!code && !!done
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(callbackPage(ok, u.searchParams.get('error_description') || u.searchParams.get('error')))
        if (ok) {
          this.callbacks.delete(u.searchParams.get('state')!)
          done!(code!)
        }
      })
      server.once('error', (e: NodeJS.ErrnoException) =>
        reject(new Error(e.code === 'EADDRINUSE' ? `Port ${CALLBACK_PORT} is busy, so the sign-in can't finish. Close the other app using it and try again.` : e.message))
      )
      server.listen(CALLBACK_PORT, '127.0.0.1', () => {
        this.server = server
        resolve()
      })
    })
  }

  stopIfIdle(): void {
    if (this.callbacks.size || !this.server) return
    this.server.close()
    this.server = null
  }

  close(): void {
    this.server?.close()
  }
}

const callbackPage = (ok: boolean, error: string | null) => `<!doctype html><html><head><meta charset="utf-8"><title>AgentIDE</title>
<style>body{font:15px -apple-system,Segoe UI,sans-serif;background:#11151e;color:#d6deeb;display:grid;place-items:center;height:100vh;margin:0}
div{text-align:center}h1{font-size:22px;background:linear-gradient(110deg,#8fa8ff,#c792ea);-webkit-background-clip:text;color:transparent}</style></head>
<body><div><h1>${ok ? 'Signed in' : 'Sign-in failed'}</h1><p>${ok ? 'You can close this tab and go back to VS Code.' : String(error ?? 'Something went wrong.').replace(/[<>&]/g, '')}</p></div></body></html>`
