// Connections to MCP servers you add (Figma, Jira and Confluence, or your own). Their tools become
// tutor tools named <server>__<tool>, offered to every provider. Plain Node: the VS Code extension
// supplies where secrets live and how to open the browser for sign-in.
import { createServer, type Server as HttpServer } from 'http'
import { randomBytes } from 'crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { McpServer, McpState, ToolDef } from '../shared/types'
export type { McpAsk, McpAuth, McpServer, McpState } from '../shared/types'
import { clip, log } from '../core/log'


export interface McpToolInfo {
  server: string
  name: string // the server's own name for it
  tool: string // what the tutor calls it: <server>__<name>
  title: string
  description: string
  readOnly: boolean
  inputSchema: Record<string, unknown>
}

export interface McpStatus {
  state: McpState
  error?: string
  tools: McpToolInfo[]
  serverName?: string // what the server calls itself
}

// PromiseLike, so VS Code's SecretStorage (which returns Thenables) fits as it is.
export interface McpSecrets {
  get(key: string): PromiseLike<string | undefined>
  store(key: string, value: string): PromiseLike<void>
  delete(key: string): PromiseLike<void>
}

export interface McpEnv {
  secrets: McpSecrets
  openBrowser(url: string): void
  version: string
}

const SEP = '__'
const CALLBACK_PORT = 33418 // fixed: sign-in providers only send you back to an address registered up front
const REDIRECT = `http://127.0.0.1:${CALLBACK_PORT}/callback`
const RESULT_MAX = 24_000
const secretKey = (id: string, what: string) => `agentide.mcp.${id}.${what}`
// The header value a server with 'basic' or 'bearer' auth sends (stored as one secret).
export const authHeaderKey = (id: string) => secretKey(id, 'authorization')

