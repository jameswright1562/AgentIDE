import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ChatRequest, ChatStreamEvent, FimRequest, FimResult, FimStatus, SubStatus, FileEntry, IosDevice, IosInfo, IosProject, Provider, RunPlan, RunResult, SearchHit, Settings } from '../shared/types'

const invoke = ipcRenderer.invoke.bind(ipcRenderer)

function on<T extends unknown[]>(channel: string, fn: (...args: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => fn(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  getSettings: (): Promise<Settings> => invoke('settings:get'),
  setSettings: (s: Settings): Promise<void> => invoke('settings:set', s),
  openFolderDialog: (title?: string): Promise<string | null> => invoke('dialog:openFolder', title),
  openWorkspaceDialog: (): Promise<string | null> => invoke('dialog:openWorkspace'),
  saveWorkspaceDialog: (defaultPath: string): Promise<string | null> => invoke('dialog:saveWorkspace', defaultPath),
  readWorkspace: (file: string): Promise<{ path: string; name: string }[]> => invoke('workspace:read', file),
  createLearningProject: (language: string): Promise<string | null> => invoke('project:createLearning', language),

  readDir: (p: string): Promise<FileEntry[]> => invoke('fs:readDir', p),
  readFile: (p: string): Promise<string> => invoke('fs:readFile', p),
  writeFile: (p: string, c: string): Promise<void> => invoke('fs:writeFile', p, c),
  createFile: (p: string, c?: string): Promise<void> => invoke('fs:createFile', p, c),
  createDir: (p: string): Promise<void> => invoke('fs:createDir', p),
  rename: (a: string, b: string): Promise<void> => invoke('fs:rename', a, b),
  trash: (p: string): Promise<void> => invoke('fs:trash', p),
  exists: (p: string): Promise<boolean> => invoke('fs:exists', p),
  listAllFiles: (root: string): Promise<string[]> => invoke('fs:listAll', root),
  search: (root: string, q: string, o?: { regex?: boolean; caseSensitive?: boolean }): Promise<SearchHit[]> =>
    invoke('fs:search', root, q, o),
  watch: (roots: string[]): Promise<void> => invoke('fs:watch', roots),
  onFsChanged: (fn: (paths: string[]) => void) => on('fs:changed', fn),

  chat: (id: string, req: ChatRequest): Promise<void> => invoke('ai:chat', id, req),
  onChatEvent: (fn: (id: string, e: ChatStreamEvent) => void) => on('ai:chat:event', fn),
  abort: (id: string): Promise<void> => invoke('ai:abort', id),
  complete: (id: string, req: ChatRequest): Promise<string> => invoke('ai:complete', id, req),
  fimComplete: (id: string, req: FimRequest): Promise<FimResult> => invoke('ai:fim', id, req),
  fimStatus: (baseUrl: string): Promise<FimStatus> => invoke('ai:fimStatus', baseUrl),
  listModels: (p: Provider): Promise<string[]> => invoke('ai:models', p),
  subStatus: (kind: 'claude-subscription' | 'chatgpt-subscription'): Promise<SubStatus> => invoke('ai:subStatus', kind),
  subLoginCommand: (kind: 'claude-subscription' | 'chatgpt-subscription'): Promise<string> => invoke('ai:subLogin', kind),
  toolResult: (requestId: string, callId: string, text: string, ok: boolean) => ipcRenderer.send('ai:toolResult', requestId, callId, text, ok),

  termCreate: (id: string, cwd: string | undefined, cols: number, rows: number, cmd?: string): Promise<void> =>
    invoke('term:create', id, cwd, cols, rows, cmd),
  termWrite: (id: string, d: string) => ipcRenderer.send('term:write', id, d),
  termResize: (id: string, c: number, r: number) => ipcRenderer.send('term:resize', id, c, r),
  termKill: (id: string): Promise<void> => invoke('term:kill', id),
  onTermData: (fn: (id: string, d: string) => void) => on('term:data', fn),
  onTermExit: (fn: (id: string, code: number) => void) => on('term:exit', fn),

  runCommand: (file: string, root?: string): Promise<{ command: string; cwd: string }> => invoke('run:command', file, root),
  iosDetect: (root: string): Promise<IosInfo> => invoke('ios:detect', root),
  iosDevices: (): Promise<IosDevice[]> => invoke('ios:devices'),
  iosRunPlan: (root: string, project: IosProject, scheme: string, device: { udid: string; name: string }): Promise<RunPlan> =>
    invoke('ios:runPlan', root, project, scheme, device),
  iosScreenshot: (udid: string): Promise<string> => invoke('ios:screenshot', udid),
  createSwiftUIApp: (): Promise<string | null> => invoke('ios:createApp'),
  reveal: (p: string): Promise<void> => invoke('shell:reveal', p),
  lspStart: (id: string, cmd: string, args: string[], cwd: string, electronNode?: boolean): Promise<void> => invoke('lsp:start', id, cmd, args, cwd, electronNode),
  lspBundled: (spec: string): Promise<string | null> => invoke('lsp:bundled', spec),
  lspSend: (id: string, msg: unknown) => ipcRenderer.send('lsp:send', id, msg),
  lspStop: (id: string): Promise<void> => invoke('lsp:stop', id),
  onLspMessage: (fn: (id: string, msg: any) => void) => on('lsp:message', fn),
  onLspExit: (fn: (id: string, reason: string) => void) => on('lsp:exit', fn),
  loadChats: (key: string): Promise<unknown> => invoke('chats:load', key),
  saveChats: (key: string, data: unknown): Promise<void> => invoke('chats:save', key, data),
  onMenu: (fn: (cmd: string) => void) => on('menu:command', fn),
  platform: process.platform
}

export type Api = typeof api
export type { RunResult }
contextBridge.exposeInMainWorld('api', api)
