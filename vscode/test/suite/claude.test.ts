// Three short real turns through the user's Claude subscription (model "haiku") to prove the Claude Agent SDK
// and the MCP bridge work from the extension host. Opt in with AGENTIDE_REAL_AI=1: it uses real plan capacity.
import * as assert from 'assert'
import type { TutorApi } from '../../src/extension'
import { api, lastAssistant, pendingConfirm, reset, toolRows, useProvider, waitFor } from './util'

describe('Claude subscription (haiku)', function () {
  this.timeout(240_000)
  let a: TutorApi
  let restore: () => Promise<void>

  before(async function () {
    if (!process.env.AGENTIDE_REAL_AI) return this.skip()
    a = await api()
    restore = await useProvider(a, { id: 'claude-sub', name: 'Claude (your subscription)', kind: 'claude-subscription', baseUrl: '' }, 'haiku')
    await reset(a)
  })
  after(async () => {
    await restore?.()
    if (a) await reset(a)
  })

  const show = () => console.log('      ', JSON.stringify(a.chat.entries().map((e) => (e.role === 'tool' ? `tool:${e.label}` : e.role === 'assistant' ? `assistant:${e.content.slice(0, 100).replace(/\n/g, ' ')}` : e.role === 'confirm' ? `confirm:${e.title}:${e.status}` : e.role === 'error' ? `ERROR:${e.content.slice(0, 200)}` : e.role))))
  const errors = () => a.chat.entries().filter((e) => e.role === 'error')

  it('turn 1: a plain answer streams back', async () => {
    await a.chat.ask('Say hello to me in exactly three words, nothing else.')
    show()
    assert.deepStrictEqual(errors(), [])
    assert.ok((lastAssistant(a)?.content.trim().length ?? 0) > 0)
  })

  it('turn 2: the model calls an IDE tool through the MCP bridge and a note appears on the code', async () => {
    a.chat.newChat()
    await a.chat.ask('Use your annotate_code tool to pin one note on line 3 of Sources/main.swift (kind "change", title "Wrong operator"), explaining that add() subtracts. Then reply with one short sentence.')
    show()
    assert.deepStrictEqual(errors(), [])
    const notes = a.notes.describe()
    assert.ok(notes.length >= 1, 'a note was pinned')
    assert.strictEqual(notes[0].startLine, 3)
    assert.ok(toolRows(a).some((r) => /Note on Sources\/main\.swift:3/.test(r.label)))
  })

  it('a follow-up resumes the same Claude session and sends only the new message', async () => {
    a.chat.newChat()
    const chat = a.chat.id()
    await a.chat.ask('Remember the codeword PINEAPPLE. Reply with just OK.')
    assert.deepStrictEqual(errors(), [])
    const session = a.sessionOf(chat)
    assert.ok(session, 'the first turn left a session to resume')
    const first = a.chat.state().usage!
    await a.chat.ask('What was the codeword? Reply with the one word.')
    show()
    assert.deepStrictEqual(errors(), [])
    assert.match(lastAssistant(a)?.content ?? '', /PINEAPPLE/i)
    assert.strictEqual(a.sessionOf(chat), session, 'the second turn resumed it')
    const second = a.chat.state().usage!
    console.log('       usage turn 1:', first.input, 'in /', first.cached, 'cached; turn 2:', second.input, 'in /', second.cached, 'cached')
    assert.ok(second.cached > 0, 'the resumed turn reads its earlier context from the cache')
  })

  it('turn 3: run_file waits for the OK card; Run executes it and Claude reports the output', async () => {
    a.chat.newChat()
    const turn = a.chat.ask('Use your run_file tool to run hello.py, then tell me in one short sentence what it printed.')
    const card = (await waitFor(() => pendingConfirm(a), 'the OK card', 120_000)) as any
    assert.strictEqual(card.tool, 'run_file')
    a.chat.tutor.answerConfirm(card.id, 'approved')
    await turn
    show()
    assert.deepStrictEqual(errors(), [])
    assert.ok(toolRows(a).some((r) => /Ran hello\.py → exit 0/.test(r.label)))
    assert.match(lastAssistant(a)?.content ?? '', /hello/i)
  })
})
