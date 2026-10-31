// The little projects the integration tests work in (created fresh in the scratch folder).
import { mkdirSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

export const SWIFT = `// A tiny calculator
func add(_ a: Int, _ b: Int) -> Int {
    return a - b
}

func greet(_ name: String) -> String {
    return "Hello, \\(name)"
}

print("2 + 3 = \\(add(2, 3))")
print(greet("Ada"))
`

export const APP = {
  'Sources/main.swift': SWIFT,
  'hello.py': 'print("hello from python")\n',
  'fail.py': 'import sys\nprint("about to fail")\nprint("boom", file=sys.stderr)\nsys.exit(3)\n',
  'web/app.ts': 'export function double(n: number): number {\n  return n * 3\n}\n',
  'package.json': '{ "name": "fixture" }\n',
  'CLAUDE.md': '# Project rules\nAlways mention BANANA-RULE when explaining.\n'
}

export const WEB = {
  'src/app.ts': 'export function double(n: number): number {\n  return n * 3\n}\n',
  'src/other.ts': 'export const answer = 42\n',
  'AGENTS.md': '# Web rules\nPrefer MANGO-RULE in web code.\n',
  'src/AGENTS.md': '# Nested\nPAPAYA-RULE applies under src.\n'
}

export function writeTree(root: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
}

export function freshProject(scratch: string): { single: string; multi: string; workspaceFile: string } {
  const base = join(scratch, 'test-projects')
  rmSync(base, { recursive: true, force: true })
  const single = join(base, 'ios-app')
  const web = join(base, 'web-app')
  writeTree(single, APP)
  writeTree(web, WEB)
  const workspaceFile = join(base, 'two-repos.code-workspace')
  writeFileSync(workspaceFile, JSON.stringify({ folders: [{ path: 'ios-app', name: 'ios' }, { path: 'web-app', name: 'web' }] }, null, 2))
  return { single, multi: base, workspaceFile }
}
