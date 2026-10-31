// iOS support: finds the Xcode project, lists schemes and Simulator devices, and builds the
// shell command that builds + installs + launches the app (run through the same pty as F5).
import { execFile } from 'child_process'
import { promises as fsp } from 'fs'
import { tmpdir } from 'os'
import { join, dirname, basename } from 'path'
import { promisify } from 'util'
import type { IosDevice, IosInfo, IosProject, RunPlan } from '../shared/types'

const exec = promisify(execFile)
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const SKIP = new Set(['node_modules', 'Pods', 'DerivedData', 'build', 'Carthage'])

// Looks for an .xcworkspace (preferred) or .xcodeproj in the folder, then one level down.
export async function detectProject(root: string): Promise<IosProject | null> {
  const find = async (dir: string): Promise<IosProject | null> => {
    let names: string[]
    try {
      names = await fsp.readdir(dir)
    } catch {
      return null
    }
    const ext = (e: string) => names.filter((n) => n.endsWith(e)).sort()
    const ws = ext('.xcworkspace')[0]
    if (ws) return { kind: 'workspace', path: join(dir, ws), name: basename(ws, '.xcworkspace') }
    const proj = ext('.xcodeproj')[0]
    if (proj) return { kind: 'project', path: join(dir, proj), name: basename(proj, '.xcodeproj') }
    return null
  }
  const top = await find(root)
  if (top) return top
  let entries
  try {
    entries = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  for (const d of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!d.isDirectory() || d.name.startsWith('.') || SKIP.has(d.name) || /\.(xcodeproj|xcworkspace|app|framework)$/.test(d.name)) continue
    const hit = await find(join(root, d.name))
    if (hit) return hit
  }
  return null
}

async function listSchemes(p: IosProject): Promise<string[]> {
  const { stdout } = await exec('xcodebuild', ['-list', '-json', `-${p.kind}`, p.path], { cwd: dirname(p.path), maxBuffer: 20e6, timeout: 120000 })
  const json = JSON.parse(stdout.slice(stdout.indexOf('{')))
  return (json.workspace?.schemes || json.project?.schemes || []) as string[]
}

export async function detect(root: string): Promise<IosInfo> {
  const project = await detectProject(root)
  if (!project) return { project: null, schemes: [] }
  try {
    return { project, schemes: await listSchemes(project) }
  } catch {
    return { project, schemes: [] } // e.g. Xcode is not installed or the project could not be read
  }
}

// iPhones and iPads, newest iOS first (iPhones before iPads within a version).
export async function listDevices(): Promise<IosDevice[]> {
  const { stdout } = await exec('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { maxBuffer: 20e6 })
  const all = JSON.parse(stdout).devices as Record<string, { udid: string; name: string; state: string }[]>
  const out: (IosDevice & { v: number[] })[] = []
  for (const [runtime, devices] of Object.entries(all)) {
    const m = runtime.match(/\.iOS-(\d+(?:-\d+)*)$/)
    if (!m) continue
    const v = m[1].split('-').map(Number)
    for (const d of devices) {
      if (!/^(iPhone|iPad)/.test(d.name)) continue
      out.push({ udid: d.udid, name: d.name, runtime: 'iOS ' + v.join('.'), booted: d.state === 'Booted', v })
    }
  }
  const cmp = (a: number[], b: number[]) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (b[i] || 0) - (a[i] || 0)
    return 0
  }
  const kind = (n: string) => (n.startsWith('iPhone') ? 0 : 1)
  return out
    .map((d, i) => ({ d, i }))
    .sort((a, b) => cmp(a.d.v, b.d.v) || kind(a.d.name) - kind(b.d.name) || a.i - b.i)
    .map(({ d: { v: _v, ...d } }) => d)
}

