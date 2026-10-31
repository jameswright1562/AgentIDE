// Sends one chat request to whichever kind of provider it names (an OpenAI-compatible API, or the
// Claude / ChatGPT subscription agents). No Electron in here: the app's ai.ts and the VS Code
// extension both call it.
import type { ChatRequest, ChatStreamEvent, Provider } from '../shared/types'
import { completeOpenAI, listOpenAIModels, streamOpenAI } from '../core/openai'
import { abortAgent, isSubscription, streamAgent, subModels, type SubKind } from './agents'

const controllers = new Map<string, AbortController>()

// `withTools`: whoever listens to `send` runs the tutor's tools for the subscription agents.
export async function streamChatTo(p: Provider | undefined, requestId: string, req: ChatRequest, send: (e: ChatStreamEvent) => void, withTools = true): Promise<void> {
  if (p && isSubscription(p)) return streamAgent(requestId, req, p, send, withTools)
  if (!p) return send({ type: 'error', message: `Provider "${req.providerId}" not found. Pick one in Settings.` })
  const ctrl = new AbortController()
  controllers.set(requestId, ctrl)
  try {
    await streamOpenAI(p, req, send, ctrl)
  } finally {
    controllers.delete(requestId)
  }
}

export function abortChat(requestId: string): void {
  abortAgent(requestId)
  controllers.get(requestId)?.abort()
  controllers.delete(requestId)
}

// One-shot completion used for inline (ghost text) suggestions.
export async function completeWith(p: Provider | undefined, requestId: string, req: ChatRequest): Promise<string> {
  if (!p) throw new Error(`Provider "${req.providerId}" not found. Pick one in Settings.`)
  if (isSubscription(p)) {
    let text = ''
    let error = ''
    await streamAgent(requestId, { ...req, tools: undefined }, p, (e) => {
      if (e.type === 'delta') text += e.content
      else if (e.type === 'error') error = e.message
    })
    if (error) throw new Error(error)
    return text
  }
  const ctrl = new AbortController()
  controllers.set(requestId, ctrl)
  try {
    return await completeOpenAI(p, req, ctrl.signal)
  } finally {
    controllers.delete(requestId)
  }
}

export async function modelsFor(p: Provider): Promise<string[]> {
  return isSubscription(p) ? subModels(p.kind as SubKind) : listOpenAIModels(p)
}
