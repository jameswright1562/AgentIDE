import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { join } from 'path'
import { promises as fsp, existsSync } from 'fs'
import { loadSettings, saveSettings } from './settings'
import * as files from './fs'
import * as ai from './ai'
import { fimComplete, fimStatus } from './fim'
import * as term from './terminal'
import { runCommandFor } from './runner'
import { starterFiles } from './starter'
import * as ios from './ios'
import { swiftAppName, swiftUIProjectFiles } from './swiftui-starter'
import * as chats from './chats'
import * as lsp from './lsp'
import { bundledFile } from './bundled'
import { fixPath, loginCommand, subStatus, type SubKind } from './agents'
import { toolResult } from './mcp-bridge'
import type { ChatRequest, FimRequest, IosProject, Provider, Settings } from '../shared/types'

app.setName('AgentIDE')
// For automated testing: isolated settings and a DevTools protocol port.
if (process.env.AGENTIDE_USER_DATA) app.setPath('userData', process.env.AGENTIDE_USER_DATA)
if (process.env.AGENTIDE_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', process.env.AGENTIDE_DEBUG_PORT)
let win: BrowserWindow | null = null

function createWindow(): void {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 900,
    minHeight: 560,
    show: false,
    backgroundColor: '#0d1017',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  // A reloaded window starts its own language servers; without this the old ones would be left running
  win.webContents.on('did-start-loading', () => lsp.stopAll())
  win.webContents.on('render-process-gone', () => lsp.stopAll())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

const command = (cmd: string) => () => win?.webContents.send('menu:command', cmd)

function buildMenu(): void {
  // App shortcuts are handled in the renderer so they also work while the editor has focus.
  // Menu items here just mirror them (no accelerators) apart from the standard edit roles.
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'AgentIDE',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…   ⌘,', click: command('settings') },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        { label: 'New File   ⌘N', click: command('newFile') },
        { label: 'Open Folder…   ⌘O', click: command('openFolder') },
        { label: 'Open Workspace…', click: command('openWorkspace') },
        { label: 'Add Folder to Workspace…', click: command('addFolder') },
        { label: 'Save Workspace As…', click: command('saveWorkspace') },
        { label: 'New Learning Project…', click: command('newLearningProject') },
        { label: 'New SwiftUI App…', click: command('newSwiftUIApp') },
        { type: 'separator' },
        { label: 'Save   ⌘S', click: command('save') },
        { label: 'Close Tab   ⌘W', click: command('closeTab') }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        // Undo/Redo/Select All go through the renderer: the native commands don't reach the code
        // editor when picked with the mouse. Pressed as keys, the focused element handles them first.
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: command('undo') },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: command('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: command('selectAll') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Command Palette   ⇧⌘P', click: command('palette') },
        { label: 'Go to File   ⌘P', click: command('quickOpen') },
        { type: 'separator' },
        { label: 'Toggle Sidebar   ⌘B', click: command('toggleSidebar') },
        { label: 'Toggle Panel   ⌘J', click: command('togglePanel') },
        { label: 'Toggle AI Tutor   ⌘L', click: command('toggleChat') },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Run',
      submenu: [{ label: 'Run Current File / iOS App   F5', click: command('run') }]
    },
    { role: 'windowMenu', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function registerIpc(): void {
  const wc = () => win!.webContents
  ipcMain.handle('settings:get', () => loadSettings())
  ipcMain.handle('settings:set', (_e, s: Settings) => saveSettings(s))

  ipcMain.handle('dialog:openFolder', async (_e, title?: string) => {
    const r = await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('dialog:openWorkspace', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Workspace', extensions: ['code-workspace'] }] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('dialog:saveWorkspace', async (_e, defaultPath: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath, filters: [{ name: 'Workspace', extensions: ['code-workspace'] }] })
    return r.canceled ? null : r.filePath
  })
  ipcMain.handle('workspace:read', (_e, file: string) => files.readWorkspaceFile(file))

  ipcMain.handle('fs:readDir', (_e, p: string) => files.readDir(p))
  ipcMain.handle('fs:readFile', (_e, p: string) => files.readFile(p))
  ipcMain.handle('fs:writeFile', (_e, p: string, c: string) => files.writeFile(p, c))
  ipcMain.handle('fs:createFile', (_e, p: string, c?: string) => files.createFile(p, c))
  ipcMain.handle('fs:createDir', (_e, p: string) => files.createDir(p))
  ipcMain.handle('fs:rename', (_e, a: string, b: string) => files.rename(a, b))
  ipcMain.handle('fs:trash', (_e, p: string) => files.trash(p))
  ipcMain.handle('fs:exists', (_e, p: string) => files.exists(p))
  ipcMain.handle('fs:listAll', (_e, root: string) => files.listAllFiles(root))
  ipcMain.handle('fs:search', (_e, root: string, q: string, o) => files.search(root, q, o || {}))
  ipcMain.handle('fs:watch', (_e, roots: string[]) => files.watchFolders(roots, wc()))

  ipcMain.handle('ai:chat', (_e, id: string, req: ChatRequest) => {
    ai.streamChat(wc(), id, req)
  })
  ipcMain.handle('ai:abort', (_e, id: string) => ai.abort(id))
  ipcMain.handle('ai:complete', (_e, id: string, req: ChatRequest) => ai.complete(id, req))
  ipcMain.handle('ai:models', (_e, p: Provider) => ai.listModels(p))
  ipcMain.handle('ai:fim', (_e, id: string, req: FimRequest) => fimComplete(id, req))
  ipcMain.handle('ai:fimStatus', (_e, baseUrl: string) => fimStatus(baseUrl))
  ipcMain.handle('ai:subStatus', (_e, kind: SubKind) => subStatus(kind))
  ipcMain.handle('ai:subLogin', (_e, kind: SubKind) => loginCommand(kind))
  ipcMain.on('ai:toolResult', (_e, requestId: string, callId: string, text: string, ok: boolean) => toolResult(requestId, callId, text, ok))

  ipcMain.handle('term:create', (_e, id: string, cwd: string | undefined, cols: number, rows: number, cmd?: string) =>
    term.createTerminal(wc(), id, cwd, cols, rows, cmd)
  )
  ipcMain.on('term:write', (_e, id: string, d: string) => term.writeTerminal(id, d))
  ipcMain.on('term:resize', (_e, id: string, c: number, r: number) => term.resizeTerminal(id, c, r))
  ipcMain.handle('term:kill', (_e, id: string) => term.killTerminal(id))

  ipcMain.handle('run:command', (_e, file: string, root?: string) => runCommandFor(file, root))
  ipcMain.handle('ios:detect', (_e, root: string) => ios.detect(root))
  ipcMain.handle('ios:devices', () => ios.listDevices())
  ipcMain.handle('ios:runPlan', (_e, root: string, project: IosProject, scheme: string, device: { udid: string; name: string }) =>
    ios.runPlan(root, project, scheme, device)
  )
  ipcMain.handle('ios:screenshot', async (_e, udid: string) => {
    const file = await ios.screenshot(udid, app.getPath('pictures'))
    shell.openPath(file) // opens in Preview
    return file
  })
  ipcMain.handle('ios:createApp', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Choose where to create your SwiftUI app',
      buttonLabel: 'Create Here',
      properties: ['openDirectory', 'createDirectory']
    })
    if (r.canceled) return null
    return ios.createSwiftUIApp(r.filePaths[0], swiftAppName('MyFirstApp'), swiftUIProjectFiles)
  })
  ipcMain.handle('lsp:start', (_e, id: string, cmd: string, args: string[], cwd: string, electronNode?: boolean) => lsp.start(wc(), id, cmd, args, cwd, electronNode))
  ipcMain.handle('lsp:bundled', (_e, spec: string) => bundledFile(spec))
  ipcMain.on('lsp:send', (_e, id: string, msg: unknown) => lsp.send(id, msg))
  ipcMain.handle('lsp:stop', (_e, id: string) => lsp.stop(id))
  ipcMain.handle('chats:load', (_e, key: string) => chats.load(key))
  ipcMain.handle('chats:save', (_e, key: string, data: unknown) => chats.save(key, data))
  ipcMain.handle('shell:reveal', (_e, p: string) => shell.showItemInFolder(p))

  ipcMain.handle('project:createLearning', async (_e, language: string) => {
    const r = await dialog.showOpenDialog(win!, {
      title: `Choose where to create your ${language} learning project`,
      buttonLabel: 'Create Here',
      properties: ['openDirectory', 'createDirectory']
    })
    if (r.canceled) return null
    const slug = 'learn-' + language.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    let dir = join(r.filePaths[0], slug)
    for (let n = 2; existsSync(dir); n++) dir = join(r.filePaths[0], `${slug}-${n}`)
    await fsp.mkdir(dir, { recursive: true })
    for (const [name, content] of Object.entries(starterFiles(language))) {
      await fsp.mkdir(join(dir, name, '..'), { recursive: true })
      await fsp.writeFile(join(dir, name), content)
    }
    return dir
  })
}

app.whenReady().then(() => {
  fixPath()
  buildMenu()
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  term.killAll()
  lsp.stopAll()
  app.quit()
})