export const toolName = (server: string, name: string): string => `${server}${SEP}${name}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)
export const serverOf = (tool: string): string | null => (tool.includes(SEP) ? tool.slice(0, tool.indexOf(SEP)) : null)

// Remembers a server's sign-in in the secret store (OAuth client registration, tokens, the PKCE verifier).
class SignIn implements OAuthClientProvider {
  interactive = false // only a Sign in click opens the browser, never a background reconnect
  private verifier = ''
  readonly stateValue = randomBytes(16).toString('hex')

  constructor(
    private id: string,
    private env: McpEnv
  ) {}

  get redirectUrl(): string {
    return REDIRECT
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'AgentIDE',
      redirect_uris: [REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    }
  }
  state(): string {
    return this.stateValue
  }
  private async read<T>(what: string): Promise<T | undefined> {
    const raw = await this.env.secrets.get(secretKey(this.id, what))
    try {
      return raw ? (JSON.parse(raw) as T) : undefined
    } catch {
      return undefined
    }
  }
  clientInformation = () => this.read<OAuthClientInformationMixed>('client')
  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    await this.env.secrets.store(secretKey(this.id, 'client'), JSON.stringify(info))
  }
  tokens = () => this.read<OAuthTokens>('tokens')
  async saveTokens(t: OAuthTokens): Promise<void> {
    await this.env.secrets.store(secretKey(this.id, 'tokens'), JSON.stringify(t))
  }
  redirectToAuthorization(url: URL): void {
    if (this.interactive) this.env.openBrowser(url.toString())
  }
  saveCodeVerifier(v: string): void {
    this.verifier = v
  }
  codeVerifier(): string {
    return this.verifier
  }
  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
    if (scope === 'all' || scope === 'client') await this.env.secrets.delete(secretKey(this.id, 'client'))
    if (scope === 'all' || scope === 'tokens') await this.env.secrets.delete(secretKey(this.id, 'tokens'))
    if (scope === 'all' || scope === 'verifier') this.verifier = ''
  }
}

interface Conn {
  config: McpServer
  key: string // the config it was opened with, to notice edits
  client?: Client
  status: McpStatus
  signIn?: SignIn
}

export class McpHub {
  private conns = new Map<string, Conn>()
  private callbacks = new Map<string, (code: string) => void>() // OAuth state -> waiting sign-in
  private callbackServer: HttpServer | null = null
  onChange: () => void = () => {}

  constructor(private env: McpEnv) {}

  // Make the open connections match the list: connect new and changed servers, close removed ones.
  setServers(list: McpServer[]): void {
    const wanted = new Map(list.map((s) => [s.id, s]))
    for (const [id, c] of this.conns) {
      const next = wanted.get(id)
      if (!next || JSON.stringify(next) !== c.key) void this.close(id)
    }
    for (const s of list) {
      if (this.conns.has(s.id)) continue
      const c: Conn = { config: s, key: JSON.stringify(s), status: { state: 'off', tools: [] } }
      this.conns.set(s.id, c)
      if (s.enabled) void this.open(c)
    }
    this.onChange()
  }

  status(id: string): McpStatus {
    return this.conns.get(id)?.status ?? { state: 'off', tools: [] }
  }

  // Tools of every connected server.
  tools(): McpToolInfo[] {
    return [...this.conns.values()].flatMap((c) => (c.status.state === 'connected' ? c.status.tools : []))
  }

  owns = (tool: string): boolean => this.tools().some((t) => t.tool === tool)
  info = (tool: string): McpToolInfo | undefined => this.tools().find((t) => t.tool === tool)
  config = (id: string): McpServer | undefined => this.conns.get(id)?.config

  toolDefs(): ToolDef[] {
    return this.tools().map((t) => ({
      type: 'function',
      function: {
        name: t.tool,
        description: `[${this.conns.get(t.server)?.config.name ?? t.server}] ${t.description}`.slice(0, 1024),
        parameters: t.inputSchema && Object.keys(t.inputSchema).length ? t.inputSchema : { type: 'object', properties: {} }
      }
    }))
  }

  // Whether a call to this tool waits for the user's OK.
  needsOk(tool: string): boolean {
    const t = this.info(tool)
    const ask = (t && this.conns.get(t.server)?.config.ask) || 'writes'
    return ask === 'always' || (ask === 'writes' && !t?.readOnly)
  }

  async call(tool: string, rawArgs: string): Promise<{ ok: boolean; text: string }> {
    const t = this.info(tool)
    const c = t && this.conns.get(t.server)
    if (!t || !c?.client) return { ok: false, text: `Error: ${tool} is not available (its server is not connected).` }
    let args: Record<string, unknown> = {}
    try {
      args = rawArgs ? JSON.parse(rawArgs) : {}
    } catch {
      return { ok: false, text: 'Error: arguments were not valid JSON.' }
    }
    log.debug('mcp', () => `call ${tool} ${clip(rawArgs, 200)}`)
    try {
      const res: any = await c.client.callTool({ name: t.name, arguments: args })
      const parts = (res.content ?? []).map((p: any) =>
        p.type === 'text' ? p.text : p.type === 'resource' ? (p.resource?.text ?? `[resource ${p.resource?.uri ?? ''}]`) : p.type === 'image' ? `[image, ${p.mimeType ?? 'image'}]` : `[${p.type}]`
      )
      if (!parts.length && res.structuredContent) parts.push(JSON.stringify(res.structuredContent, null, 1))
      const text = parts.join('\n').trim() || '(no output)'
      return { ok: !res.isError, text: text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}\n[… ${text.length - RESULT_MAX} more characters cut]` : text }
    } catch (e) {
      const msg = String((e as Error)?.message ?? e)
      log.warn('mcp', `${tool} failed: ${clip(msg, 300)}`)
      if (e instanceof UnauthorizedError) this.set(c, { state: 'signin', error: 'Sign in again', tools: [] })
      return { ok: false, text: `Error from ${c.config.name}: ${msg}` }
    }
  }

  // Connect again (after an error, or once the Figma app is open).
  async reconnect(id: string): Promise<void> {
    const c = this.conns.get(id)
    if (!c) return
    await this.closeClient(c)
    await this.open(c)
  }

  // Browser sign-in: opens the provider's page, waits for it to send us back, then connects.
  async signIn(id: string): Promise<void> {
    const c = this.conns.get(id)
    if (!c || c.config.type !== 'http' || !c.config.url) return
    await this.closeClient(c)
    const signIn = new SignIn(id, this.env)
    signIn.interactive = true
    c.signIn = signIn
    this.set(c, { state: 'signin', error: 'Finish signing in in your browser…', tools: [] })
    const transport = new StreamableHTTPClientTransport(new URL(c.config.url), { authProvider: signIn })
    const wait = this.waitForCode(signIn.stateValue)
    try {
      try {
        const probe = new Client({ name: 'AgentIDE', version: this.env.version })
        await probe.connect(transport)
        // already signed in after all
        await probe.close().catch(() => undefined)
        wait.cancel()
        signIn.interactive = false
        return await this.open(c)
      } catch (e) {
        if (!(e instanceof UnauthorizedError)) {
          wait.cancel()
          return this.set(c, { state: 'error', error: friendly(e, c.config), tools: [] })
        }
      }
      await transport.finishAuth(await wait.code)
      signIn.interactive = false
      await this.open(c)
    } catch (e) {
      wait.cancel()
      this.set(c, { state: 'signin', error: friendly(e, c.config), tools: [] })
    } finally {
      this.stopCallbackServerIfIdle()
    }
  }

  async signOut(id: string): Promise<void> {
    const c = this.conns.get(id)
    if (!c) return
    await this.closeClient(c)
    await new SignIn(id, this.env).invalidateCredentials('all')
    await this.env.secrets.delete(authHeaderKey(id))
    this.set(c, { state: c.config.auth === 'oauth' ? 'signin' : 'off', tools: [] })
  }

  dispose(): void {
    for (const id of this.conns.keys()) void this.close(id)
    this.callbackServer?.close()
  }

  // --- connecting

  private set(c: Conn, status: McpStatus): void {
    c.status = status
    this.onChange()
  }

  private async close(id: string): Promise<void> {
    const c = this.conns.get(id)
    if (!c) return
    this.conns.delete(id)
    await this.closeClient(c)
  }

  private async closeClient(c: Conn): Promise<void> {
    const client = c.client
    c.client = undefined
    await client?.close().catch(() => undefined)
  }

  private async open(c: Conn): Promise<void> {
    const s = c.config
    this.set(c, { state: 'connecting', tools: [] })
    try {
      const client = new Client({ name: 'AgentIDE', version: this.env.version })
      if (s.type === 'stdio') {
        if (!s.command) throw new Error('No command to start the server.')
        await client.connect(new StdioClientTransport({ command: s.command, args: s.args ?? [], env: { ...(process.env as Record<string, string>), ...(s.env ?? {}) }, stderr: 'ignore' }))
      } else {
        if (!s.url) throw new Error('No server address.')
        const headers: Record<string, string> = {}
        if (s.auth === 'basic' || s.auth === 'bearer') {
          const value = await this.env.secrets.get(authHeaderKey(s.id))
          if (!value) return this.set(c, { state: 'signin', error: 'Add your API token', tools: [] })
          headers.Authorization = value
        }
        const signIn = s.auth === 'oauth' ? (c.signIn ?? new SignIn(s.id, this.env)) : undefined
        if (signIn) c.signIn = signIn
        if (signIn && !(await signIn.tokens())) return this.set(c, { state: 'signin', tools: [] })
        const opts = { requestInit: { headers }, authProvider: signIn }
        try {
          await client.connect(new StreamableHTTPClientTransport(new URL(s.url), opts))
        } catch (e) {
          // older servers only speak the SSE transport
          if (e instanceof UnauthorizedError || !/40[45]|Not Found|Method Not Allowed/i.test(String((e as Error)?.message))) throw e
          await client.connect(new SSEClientTransport(new URL(s.url), opts))
        }
      }
      // a newer config or a disconnect may have replaced this connection while it started
      if (this.conns.get(s.id) !== c) return void client.close().catch(() => undefined)
      c.client = client
      const tools: McpToolInfo[] = []
      let cursor: string | undefined
      do {
        const page: any = await client.listTools(cursor ? { cursor } : undefined)
        for (const t of page.tools ?? [])
          tools.push({
            server: s.id,
            name: t.name,
            tool: toolName(s.id, t.name),
            title: t.title || t.annotations?.title || t.name,
            description: t.description || t.title || t.name,
            readOnly: !!t.annotations?.readOnlyHint,
            inputSchema: (t.inputSchema as Record<string, unknown>) ?? {}
          })
        cursor = page.nextCursor
      } while (cursor)
      log.info('mcp', `${s.name}: connected, ${tools.length} tools`)
      this.set(c, { state: 'connected', tools, serverName: client.getServerVersion()?.name })
    } catch (e) {
      if (this.conns.get(s.id) !== c) return
      if (e instanceof UnauthorizedError) return this.set(c, { state: 'signin', tools: [] })
      log.warn('mcp', `${s.name}: ${clip(String((e as Error)?.message ?? e), 300)}`)
      this.set(c, { state: 'error', error: friendly(e, s), tools: [] })
    }
  }

  // --- the page the sign-in sends the browser back to

  private waitForCode(state: string): { code: Promise<string>; cancel(): void } {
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
      this.startCallbackServer().catch((e) => {
        cancel()
        reject(e)
      })
    })
    code.catch(() => undefined) // reported where it is awaited; a cancelled wait is never awaited
    return { code, cancel }
  }

  private startCallbackServer(): Promise<void> {
    if (this.callbackServer) return Promise.resolve()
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
        this.callbackServer = server
        resolve()
      })
    })
  }

  private stopCallbackServerIfIdle(): void {
    if (this.callbacks.size || !this.callbackServer) return
    this.callbackServer.close()
    this.callbackServer = null
  }
}

