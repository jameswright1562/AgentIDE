// The app's side of the local llama.cpp FIM client (src/core/fim-client.ts): finds the provider in
// settings and lets the renderer cancel a request by id.
import type { FimRequest, FimResult, Provider } from '../shared/types'
import { fimRequest } from '../core/fim-client'
import { loadSettings } from './settings'

export { fimStatus } from '../core/fim-client'

const controllers = new Map<string, AbortController>()

function provider(id: string): Provider {
  const p = loadSettings().providers.find((x) => x.id === id)
  if (!p) throw new Error(`Provider "${id}" not found. Pick one in Settings.`)
  return p
}

export function abortFim(requestId: string): void {
  controllers.get(requestId)?.abort()
  controllers.delete(requestId)
}

export async function fimComplete(requestId: string, req: FimRequest): Promise<FimResult> {
  const p = provider(req.providerId)
  const ctrl = new AbortController()
  controllers.set(requestId, ctrl)
  try {
    return await fimRequest(p, req, ctrl.signal)
  } finally {
    controllers.delete(requestId)
  }
}
