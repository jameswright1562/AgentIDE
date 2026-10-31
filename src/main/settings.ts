import { app, safeStorage } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import type { Settings } from '../shared/types'
import { defaultSettings, fimProvider, planProviders, subscriptionProviders } from '../core/defaults'

const file = () => join(app.getPath('userData'), 'settings.json')

export { defaultSettings, subscriptionProviders, fimProvider } from '../core/defaults'

let cache: Settings | null = null

function encrypt(s: string): string {
  if (!s) return ''
  if (!safeStorage.isEncryptionAvailable()) return 'plain:' + s
  return 'enc:' + safeStorage.encryptString(s).toString('base64')
}

function decrypt(s: string): string {
  if (!s) return ''
  if (s.startsWith('plain:')) return s.slice(6)
  if (s.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(s.slice(4), 'base64'))
    } catch {
      return ''
    }
  }
  return s
}

export function loadSettings(): Settings {
  if (cache) return cache
  const defaults = defaultSettings()
  try {
    if (existsSync(file())) {
      const raw = JSON.parse(readFileSync(file(), 'utf8'))
      const merged: Settings = {
        ...defaults,
        ...raw,
        chat: { ...defaults.chat, ...raw.chat },
        inline: { ...defaults.inline, ...raw.inline },
        learning: { ...defaults.learning, ...raw.learning },
        editor: { ...defaults.editor, ...raw.editor }
      }
      merged.providers = (merged.providers || []).map((p) => ({ ...p, apiKey: decrypt(p.apiKey) }))
      // older settings files: offer the subscription providers once (you can remove them)
      if (!raw.subscriptionsAdded) {
        merged.providers.push(...subscriptionProviders().filter((s) => !merged.providers.some((p) => p.kind === s.kind)))
        merged.subscriptionsAdded = true
      }
      // offer the local FIM provider once; the app picks it for suggestions if its server is running
      if (!raw.fimAdded) {
        if (!merged.providers.some((p) => p.kind === 'llamacpp-fim')) merged.providers.push(fimProvider())
        merged.fimAdded = true
        merged.fimOffered = false // existing settings: the app may switch suggestions to a running FIM server once
      }
      // offer the OpenCode Go and NanoGPT plans once
      if (!raw.plansAdded) {
        merged.providers.push(...planProviders().filter((s) => !merged.providers.some((p) => p.id === s.id)))
        merged.plansAdded = true
      }
      cache = merged
      return merged
    }
  } catch (e) {
    console.error('Failed to read settings', e)
  }
  cache = defaults
  return defaults
}

export function saveSettings(s: Settings): void {
  cache = s
  const dir = app.getPath('userData')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const onDisk = { ...s, providers: s.providers.map((p) => ({ ...p, apiKey: encrypt(p.apiKey) })) }
  writeFileSync(file(), JSON.stringify(onDisk, null, 2))
}