// Written to disk and run with bash, so the Run tab shows a short label instead of this script.
// Build errors come out as `/abs/path.swift:12:5: error: …`, which the renderer turns into squiggles.
const RUN_SCRIPT = `#!/bin/bash
# usage: run-ios.sh <workspace|project> <path> <scheme> <udid> <derivedDataPath> <deviceName>
KIND="$1"; CONTAINER="$2"; SCHEME="$3"; UDID="$4"; DD="$5"; NAME="$6"

echo "Building \${SCHEME} for \${NAME}…"
# -quiet leaves just warnings and errors. awk then drops the compiler's giant "Failed frontend command" dump
# (the real error is printed above it); PIPESTATUS keeps xcodebuild's own exit code.
xcodebuild "-$KIND" "$CONTAINER" -scheme "$SCHEME" -destination "platform=iOS Simulator,id=$UDID" \\
  -derivedDataPath "$DD" -quiet build 2>&1 |
  awk '/^Failed frontend command:/ || /^SwiftCompile / || /^error: the following command failed/ || length($0) > 800 { next } { print; fflush() }'
rc=\${PIPESTATUS[0]}
if [ $rc -ne 0 ]; then
  echo
  echo "Build failed (exit code $rc). The errors are listed in the Problems tab."
  exit $rc
fi

PRODUCTS="$DD/Build/Products/Debug-iphonesimulator"
APP="$PRODUCTS/$SCHEME.app"
[ -d "$APP" ] || APP=$(ls -dt "$PRODUCTS"/*.app 2>/dev/null | head -1)
if [ ! -d "$APP" ]; then
  echo "Build finished, but no .app was found in $PRODUCTS (is this scheme an app?)"
  exit 1
fi
BID=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist") || exit 1

if xcrun simctl list devices booted | grep -q "$UDID"; then
  echo "Installing on \${NAME}…"
else
  echo "Starting \${NAME} (a simulator's very first boot can take a few minutes)…"
fi
xcrun simctl boot "$UDID" >/dev/null 2>&1 # fails harmlessly when it is already booted
xcrun simctl bootstatus "$UDID" -b >/dev/null 2>&1
# The window app is Simulator.app, or DeviceHub.app in Xcode 27 where it replaced it.
open -a Simulator --args -CurrentDeviceUDID "$UDID" 2>/dev/null || open -a DeviceHub 2>/dev/null
xcrun simctl install "$UDID" "$APP" || exit 1

# Stop (or closing the panel) hangs up this shell. The app runs inside the simulator, so close it here too.
trap 'xcrun simctl terminate "$UDID" "$BID" >/dev/null 2>&1' EXIT
echo "Launching $BID (press Stop to close the app)"
xcrun simctl launch --console-pty --terminate-running-process "$UDID" "$BID"
`

export async function runPlan(root: string, project: IosProject, scheme: string, device: { udid: string; name: string }): Promise<RunPlan> {
  const script = join(tmpdir(), 'agentide-run-ios.sh')
  await fsp.writeFile(script, RUN_SCRIPT, { mode: 0o755 })
  const derived = join(root, '.build', 'agentide') // inside .build, which the editor already ignores
  const args = [project.kind, project.path, scheme, device.udid, derived, device.name].map(q).join(' ')
  return { command: `bash ${q(script)} ${args}`, cwd: dirname(project.path), label: `Build and run ${scheme} on ${device.name}` }
}

// Saves a PNG of the Simulator screen to ~/Pictures/AgentIDE and returns its path.
export async function screenshot(udid: string, picturesDir: string): Promise<string> {
  const dir = join(picturesDir, 'AgentIDE')
  await fsp.mkdir(dir, { recursive: true })
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
  const file = join(dir, `Simulator-${stamp}.png`)
  try {
    await exec('xcrun', ['simctl', 'io', udid, 'screenshot', file])
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr || (e as Error).message)
    throw new Error(/state: Shutdown|not booted/i.test(msg) ? 'The Simulator is not running. Press F5 first.' : msg.trim().split('\n').pop() || 'Screenshot failed')
  }
  return file
}

// Writes a new app into a fresh folder inside `parent` (MyApp, then MyApp2, ...) and returns its path.
export async function createSwiftUIApp(parent: string, name: string, files: (n: string) => Record<string, string>): Promise<string> {
  let dir = join(parent, name)
  for (let n = 2; await fsp.stat(dir).then(() => true, () => false); n++) dir = join(parent, `${name}${n}`)
  const finalName = basename(dir)
  for (const [rel, content] of Object.entries(files(finalName))) {
    await fsp.mkdir(dirname(join(dir, rel)), { recursive: true })
    await fsp.writeFile(join(dir, rel), content)
  }
  return dir
}
