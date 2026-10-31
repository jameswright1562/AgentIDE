import { existsSync } from 'fs'
import { dirname, extname, join, basename } from 'path'
import { tmpdir } from 'os'

// POSIX single quotes: safe for any path or argument in zsh / bash
export const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
const q = shellQuote

// Works out how to run a file. Returns the shell command and the folder to run it in.
export function runCommandFor(file: string, root?: string): { command: string; cwd: string } {
  const ext = extname(file).toLowerCase()
  const dir = dirname(file)
  const out = join(tmpdir(), 'agentide-' + basename(file, ext))
  if (ext === '.swift') {
    if (root && existsSync(join(root, 'Package.swift'))) return { command: 'swift run', cwd: root }
    return { command: `swift ${q(file)}`, cwd: dir }
  }
  const table: Record<string, string> = {
    '.py': `python3 ${q(file)}`,
    '.js': `node ${q(file)}`,
    '.mjs': `node ${q(file)}`,
    '.ts': `npx --yes tsx ${q(file)}`,
    '.go': `go run ${q(file)}`,
    '.rb': `ruby ${q(file)}`,
    '.sh': `bash ${q(file)}`,
    '.zsh': `zsh ${q(file)}`,
    '.c': `cc ${q(file)} -o ${q(out)} && ${q(out)}`,
    '.cpp': `c++ -std=c++20 ${q(file)} -o ${q(out)} && ${q(out)}`,
    '.rs': `rustc ${q(file)} -o ${q(out)} && ${q(out)}`,
    '.java': `java ${q(file)}`,
    '.kt': `kotlinc -script ${q(file)}`,
    '.php': `php ${q(file)}`,
    '.lua': `lua ${q(file)}`
  }
  const command = table[ext]
  if (!command) throw new Error(`Don't know how to run ${ext || 'this'} files yet.`)
  return { command, cwd: dir }
}