function friendly(e: unknown, s?: McpServer): string {
  const msg = String((e as Error)?.message ?? e)
  if (/ECONNREFUSED|fetch failed/i.test(msg) && s?.url && /127\.0\.0\.1|localhost/.test(s.url)) return `Nothing is answering at ${s.url}. Is the app running with its MCP server turned on?`
  if (/ENOENT/.test(msg) && s?.command) return `Couldn't start "${s.command}". Is it installed and on your PATH?`
  if (/\b403\b|forbidden/i.test(msg)) return `The server refused access (403). ${msg.slice(0, 160)}`
  return msg.slice(0, 300)
}

const callbackPage = (ok: boolean, error: string | null) => `<!doctype html><html><head><meta charset="utf-8"><title>AgentIDE</title>
<style>body{font:15px -apple-system,Segoe UI,sans-serif;background:#11151e;color:#d6deeb;display:grid;place-items:center;height:100vh;margin:0}
div{text-align:center}h1{font-size:22px;background:linear-gradient(110deg,#8fa8ff,#c792ea);-webkit-background-clip:text;color:transparent}</style></head>
<body><div><h1>${ok ? 'Signed in' : 'Sign-in failed'}</h1><p>${ok ? 'You can close this tab and go back to VS Code.' : String(error ?? 'Something went wrong.').replace(/[<>&]/g, '')}</p></div></body></html>`
