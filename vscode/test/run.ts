// Launches VS Code (an isolated profile in the scratch folder), loads the extension and runs the mocha suites.
// Usage: node dist-test/run.js [dev|multiroot|real|installed]
import { runTests } from '@vscode/test-electron'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { freshProject } from './fixtures'

const scratch = process.env.VSX_SCRATCH || join(require('os').tmpdir(), 'agentide-vsx-tests')
const mode = process.argv[2] || 'dev'
const vscodeExecutablePath = process.env.VSCODE_EXE || '/Applications/Visual Studio Code.app/Contents/MacOS/Code'
const extRoot = resolve(__dirname, '..') // vscode/

async function main(): Promise<void> {
  // This may run inside a Claude Code session: don't hand its settings (API base URL, session ids…) to the SDK in VS Code
  for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)/.test(k)) delete process.env[k]
  const projects = freshProject(scratch)
  // dev runs use a throwaway profile; "installed" runs use the profile the .vsix was installed into
  const installed = mode === 'installed'
  // VS Code puts a unix socket in the user-data dir (and resolves symlinks), and socket paths are
  // limited to ~100 characters: with a long scratch path, point VSX_USER_DIR / VSX_TEST_USER_DIR at a short real folder
  const userDir = process.env[installed ? 'VSX_USER_DIR' : 'VSX_TEST_USER_DIR'] || (process.platform === 'darwin' && realpathSync(scratch).length > 45
    ? mkdtempSync('/Users/Shared/avsx-')
    : join(scratch, installed ? 'vscode-user' : 'vscode-test-user'))
  const extDir = join(scratch, installed ? 'vscode-ext' : 'vscode-test-ext')
  mkdirSync(join(userDir, 'User'), { recursive: true })
  mkdirSync(extDir, { recursive: true })
  const settings = join(userDir, 'User', 'settings.json')
  writeFileSync(
    settings,
    JSON.stringify({ 'window.restoreWindows': 'none', 'workbench.startupEditor': 'none', 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'security.workspace.trust.enabled': false, 'workbench.enableExperiments': false, 'extensions.autoUpdate': false }, null, 2)
  )
  const suites: Record<string, string> = {
    dev: [
      'basics', 'tools', 'notes', 'plans', 'saved-plans', 'run-file', // the extension: tools, notes, plans, run_file
      'chat', 'chat-cards', 'chat-tools', 'chat-sessions', // the chat against a fake LLM
      'lifecycle', 'lmstudio',
      'providers', 'edit-file', 'learning', 'mcp', 'inline', 'agent-link', 'binaries' // newer features
    ].join(','),
    multiroot: 'multiroot',
    real: 'claude,chatgpt',
    installed: 'installed'
  }
  const files = process.env.AGENTIDE_TEST_FILES || suites[mode] || mode
  const workspace = mode === 'multiroot' ? projects.workspaceFile : projects.single
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: installed ? join(extRoot, 'test', 'harness') : extRoot,
    extensionTestsPath: join(__dirname, 'suite', 'index.js'),
    launchArgs: [workspace, `--user-data-dir=${userDir}`, `--extensions-dir=${extDir}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-telemetry', ...(installed ? [] : ['--disable-extensions'])],
    // AGENTIDE_HOME keeps the window registry for other agents away from the real ~/.agentide
    extensionTestsEnv: { AGENTIDE_HOME: join(scratch, 'agentide-home'), AGENTIDE_TEST_FILES: files, AGENTIDE_TEST_WS: projects.single, AGENTIDE_TEST_WEB: join(projects.multi, 'web-app'), AGENTIDE_MODE: mode, AGENTIDE_EXT_ROOT: extRoot }
  })
}

main().catch((e) => {
  console.error('Test run failed:', e)
  process.exit(1)
})
