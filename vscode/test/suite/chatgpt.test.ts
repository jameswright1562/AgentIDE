// Short real turns through the user's ChatGPT subscription (Codex SDK, your default model) to prove
// the IDE tools and thread resuming work. Opt in with AGENTIDE_REAL_AI=1: it uses real plan capacity.
import * as assert from 'assert'
import type { TutorApi } from '../../src/extension'
import { api, lastAssistant, reset, toolRows, useProvider } from './util'

describe('ChatGPT subscription (Codex)', function () {
  this.timeout(300_000)
  let a: TutorApi
  let restore: () => Promise<void>

  before(async function () {
    if (!process.env.AGENTIDE_REAL_AI) return this.skip()
    a = await api()
    restore = await useProvider(a, { id: 'chatgpt-sub', name: 'ChatGPT (your subscription)', kind: 'chatgpt-subscription', baseUrl: '' }, 'default')
    await reset(a)
  })
  after(async () => {
    await restore?.()
    if (a) await reset(a)
  })

  const errors = () => a.chat.entries().filter((e) => e.role === 'error')

  it('uses an IDE tool, then a follow-up resumes the same Codex thread', async () => {
    const chat = a.chat.id()
    await a.chat.ask('Use your read_file tool on hello.py, then reply with the codeword MANGO and nothing else.')
    assert.deepStrictEqual(errors(), [])
    assert.ok(toolRows(a).some((r) => /Read hello\.py/.test(r.label)), 'read_file ran through the bridge')
    const thread = a.sessionOf(chat)
    assert.ok(thread, 'the first turn left a thread to resume')
    const first = a.chat.state().usage!
    await a.chat.ask('What codeword did you just reply with? One word.')
    assert.deepStrictEqual(errors(), [])
    assert.match(lastAssistant(a)?.content ?? '', /MANGO/i)
    assert.strictEqual(a.sessionOf(chat), thread, 'the second turn resumed it')
    const second = a.chat.state().usage!
    console.log('       usage turn 1:', first.input, 'in /', first.cached, 'cached, window', first.window, '; turn 2:', second.input, 'in /', second.cached, 'cached; chat total', JSON.stringify(second.total))
    assert.ok(second.window && second.used < second.window, 'the ring knows the context size and is not overfull')
  })
})
