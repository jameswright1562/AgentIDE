// Client for a local llama.cpp server running a fill-in-the-middle model (llama-server's /infill).
// Plain fetch, so the app's main process and the VS Code extension share it. The prompt layout is
// src/shared/fim.ts.
import type { FimRequest, FimResult, FimStatus, Provider } from '../shared/types'

const DEFAULT_URL = 'http://127.0.0.1:8012'

// People paste the OpenAI-style "/v1" or the full endpoint; the server's own routes sit at the root.
export const fimBase = (baseUrl: string): string => (baseUrl.trim() || DEFAULT_URL).replace(/\/+$/, '').replace(/\/(v1|infill)$/, '')

const modelName = (props: any): string => {
  const raw = String(props?.model_alias || props?.model_path || '')
  return raw.split('/').pop()!.replace(/\.gguf$/i, '')
}

// Is the server up, and which model is it serving? A short timeout keeps the UI snappy when it is not.
export async function fimStatus(baseUrl: string): Promise<FimStatus> {
  const root = fimBase(baseUrl)
  try {
    const health = await fetch(root + '/health', { signal: AbortSignal.timeout(1500) })
    if (!health.ok) return { up: false, model: '', nCtx: 0, error: health.status === 503 ? 'The model is still loading' : `HTTP ${health.status}` }
    const props: any = await (await fetch(root + '/props', { signal: AbortSignal.timeout(1500) })).json().catch(() => ({}))
    return { up: true, model: modelName(props), nCtx: props?.default_generation_settings?.n_ctx ?? 0 }
  } catch {
    return { up: false, model: '', nCtx: 0, error: `Nothing is listening at ${root}` }
  }
}

// One completion. An abort through `signal` returns an empty result; other failures throw.
export async function fimRequest(p: Provider, req: Omit<FimRequest, 'providerId'>, signal: AbortSignal): Promise<FimResult> {
  const started = performance.now()
  try {
    const res = await fetch(fimBase(p.baseUrl) + '/infill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      body: JSON.stringify({
        input_prefix: req.prefix,
        input_suffix: req.suffix,
        input_extra: req.extra,
        n_predict: req.maxTokens,
        temperature: 0, // greedy: the same cursor position gives the same suggestion
        top_k: 1,
        cache_prompt: true, // reuse the processed prompt from the previous keystroke
        stop: req.stop
      })
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
    const j: any = await res.json()
    return {
      text: j.content ?? '',
      cut: j.stop_type === 'limit',
      ms: Math.round(performance.now() - started),
      promptTokens: j.tokens_evaluated ?? 0,
      cachedTokens: j.tokens_cached ?? 0
    }
  } catch (e: any) {
    if (e?.name === 'AbortError' && signal.aborted) return { text: '', cut: false, ms: 0, promptTokens: 0, cachedTokens: 0 }
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new Error('The FIM server took too long to answer')
    if (e instanceof TypeError) throw new Error(`Can't reach the FIM server at ${fimBase(p.baseUrl)}`) // fetch's "failed to connect"
    throw e
  }
}
