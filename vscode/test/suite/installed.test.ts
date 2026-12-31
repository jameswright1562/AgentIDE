// Checks the .vsix as installed into the isolated profile (not the source tree): it loads, finds the
// agent SDKs' binaries inside the package, and the bundled code works.
import * as assert from 'assert'
import { execFile } from 'child_process'
import { readFileSync, realpathSync, statSync } from 'fs'
import * as vscode from 'vscode'
import { startFakeLlm } from '../fake-llm'
import { api, reset, useProvider } from './util'

const run = (cmd: string, args: string[]) => new Promise<string>((resolve, reject) => execFile(cmd, args, { timeout: 20_000 }, (e, out, err) => (e ? reject(e) : resolve(out + err))))

describe('the installed .vsix', () => {
  it('is the packaged copy, and activates', async () => {
    const ext = vscode.extensions.getExtension('JamesWright.agentide-tutor')!
    assert.ok(ext, 'extension installed')
    assert.ok(ext.extensionPath.includes('vscode-ext'), ext.extensionPath)
    await api()
    assert.ok(ext.isActive)
    console.log('      installed at', ext.extensionPath, 'version', ext.packageJSON.version)
  })

  it('finds the Claude and Codex binaries inside the package, executable and runnable', async () => {
    const a = await api()
    const root = vscode.extensions.getExtension('JamesWright.agentide-tutor')!.extensionPath
    for (const [name, bin] of Object.entries(a.binaries)) {
      assert.ok(bin, `${name} binary found`)
      // compare real paths: macOS's temp folder is both /var/… and /private/var/…
      assert.ok(realpathSync(bin!).startsWith(realpathSync(root)), `${name} binary is inside the extension: ${bin}`)
      assert.ok(statSync(bin!).mode & 0o111, `${name} is executable`)
    }
    assert.match(await run(a.binaries.claude!, ['--version']), /\d+\.\d+\.\d+/)
    assert.match(await run(a.binaries.codex!, ['--version']), /\d+\.\d+\.\d+/)
  })

  it('ships the Midnight theme and redesigned webview assets', async () => {
    const ext = vscode.extensions.getExtension('JamesWright.agentide-tutor')!
    const contribution = ext.packageJSON.contributes.themes.find((t: { id: string }) => t.id === 'AgentIDE Midnight')
    assert.ok(contribution, 'theme registered in the installed manifest')
    const read = (path: string) => readFileSync(vscode.Uri.joinPath(ext.extensionUri, path).fsPath, 'utf8')
    assert.strictEqual(JSON.parse(read(contribution.path)).colors['editor.background'], '#0f131b')
    assert.match(read('dist/webview.css'), /prefers-reduced-motion/)
    assert.match(read('dist/webview.js'), /brand-logo/)
    assert.match(read('dist/webview.js'), /applyTheme/)
  })

  it('reports the Claude sign-in through the bundled binary', async () => {
    const a = await api()
    const status = JSON.parse((await run(a.binaries.claude!, ['auth', 'status'])).replace(/^[^{]*/, ''))
    console.log('      claude signed in:', status.loggedIn, status.authMethod ?? '')
    assert.strictEqual(typeof status.loggedIn, 'boolean')
  })

  it('runs tools, notes and a chat turn from the bundle', async () => {
    const a = await api()
    await reset(a)
    const fake = await startFakeLlm([{ tools: [{ name: 'annotate_code', args: { path: 'Sources/main.swift', start_line: 3, kind: 'change', title: 'Packaged note', message: 'It works.' } }] }, { content: 'Pinned.' }])
    const restore = await useProvider(a, { id: 'fake', name: 'Fake', baseUrl: fake.url }, 'm')
    try {
      await a.chat.ask('pin a note')
      assert.strictEqual(a.notes.describe()[0]?.label, 'Packaged note')
    } finally {
      await restore()
      await fake.close()
      await reset(a)
    }
  })
})
