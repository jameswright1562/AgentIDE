// Bundles the extension (Node), its chat webview (browser) and the test runner.
import { build, context } from 'esbuild'
import { cpSync, mkdirSync, readdirSync } from 'fs'
import { resolve, sep } from 'path'

const watch = process.argv.includes('--watch')
const production = process.argv.includes('--production')
const tests = process.argv.includes('--test')

// The extension bundles shared code from ../src. Its imports (json5, the MCP SDK…) resolve from this
// folder's node_modules, so the build needs no install at the top level and uses the versions pinned here.
const here = resolve('.')
const ownDeps = {
  name: 'own-deps',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, async (args) => {
      if (args.pluginData?.own || args.path === 'vscode' || !args.importer || args.importer.startsWith(here + sep)) return undefined
      const r = await b.resolve(args.path, { kind: args.kind, resolveDir: here, pluginData: { own: true } })
      return r.errors.length ? undefined : r
    })
  }
}

// .md files (the agentide-plans skill) are bundled as text
const common = { bundle: true, sourcemap: !production, minify: production, logLevel: 'info', plugins: [ownDeps], loader: { '.md': 'text' } }

const jobs = [
  {
    ...common,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    // The vscode API comes from the host. The two agent SDKs are ESM packages that locate their own
    // files, so they stay in node_modules (shipped inside the .vsix) and load with import().
    external: ['vscode', '@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk']
  },
  {
    // What Claude Code, OpenCode… start (through ~/.agentide/mcp/agentide-mcp); it has no dependencies at run time
    ...common,
    entryPoints: ['src/agent-link/shim.ts'],
    outfile: 'dist/agentide-mcp.js',
    platform: 'node',
    format: 'cjs',
    target: 'node20'
  },
  {
    ...common,
    entryPoints: ['webview/main.ts'],
    outfile: 'dist/webview.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022'
  },
  {
    ...common,
    entryPoints: ['webview/connections.ts'],
    outfile: 'dist/connections.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022'
  }
]

if (tests)
  jobs.push({
    ...common,
    minify: false,
    entryPoints: {
      run: 'test/run.ts',
      'suite/index': 'test/suite/index.ts',
      ...Object.fromEntries(readdirSync('test/suite').filter((f) => f.endsWith('.test.ts')).map((f) => [`suite/${f.slice(0, -3)}`, `test/suite/${f}`]))
    },
    outdir: 'dist-test',
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode', 'mocha', '@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk']
  })

mkdirSync('dist', { recursive: true })
cpSync('node_modules/@vscode/codicons/dist/codicon.css', 'dist/codicon.css')
cpSync('node_modules/@vscode/codicons/dist/codicon.ttf', 'dist/codicon.ttf')

for (const job of jobs) {
  if (watch) await (await context(job)).watch()
  else await build(job)
}
