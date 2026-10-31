// Finding files that ship inside the app's node_modules (the agent SDKs' binaries, the language servers).
import { existsSync } from 'fs'
import { dirname, join } from 'path'

// Inside the packaged app, binaries live in app.asar.unpacked (they can't run from the archive).
export const unpacked = (p: string) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')

export function resolvePkg(name: string, from?: string): string | null {
  try {
    return dirname(require.resolve(`${name}/package.json`, from ? { paths: [from] } : undefined))
  } catch {
    return null
  }
}

// "typescript-language-server/lib/cli.mjs" -> its real path, or null if this build doesn't have it.
export function bundledFile(spec: string): string | null {
  const parts = spec.split('/')
  const n = spec.startsWith('@') ? 2 : 1 // scoped packages have two segments
  const dir = resolvePkg(parts.slice(0, n).join('/'))
  const file = dir && join(unpacked(dir), ...parts.slice(n))
  return file && existsSync(file) ? file : null
}
