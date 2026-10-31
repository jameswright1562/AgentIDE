// Settings > AI Providers: the list of provider cards and the "Add a provider" menu.
import { Plus } from 'lucide-react'
import type { Settings } from '@shared/types'
import { uid } from '../../store'
import { PRESETS } from './providerKinds'
import { ProviderEditor } from './ProviderEditors'

export default function ProvidersTab({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  return (
    <>
      <p className="muted">
        Use your Claude or ChatGPT subscription, or any server that speaks the OpenAI Chat Completions API. API requests go from the app directly to the provider.
      </p>
      {s.providers.map((p, i) => (
        <ProviderEditor
          key={p.id}
          p={p}
          onChange={(np) => setS({ ...s, providers: s.providers.map((x, j) => (j === i ? np : x)) })}
          onDelete={() => setS({ ...s, providers: s.providers.filter((_, j) => j !== i) })}
        />
      ))}
      <div className="add-provider">
        <Plus size={14} />
        <select
          value=""
          onChange={(e) => {
            const preset = PRESETS.find((x) => x.name === e.target.value)
            if (preset) setS({ ...s, providers: [...s.providers, { id: uid(), name: preset.name, baseUrl: preset.baseUrl, apiKey: '', kind: preset.kind }] })
          }}
        >
          <option value="">Add a provider…</option>
          {PRESETS.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
      </div>
    </>
  )
}
