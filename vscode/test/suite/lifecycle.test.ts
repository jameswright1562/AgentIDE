// Regressions for cancellation, late events, persistence and shared chat helpers.
import * as assert from 'assert'
import * as vscode from 'vscode'
import { createTutor, type ChatStore, type ChatTransport } from '../../../src/core/agent'
import { chatMarkdown, settle, settleHistory, withSnapshot } from '../../../src/core/chats'
import type { ChatEntry, ChatSession } from '../../../src/core/types'
import type { ChatMessage, ChatStreamEvent } from '../../../src/shared/types'
import type { TutorApi } from '../../src/extension'
import { ChatController } from '../../src/chat'
import type { FromWebview, ToWebview } from '../../src/protocol'
import { api, reset, useProvider, waitFor } from './util'

describe('chat lifecycle regressions', () => {
  let a: TutorApi
  let restore: () => Promise<void>
  before(async () => {
    a = await api()
    restore = await useProvider(a, { id: 'controlled', name: 'Controlled', baseUrl: 'http://localhost:1/v1' }, 'test')
  })
  beforeEach(() => reset(a))
  after(async () => { await restore(); await reset(a) })

  function controlled() {
    let entries: ChatEntry[] = []
    let history: ChatMessage[] = []
    let busy = false
    const events: ((event: ChatStreamEvent) => void)[] = []
    let onEntries: ((entries: ChatEntry[]) => void) | undefined
    const chat: ChatStore = {
      entries: () => entries,
      setEntries: (value) => { entries = value; onEntries?.(value) },
      history: () => history,
      setHistory: (value) => { history = value },
      busy: () => busy,
      setBusy: (value) => { busy = value }
    }
    const aborted: string[] = []
    const transport: ChatTransport = { start: (_id, _req, onEvent) => { events.push(onEvent) }, abort: (id) => { aborted.push(id) }, toolResult: () => {} }
    const tutor = createTutor({ host: a.host, chat, transport, needModel: () => {} })
    return { chat, tutor, events, aborted, transport, onEntries: (callback: typeof onEntries) => { onEntries = callback } }
  }

  it('stop resolves even when transport never acknowledges abort and ignores late events', async () => {
    const c = controlled()
    const turn = c.tutor.ask('first')
    await waitFor(() => c.events[0], 'the first request')
    c.events[0]({ type: 'delta', content: 'partial reply' })
    c.tutor.stop()
    await turn
    assert.strictEqual(c.chat.busy(), false)
    assert.strictEqual(c.aborted.length, 1)
    assert.deepStrictEqual(c.chat.history().map((m) => m.content), ['first', 'partial reply'])
    assert.deepStrictEqual(c.chat.entries().filter((e) => e.role === 'assistant'), [{ ...c.chat.entries()[1], content: 'partial reply', streaming: false }])
    const saved = JSON.stringify(c.chat.entries())
    c.events[0]({ type: 'delta', content: 'MUST NOT APPEAR' })
    c.events[0]({ type: 'error', message: 'late failure' })
    assert.strictEqual(JSON.stringify(c.chat.entries()), saved)
  })

  it('a stopped turn cannot overwrite a new turn or clear its busy flag', async () => {
    const c = controlled()
    const first = c.tutor.ask('old question')
    await waitFor(() => c.events[0], 'old request')
    c.tutor.stop()
    c.chat.setEntries([])
    c.chat.setHistory([])
    const second = c.tutor.ask('new question')
    await first
    await waitFor(() => c.events[1], 'new request')
    assert.strictEqual(c.chat.busy(), true)
    c.events[0]({ type: 'delta', content: 'wrong conversation' })
    c.events[1]({ type: 'delta', content: 'correct reply' })
    c.events[1]({ type: 'done', finishReason: 'stop' })
    await second
    assert.deepStrictEqual(c.chat.history().map((m) => m.content), ['new question', 'correct reply'])
    assert.ok(!JSON.stringify(c.chat.entries()).includes('wrong conversation'))
  })

  it('stop during context collection never starts a request', async () => {
    const c = controlled()
    const turn = c.tutor.ask('stop before context loads')
    c.tutor.stop()
    await turn
    assert.strictEqual(c.events.length, 0)
    assert.strictEqual(c.chat.busy(), false)
  })

  it('duplicate terminal events and deltas after done do not alter the reply', async () => {
    const c = controlled()
    const turn = c.tutor.ask('hello')
    await waitFor(() => c.events[0], 'request')
    c.events[0]({ type: 'delta', content: 'one reply' })
    c.events[0]({ type: 'done', finishReason: 'stop' })
    c.events[0]({ type: 'delta', content: 'late text' })
    c.events[0]({ type: 'error', message: 'late failure' })
    await turn
    assert.deepStrictEqual(c.chat.history().map((m) => m.content), ['hello', 'one reply'])
    assert.ok(!c.chat.entries().some((e) => e.role === 'error'))
  })

  it('synchronous transport exceptions become visible errors and unlock the chat', async () => {
    const c = controlled()
    c.transport.start = () => { throw new Error('transport startup failed') }
    await c.tutor.ask('hello')
    assert.strictEqual(c.chat.busy(), false)
    assert.ok(c.chat.entries().some((e) => e.role === 'error' && e.content === 'transport startup failed'))
    assert.ok(!c.chat.entries().some((e) => e.role === 'assistant' && e.streaming))
  })

  it('a failed tool-free retry reports the second failure', async () => {
    const c = controlled()
    const turn = c.tutor.ask('hello')
    await waitFor(() => c.events[0], 'request')
    c.events[0]({ type: 'error', message: 'function calling is unsupported' })
    await waitFor(() => c.events[1], 'fallback request')
    c.events[1]({ type: 'error', message: 'fallback server unavailable' })
    await turn
    assert.ok(c.chat.entries().some((e) => e.role === 'error' && e.content === 'fallback server unavailable'))
  })

  it('a confirmation can be answered synchronously when the card appears', async () => {
    const c = controlled()
    c.onEntries((entries) => {
      const card = entries.find((e) => e.role === 'confirm' && e.status === 'pending')
      if (card) c.tutor.answerConfirm(card.id, 'denied')
    })
    const turn = c.tutor.ask('run hello')
    await waitFor(() => c.events[0], 'request')
    c.events[0]({ type: 'tool_calls', toolCalls: [{ id: 'call', type: 'function', function: { name: 'run_file', arguments: '{"path":"hello.py"}' } }] })
    c.events[0]({ type: 'done', finishReason: 'tool_calls' })
    await waitFor(() => c.events[1], 'follow-up after answering the card')
    c.events[1]({ type: 'done', finishReason: 'stop' })
    await turn
    assert.ok(c.chat.entries().some((e) => e.role === 'confirm' && e.status === 'denied'))
    assert.strictEqual(a.host.lastRun(), null)
  })

  it('a token-limited tool call is never executed', async () => {
    const c = controlled()
    const turn = c.tutor.ask('create a file')
    await waitFor(() => c.events[0], 'request')
    c.events[0]({ type: 'tool_calls', toolCalls: [{ id: 'call', type: 'function', function: { name: 'create_file', arguments: '{"path":"should-not-exist.txt","content":"bad"}' } }] })
    c.events[0]({ type: 'done', finishReason: 'length' })
    await turn
    assert.ok(c.chat.entries().some((e) => e.role === 'notice' && /action was skipped/.test(e.content)))
    assert.ok(!c.chat.entries().some((e) => e.role === 'tool'))
  })

  it('stop at an approval card leaves valid model history for the next question', async () => {
    const c = controlled()
    const turn = c.tutor.ask('run hello')
    await waitFor(() => c.events[0], 'request')
    c.events[0]({ type: 'tool_calls', toolCalls: [{ id: 'pending-call', type: 'function', function: { name: 'run_file', arguments: '{"path":"hello.py"}' } }] })
    c.events[0]({ type: 'done', finishReason: 'tool_calls' })
    await waitFor(() => c.chat.entries().some((e) => e.role === 'confirm'), 'approval')
    c.tutor.stop()
    await turn
    const result = c.chat.history().at(-1)!
    assert.strictEqual(result.role, 'tool')
    assert.strictEqual(result.tool_call_id, 'pending-call')
    assert.match(result.content!, /outcome is unknown/)
  })

  it('repairs only unanswered calls without mutating saved model history', () => {
    const calls = ['first', 'second'].map((id) => ({ id, type: 'function' as const, function: { name: 'read_file', arguments: '{}' } }))
    const history: ChatMessage[] = [
      { role: 'assistant', content: null, tool_calls: calls },
      { role: 'tool', tool_call_id: 'first', content: 'already answered' },
      { role: 'user', content: 'next question' }
    ]
    const repaired = settleHistory(history)
    assert.strictEqual(repaired.length, 4)
    assert.strictEqual(repaired[2].tool_call_id, 'second')
    assert.strictEqual(repaired[3].role, 'user')
    assert.strictEqual(history.length, 3)
    assert.deepStrictEqual(settleHistory(repaired), repaired)
  })

  it('current chat metadata reflects a later question without needing a flush', () => {
    a.chat.setEntries([{ id: 'one', role: 'user', content: 'original title' }])
    a.chat.newChat()
    const first = a.chat.state().sessions[0]
    a.chat.switchChat(first.id)
    a.chat.setEntries([{ id: 'one', role: 'user', content: 'changed title' }])
    assert.strictEqual(a.chat.state().sessions.find((s) => s.id === first.id)?.title, 'changed title')
  })

  it('persists the selected chat separately from most-recent ordering', async () => {
    a.chat.setEntries([{ id: 'one', role: 'user', content: 'older chat' }])
    const first = a.chat.state().chatId
    a.chat.newChat()
    a.chat.setEntries([{ id: 'two', role: 'user', content: 'newer chat' }])
    await a.chat.flush()
    a.chat.switchChat(first)
    await a.chat.flush()
    const saved = (a.store as any).state.get('agentide.chats')
    assert.strictEqual(saved.activeId, first)
  })

  function isolatedController() {
    const data = new Map<string, unknown>()
    const subscriptions: vscode.Disposable[] = []
    const ctx = {
      extensionUri: vscode.extensions.getExtension('JamesWright.agentide-tutor')!.extensionUri,
      subscriptions,
      workspaceState: {
        get: (key: string) => data.get(key),
        update: async (key: string, value: unknown) => { data.set(key, structuredClone(value)) }
      }
    } as unknown as vscode.ExtensionContext
    const chat = new ChatController(ctx, a.host, a.settings)
    return { ctx, chat, async dispose() { chat.dispose(); subscriptions.forEach((d) => d.dispose()); await chat.flush() } }
  }

  it('preserves an unsent question when no model has been selected', async () => {
    const c = isolatedController()
    const before = a.settings.current
    const drafts: string[] = []
    let posted = false
    c.chat.draft = (text) => { drafts.push(text) }
    c.chat.postState = () => { posted = true }
    c.chat.tutor.ask = async () => {}
    a.settings.current = { ...before, chat: { ...before.chat, model: '' } }
    try {
      await c.chat.ask('keep my question')
      assert.deepStrictEqual(drafts, ['keep my question'])
      assert.strictEqual(posted, true)
      assert.strictEqual(c.chat.busy(), false)
    } finally { a.settings.current = before; await c.dispose() }
  })

  it('reload restores the chosen chat, including an intentionally empty new chat', async () => {
    const c = isolatedController()
    try {
      c.chat.setEntries([{ id: 'one', role: 'user', content: 'older' }])
      const first = c.chat.state().chatId
      c.chat.newChat()
      c.chat.setEntries([{ id: 'two', role: 'user', content: 'newer' }])
      await c.chat.flush()
      c.chat.switchChat(first)
      await c.chat.flush()
      const loaded = new ChatController(c.ctx, a.host, a.settings)
      assert.strictEqual(loaded.state().chatId, first)
      assert.strictEqual((loaded.entries()[0] as any).content, 'older')
      loaded.dispose()
      await loaded.flush()
      c.chat.newChat()
      const empty = c.chat.state().chatId
      await c.chat.flush()
      const blank = new ChatController(c.ctx, a.host, a.settings)
      assert.strictEqual(blank.state().chatId, empty)
      assert.deepStrictEqual(blank.entries(), [])
      blank.dispose()
      await blank.flush()
    } finally { await c.dispose() }
  })

  it('retains a draft until the webview handshake and sends it exactly once', async () => {
    const c = isolatedController()
    const posts: ToWebview[] = []
    let receive: (message: FromWebview) => void = () => {}
    const disposed = new vscode.EventEmitter<void>()
    const view = {
      webview: {
        cspSource: 'vscode-webview:',
        asWebviewUri: (uri: vscode.Uri) => uri,
        postMessage: async (message: ToWebview) => { posts.push(message); return true },
        onDidReceiveMessage: (callback: typeof receive) => { receive = callback; return new vscode.Disposable(() => {}) }
      },
      onDidDispose: disposed.event
    } as unknown as vscode.WebviewView
    try {
      c.chat.draft('keep this until ready')
      c.chat.resolveWebviewView(view)
      c.chat.postState()
      assert.ok(!posts.some((p) => p.type === 'draft'))
      receive({ type: 'ready' })
      assert.deepStrictEqual(posts.filter((p) => p.type === 'draft'), [{ type: 'draft', text: 'keep this until ready' }])
      c.chat.postState()
      assert.strictEqual(posts.filter((p) => p.type === 'draft').length, 1)
      disposed.fire()
      c.chat.draft('after disposal')
      assert.strictEqual(posts.filter((p) => p.type === 'draft').length, 1)
    } finally { disposed.dispose(); await c.dispose() }
  })

  it('snapshot detects changed text even when message counts stay the same', () => {
    const old: ChatSession = { id: 'chat', title: 'old', createdAt: 1, updatedAt: 2, entries: [{ id: 'entry', role: 'user', content: 'old' }], history: [] }
    const [next] = withSnapshot([old], { id: 'chat', entries: [{ id: 'entry', role: 'user', content: 'new' }], history: [], busy: false })
    assert.strictEqual(next.title, 'new')
    assert.ok(next.updatedAt > 2)
    assert.strictEqual(old.entries[0].role === 'user' && old.entries[0].content, 'old')
  })

  it('settles saved approvals and exports visible content without model history', () => {
    const entries: ChatEntry[] = [
      { id: 'u', role: 'user', content: 'Question', context: 'file.swift:2' },
      { id: 'a', role: 'assistant', content: '**Answer**\n\n```swift\nlet x = 1\n```', streaming: true },
      { id: 'c', role: 'confirm', tool: 'run_command', title: 'Run tests?', status: 'pending' },
      { id: 't', role: 'tool', name: 'read_file', label: 'Read file.swift', ok: true },
      { id: 'e', role: 'error', content: 'A visible error' }
    ]
    const settled = settle(entries)
    assert.strictEqual((settled[1] as any).streaming, false)
    assert.strictEqual((settled[2] as any).status, 'denied')
    const markdown = chatMarkdown(entries)
    assert.match(markdown, /^# Question\n/)
    assert.match(markdown, /Context: file.swift:2/)
    assert.match(markdown, /\*\*Answer\*\*/)
    assert.match(markdown, /Awaiting approval/)
    assert.match(markdown, /Action:\*\* Read file.swift/)
    assert.match(markdown, /Error:\*\* A visible error/)
  })
})
