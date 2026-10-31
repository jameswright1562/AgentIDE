// Asking the local llama.cpp (fill-in-the-middle) server whether it is running, and showing the answer.
import { useEffect, useState } from 'react'
import { RefreshCw, Check } from 'lucide-react'
import type { FimStatus } from '@shared/types'

// Asks the llama.cpp server who it is; re-checks every few seconds while it is not answering.
export function useFimStatus(baseUrl: string | null): [FimStatus | null, () => void] {
  const [st, setSt] = useState<FimStatus | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (baseUrl === null) return
    let live = true
    const check = () => window.api.fimStatus(baseUrl).then((r) => live && setSt(r))
    check()
    const t = window.setInterval(() => !st?.up && check(), 4000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [baseUrl, n, st?.up])
  return [st, () => (setSt(null), setN(n + 1))]
}

export const START_FIM = 'llama-server -m <model.gguf> --port 8012 -c 8192 -ngl 99 --cache-reuse 256'

export function FimState({ st }: { st: FimStatus | null }) {
  if (!st)
    return (
      <span className="muted small">
        <RefreshCw size={12} className="spin" /> Checking the server…
      </span>
    )
  return st.up ? (
    <span className="ok-text">
      <Check size={13} /> Running{st.model && ` · ${st.model}`}
      {st.nCtx > 0 && ` · ${st.nCtx} token context`}
    </span>
  ) : (
    <span className="warn-text">{st.error || 'Not running'}</span>
  )
}
