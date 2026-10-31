// Connections to MCP servers you add (Figma, Jira and Confluence, or your own). Their tools become
// tutor tools named <server>__<tool>, offered to every provider. Plain Node: the VS Code extension
// supplies where secrets live and how to open the browser for sign-in.
// The sign-in pieces (secrets, OAuth provider, callback server) live in ./mcp-client/.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import type { McpServer, ToolDef } from '../shared/types'
export type { McpAsk, McpAuth, McpServer, McpState } from '../shared/types'
import { clip, log } from '../core/log'
import { CallbackServer } from './mcp-client/callback-server'
import { SignIn, authHeaderKey } from './mcp-client/sign-in'
import type { McpEnv, McpStatus, McpToolInfo } from './mcp-client/types'
export type { McpEnv, McpSecrets, McpStatus, McpToolInfo } from './mcp-client/types'
export { authHeaderKey }

const SEP = '__'
const RESULT_MAX = 24_000

export const toolName = (server: string, name: string): string => `${server}${SEP}${name}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)
export const serverOf = (tool: string): string | null => (tool.includes(SEP) ? tool.slice(0, tool.indexOf(SEP)) : null)

interface Conn {
  config: McpServer
  key: string // the config it was opened with, to notice edits
  client?: Client
  status: McpStatus
  signIn?: SignIn
}

export class McpHub {
  private conns = new Map<string, Conn>()
  private callback = new CallbackServer()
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
    const wait = this.callback.waitForCode(signIn.stateValue)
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
      this.callback.stopIfIdle()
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
    this.callback.close()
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
}

function friendly(e: unknown, s?: McpServer): string {
  const msg = String((e as Error)?.message ?? e)
  if (/ECONNREFUSED|fetch failed/i.test(msg) && s?.url && /127\.0\.0\.1|localhost/.test(s.url)) return `Nothing is answering at ${s.url}. Is the app running with its MCP server turned on?`
  if (/ENOENT/.test(msg) && s?.command) return `Couldn't start "${s.command}". Is it installed and on your PATH?`
  if (/\b403\b|forbidden/i.test(msg)) return `The server refused access (403). ${msg.slice(0, 160)}`
  return msg.slice(0, 300)
}
