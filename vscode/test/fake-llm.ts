// A scripted OpenAI-compatible server for the tests: each request gets the next step.
import { createServer, type Server } from 'http'

export interface Step {
  content?: string
  tools?: { name: string; args: Record<string, unknown> }[]
  fail?: { status: number; text: string } // answer with an HTTP error instead
  hang?: boolean // send a partial reply, then wait for the client to abort
  usage?: { prompt: number; completion: number; cached?: number } // a final usage chunk, as stream_options asks
}

export interface FakeLlm {
  url: string
  requests: { auth?: string; body: any; headers: Record<string, string | string[] | undefined> }[]
  script: Step[]
  close(): Promise<void>
}

export async function startFakeLlm(script: Step[] = []): Promise<FakeLlm> {
  const fake: FakeLlm = { url: '', requests: [], script, close: async () => {} }
  const server: Server = createServer((req, res) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', () => {
      if (req.url?.endsWith('/models')) {
        res.setHeader('content-type', 'application/json')
        return void res.end(JSON.stringify({ data: [{ id: 'fake-b' }, { id: 'fake-a' }] }))
      }
      const body = JSON.parse(data || '{}')
      fake.requests.push({ auth: req.headers.authorization, body, headers: req.headers })
      const step = fake.script.shift() ?? { content: 'ok' }
      if (step.fail) {
        res.writeHead(step.fail.status, { 'content-type': 'application/json' })
        return void res.end(step.fail.text)
      }
      if (body.stream === false) {
        // a one-shot completion (inline suggestions): plain JSON
        res.writeHead(200, { 'content-type': 'application/json' })
        return void res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: step.content ?? '' }, finish_reason: 'stop' }] }))
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta: object, finish: string | null = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
      const text = step.content ?? ''
      for (let i = 0; i < text.length; i += 12) chunk({ content: text.slice(i, i + 12) })
      if (step.hang) {
        res.flushHeaders()
        return
      }
      ;(step.tools ?? []).forEach((t, i) => {
        chunk({ tool_calls: [{ index: i, id: `call_${i}_${fake.requests.length}`, type: 'function', function: { name: t.name, arguments: '' } }] })
        const args = JSON.stringify(t.args)
        for (let j = 0; j < args.length; j += 20) chunk({ tool_calls: [{ index: i, function: { arguments: args.slice(j, j + 20) } }] })
      })
      chunk({}, step.tools?.length ? 'tool_calls' : 'stop')
      if (step.usage)
        res.write(
          `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: step.usage.prompt, completion_tokens: step.usage.completion, prompt_tokens_details: { cached_tokens: step.usage.cached ?? 0 } } })}\n\n`
        )
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  fake.url = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`
  fake.close = () => new Promise((r) => (server.closeAllConnections?.(), server.close(() => r())))
  return fake
}
