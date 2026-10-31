// A small MCP server on localhost that offers the tutor's IDE tools (pin a note, make a
// plan, run the file…) to the Claude and Codex agents. Each chat turn gets its own URL;
// tool calls are passed to the chat UI (as 'tool_request' events), which runs them (showing OK
// cards where needed) and sends the result back.
import { createServer, type IncomingMessage, type ServerResponse, type Server as HttpServer } from 'http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ChatStreamEvent, ToolDef } from '../shared/types'

interface Run {
  send: ((e: ChatStreamEvent) => void) | null
  requestId: string
  tools: ToolDef[]
  pending: Map<string, (r: { text: string; ok: boolean }) => void>
}

const runs = new Map<string, Run>()
let listening: Promise<number> | null = null
let seq = 0

// One server for every run. Callers share the same start-up, so nobody sees the port before it is bound.
function ensureServer(): Promise<number> {
  listening ??= new Promise<number>((resolve, reject) => {
    const http: HttpServer = createServer((req, res) => handle(req, res).catch(() => !res.headersSent && res.writeHead(500).end()))
    http.once('error', (e) => {
      listening = null
      reject(e)
    })
    http.listen(0, '127.0.0.1', () => resolve((http.address() as { port: number }).port))
  })
  return listening
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const id = req.url?.match(/^\/mcp\/([\w-]+)/)?.[1]
  const run = id ? runs.get(id) : undefined
  if (!run) {
    res.writeHead(404).end()
    return
  }
  // stateless: a fresh MCP server per HTTP request
  const server = mcpServer(run)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
  res.on('close', () => {
    transport.close()
    server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.method === 'POST' ? await body(req) : undefined)
}

function body(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(data))
      } catch {
        resolve(undefined)
      }
    })
  })
}

function mcpServer(run: Run): Server {
  const server = new Server({ name: 'agentide', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: run.tools.map((t) => ({ name: t.function.name, description: t.function.description, inputSchema: t.function.parameters as any }))
  }))
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const callId = `call_${Date.now()}_${++seq}`
    const result = new Promise<{ text: string; ok: boolean }>((resolve) => run.pending.set(callId, resolve))
    const e: ChatStreamEvent = {
      type: 'tool_request',
      call: { id: callId, type: 'function', function: { name: req.params.name, arguments: JSON.stringify(req.params.arguments ?? {}) } }
    }
    run.send?.(e)
    const r = await result
    return { content: [{ type: 'text', text: r.text }], isError: !r.ok }
  })
  return server
}

// Register a turn's tools; returns its MCP URL and a cleanup function.
export async function openRun(send: ((e: ChatStreamEvent) => void) | null, requestId: string, tools: ToolDef[]): Promise<{ url: string; close: () => void }> {
  if (!send || !tools.length) return { url: '', close: () => {} }
  const p = await ensureServer()
  runs.set(requestId, { send, requestId, tools, pending: new Map() })
  return {
    url: `http://127.0.0.1:${p}/mcp/${requestId}`,
    close: () => {
      const run = runs.get(requestId)
      for (const resolve of run?.pending.values() || []) resolve({ text: 'Stopped by the user.', ok: false })
      runs.delete(requestId)
    }
  }
}

// The chat UI finished a tool call.
export function toolResult(requestId: string, callId: string, text: string, ok: boolean): void {
  const run = runs.get(requestId)
  const resolve = run?.pending.get(callId)
  if (!resolve) return
  run!.pending.delete(callId)
  resolve({ text, ok })
}
