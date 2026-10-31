// iOS project state: finds the Xcode project in the open folder, loads its schemes and the
// Simulator devices, and remembers the user's scheme + device choice per project.
import { get, set, toast } from './store'
import { onFolderOpened } from './editor/workspace'
import type { IosDevice, IosProject } from '@shared/types'

const key = (root: string) => 'ios:' + root
const empty = { project: null, root: null, schemes: [], devices: [], scheme: null, udid: null, loading: false }

function saved(root: string): { scheme?: string; udid?: string } {
  try {
    return JSON.parse(localStorage.getItem(key(root)) || '{}')
  } catch {
    return {}
  }
}

function remember(): void {
  const { scheme, udid, root } = get().ios
  if (!root) return
  try {
    localStorage.setItem(key(root), JSON.stringify({ scheme, udid }))
  } catch {
    /* storage unavailable: the choice just won't persist */
  }
}

let lastRoot: string | null = null

// Looks through the workspace folders in order; the first one with an Xcode project wins.
export async function refreshIos(): Promise<void> {
  const ws = get().wsKey
  if (!ws) return set({ ios: { ...get().ios, ...empty } })
  // another workspace's project must not linger while this one loads
  set({ ios: { ...get().ios, ...(ws === lastRoot ? {} : empty), loading: true } })
  lastRoot = ws
  let root: string | null = null
  let info: { project: IosProject | null; schemes: string[] } = { project: null, schemes: [] }
  for (const f of get().folders) {
    info = await window.api.iosDetect(f.path).catch(() => ({ project: null, schemes: [] as string[] }))
    if (info.project) {
      root = f.path
      break
    }
  }
  const devices: IosDevice[] = info.project ? await window.api.iosDevices().catch(() => []) : []
  if (get().wsKey !== ws) return // the user opened another workspace meanwhile
  if (!root) return set({ ios: { ...get().ios, ...empty } })
  const prev = saved(root)
  const scheme = info.schemes.find((s) => s === prev.scheme) ?? info.schemes.find((s) => s === info.project?.name) ?? info.schemes[0] ?? null
  const udid = devices.find((d) => d.udid === prev.udid)?.udid ?? devices.find((d) => d.booted)?.udid ?? devices[0]?.udid ?? null
  set({ ios: { ...get().ios, project: info.project, root, schemes: info.schemes, devices, scheme, udid, loading: false } })
}

export function pickScheme(scheme: string): void {
  set({ ios: { ...get().ios, scheme } })
  remember()
}

export function pickDevice(udid: string): void {
  set({ ios: { ...get().ios, udid } })
  remember()
}

export const selectedDevice = () => get().ios.devices.find((d) => d.udid === get().ios.udid)

// What F5 will do in an iOS project, e.g. "Build and run MyApp on iPhone 18 Pro".
export function iosRunLabel(): string {
  const { scheme } = get().ios
  return `Build and run ${scheme ?? 'the app'} on ${selectedDevice()?.name ?? 'the Simulator'}`
}

export async function screenshotSimulator(): Promise<void> {
  const udid = get().ios.udid
  if (!udid) return toast('No simulator selected')
  try {
    const file = await window.api.iosScreenshot(udid)
    toast(`Screenshot saved: ${file.replace(/^\/Users\/[^/]+/, '~')}`)
  } catch (e) {
    toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }
}

onFolderOpened(() => void refreshIos())
