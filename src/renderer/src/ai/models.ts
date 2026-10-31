// Cached model lists per provider (GET /models), shared by every model picker.
import { create } from 'zustand'
import type { Provider } from '@shared/types'

export interface ModelList {
  status: 'loading' | 'ok' | 'error'
  models: string[]
  error?: string
}

export const useModelLists = create<Record<string, ModelList>>(() => ({}))

// Endpoints that list models we can't chat with.
const NOT_CHAT = /embed|whisper|tts|dall-e|moderation|transcribe|rerank|image-|davinci-002|babbage/i

export const providerKey = (p: Provider) => [p.id, p.baseUrl, p.apiKey, JSON.stringify(p.headers || {})].join('|')

export async function fetchModels(p: Provider, force = false): Promise<ModelList> {
  const key = providerKey(p)
  const cur = useModelLists.getState()[key]
  if (cur && !force && cur.status !== 'error') return cur
  useModelLists.setState({ [key]: { status: 'loading', models: cur?.models || [] } })
  try {
    const all = await window.api.listModels(p)
    const models = all.filter((m) => !NOT_CHAT.test(m))
    const next: ModelList = { status: 'ok', models: models.length ? models : all }
    useModelLists.setState({ [key]: next })
    return next
  } catch (e) {
    const error = String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    const next: ModelList = { status: 'error', models: [], error }
    useModelLists.setState({ [key]: next })
    return next
  }
}
