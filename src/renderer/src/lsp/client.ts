// A small Language Server Protocol client. The main process runs the server; we speak JSON-RPC here.
import { get, set, toast } from '../store'

export interface ServerDef {
  id: string
  name: string // shown in the status bar, e.g. "Swift"
  languages: string[] // Monaco language ids this server handles
  command: string
  args: string[]
  // `command` is a script in the app's node_modules, run with Electron's own Node (no Node needed on the Mac)
  electronNode?: boolean
  initializationOptions?: () => unknown | Promise<unknown> // sent with `initialize`
  // characters that pop up completions / signature help; the defaults suit Swift
  completionTriggers?: string[]
  signatureTriggers?: string[]
}

export type LspState = 'starting' | 'ready' | 'busy' | 'error' | 'off'

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; method: string }
type Listener = (method: string, params: any) => void

const clients = new Map<string, LspClient>() // by process id
let counter = 0
window.api.onLspMessage((id, msg) => clients.get(id)?.receive(msg))
window.api.onLspExit((id, reason) => clients.get(id)?.exited(reason))

export function setStatus(id: string, state: LspState, detail?: string): void {
  set({ lsp: { ...get().lsp, [id]: { state, detail } } })
}

// Say it once, when a server first gives up: the status bar item turns red but is easy to miss.
function fail(def: ServerDef, detail: string): void {
  const already = get().lsp[def.id]?.state === 'error'
  setStatus(def.id, 'error', detail)
  if (!already) toast(`The ${def.name} language server isn't running. Click its item in the status bar to try again.`)
}

export class LspClient {
  capabilities: any = {}
  isReady = false
  private nextId = 1
  private pending = new Map<number, Pending>()
  private progress = new Map<string | number, string>() // token -> title
  private restarts: number[] = []
  private ready: Promise<void> | null = null
  private disposed = false
  private failed = false // gave up: stays off until restarted, rather than relaunching on every request
  // Each server process gets its own id, so stopping an old one can never hit its replacement.
  readonly pid: string

  constructor(
    readonly def: ServerDef,
    readonly root: string,
    private onNotification: Listener,
    private onReady: () => void
  ) {
    this.pid = `${def.id}-${++counter}`
    clients.set(this.pid, this)
  }

  start(): Promise<void> {
    if (this.ready) return this.ready
    if (this.failed) return Promise.reject(new Error(`${this.def.name} language server isn't running`))
    setStatus(this.def.id, 'starting')
    const attempt: Promise<void> = (async () => {
      await window.api.lspStart(this.pid, this.def.command, this.def.args, this.root, this.def.electronNode)
      const rootUri = 'file://' + encodeURI(this.root)
      const init = await this.request('initialize', {
        processId: null,
        clientInfo: { name: 'AgentIDE' },
        rootUri,
        rootPath: this.root,
        workspaceFolders: [{ uri: rootUri, name: this.root.split('/').pop() }],
        initializationOptions: await this.def.initializationOptions?.(),
        capabilities: {
          window: { workDoneProgress: true },
          workspace: { configuration: true, workspaceFolders: true, applyEdit: true },
          textDocument: {
            synchronization: { didSave: true, dynamicRegistration: false },
            completion: {
              completionItem: {
                snippetSupport: true,
                documentationFormat: ['markdown', 'plaintext'],
                insertReplaceSupport: true,
                labelDetailsSupport: true,
                resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] }
              },
              contextSupport: true
            },
            hover: { contentFormat: ['markdown', 'plaintext'] },
            signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: true } } },
            definition: { linkSupport: true },
            publishDiagnostics: { relatedInformation: true, codeDescriptionSupport: true, tagSupport: { valueSet: [1, 2] } },
            codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix', 'refactor', 'source'] } }, isPreferredSupport: true },
            formatting: {},
            inlayHint: {}
          }
        }
      })
      this.capabilities = init?.capabilities || {}
      this.notify('initialized', {})
      this.isReady = true
      setStatus(this.def.id, 'ready')
      this.onReady()
    })().catch((e) => {
      // After a crash exited() has already moved on to a fresh attempt, so only the current one gives up.
      if (this.ready === attempt) {
        // Electron wraps errors from the main process: "Error invoking remote method 'x': Error: <the real message>"
        this.giveUp(String(e?.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''))
        this.ready = null
      }
      throw e
    })
    this.ready = attempt
    return attempt
  }

  private giveUp(detail: string): void {
    this.failed = true
    fail(this.def, detail)
  }

  request<T = any>(method: string, params: unknown, cancel?: { onCancellationRequested: (fn: () => void) => { dispose(): void } }): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method })
      window.api.lspSend(this.pid, { jsonrpc: '2.0', id, method, params })
      cancel?.onCancellationRequested(() => {
        if (!this.pending.has(id)) return
        this.notify('$/cancelRequest', { id })
        this.pending.delete(id)
        resolve(null as T)
      })
    })
  }

  notify(method: string, params: unknown): void {
    window.api.lspSend(this.pid, { jsonrpc: '2.0', method, params })
  }

  // Requests that wait for start-up, and give up quietly if the server isn't available.
  async ask<T = any>(method: string, params: unknown, cancel?: Parameters<LspClient['request']>[2]): Promise<T | null> {
    try {
      await this.start()
      return await this.request<T>(method, params, cancel)
    } catch {
      return null
    }
  }

  receive(msg: any): void {
    if (msg.id !== undefined && !msg.method) {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`))
      else p.resolve(msg.result)
      return
    }
    if (msg.id !== undefined && msg.method) {
      // the server asking us something
      let result: unknown = null
      if (msg.method === 'workspace/configuration') result = (msg.params?.items || []).map(() => null)
      if (msg.method === 'workspace/applyEdit') {
        this.onNotification('workspace/applyEdit', msg.params)
        result = { applied: true }
      }
      window.api.lspSend(this.pid, { jsonrpc: '2.0', id: msg.id, result })
      return
    }
    if (msg.method === '$/progress') return this.onProgress(msg.params)
    this.onNotification(msg.method, msg.params)
  }

  private onProgress({ token, value }: { token: string | number; value: any }): void {
    if (value?.kind === 'begin') this.progress.set(token, value.title || 'Working')
    if (value?.kind === 'end') this.progress.delete(token)
    const busy = [...this.progress.values()]
    if (get().lsp[this.def.id]?.state === 'error') return
    setStatus(this.def.id, busy.length ? 'busy' : 'ready', busy[0])
  }

  exited(reason: string): void {
    for (const p of this.pending.values()) p.reject(new Error('Language server stopped'))
    this.pending.clear()
    this.ready = null
    this.isReady = false
    if (this.disposed || this.failed) return
    // restart automatically, but not in a crash loop
    const now = Date.now()
    this.restarts = this.restarts.filter((t) => now - t < 60_000)
    if (this.restarts.length < 3) {
      this.restarts.push(now)
      setStatus(this.def.id, 'starting', 'Restarting after a crash')
      this.start().catch(() => {})
    } else this.giveUp(`${this.def.name} language server ${reason}`)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    clients.delete(this.pid)
    await window.api.lspStop(this.pid)
  }
}
