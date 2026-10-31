// The Settings dialog: the tab list, Save / Cancel, and a draft copy of the settings that the tabs edit.
import { useEffect, useState } from 'react'
import { X, Server, Cpu, GraduationCap, Code2 } from 'lucide-react'
import type { Settings } from '@shared/types'
import { useStore, set, get, toast } from '../store'
import ProvidersTab from './settings/ProvidersTab'
import ModelsTab from './settings/ModelsTab'
import LearningTab from './settings/LearningTab'
import EditorTab from './settings/EditorTab'

export default function SettingsModal() {
  const overlay = useStore((st) => st.overlay)
  const tab = useStore((st) => st.settingsTab)
  const [s, setS] = useState<Settings | null>(null)

  useEffect(() => {
    if (overlay === 'settings') setS(structuredClone(get().settings!))
  }, [overlay])

  if (overlay !== 'settings' || !s) return null

  const close = () => set({ overlay: null })
  const save = async () => {
    set({ settings: s, overlay: null })
    await window.api.setSettings(s)
    toast('Settings saved')
  }
  const tabs = [
    { id: 'providers', label: 'AI Providers', icon: <Server size={15} /> },
    { id: 'models', label: 'Models', icon: <Cpu size={15} /> },
    { id: 'learning', label: 'Learning', icon: <GraduationCap size={15} /> },
    { id: 'editor', label: 'Editor', icon: <Code2 size={15} /> }
  ]

  return (
    <div className="overlay-backdrop" onMouseDown={close}>
      <div className="settings" onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-nav">
          <h3>Settings</h3>
          {tabs.map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => set({ settingsTab: t.id })}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>
        <div className="settings-main">
          <div className="settings-head">
            <h2>{tabs.find((t) => t.id === tab)?.label}</h2>
            <button className="icon-btn" onClick={close}>
              <X size={16} />
            </button>
          </div>
          <div className="settings-body">
            {tab === 'providers' && <ProvidersTab s={s} setS={setS} />}
            {tab === 'models' && <ModelsTab s={s} setS={setS} />}
            {tab === 'learning' && <LearningTab s={s} setS={setS} />}
            {tab === 'editor' && <EditorTab s={s} setS={setS} />}
          </div>
          <div className="settings-foot">
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn primary" onClick={save}>
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
