// The language servers we can run: which languages each one handles and how to start it,
// plus the options sent to the TypeScript one.
import type { ServerDef } from './client'

// Inferred types and argument names shown as faint labels (the "Show inferred types" setting hides them).
const TS_PREFERENCES = {
  includeInlayParameterNameHints: 'literals',
  includeInlayFunctionParameterTypeHints: true,
  includeInlayVariableTypeHints: true,
  includeInlayPropertyDeclarationTypeHints: true,
  includeInlayFunctionLikeReturnTypeHints: true,
  includeInlayEnumMemberValueHints: true
}

// The server uses the TypeScript in the folder's own node_modules when there is one (VS Code calls this the
// "workspace version"), so errors match what the project builds with; otherwise our own copy. "typescript-js" is
// TypeScript 6 under another name: TypeScript 7 is native code and has no tsserver for the server to talk to.
async function typeScriptOptions() {
  return {
    hostInfo: 'AgentIDE',
    tsserver: { fallbackPath: (await window.api.lspBundled('typescript-js/lib/tsserver.js')) ?? undefined },
    disableAutomaticTypingAcquisition: true, // otherwise it downloads @types packages in the background
    preferences: TS_PREFERENCES
  }
}

export const SERVERS: ServerDef[] = [
  { id: 'swift', name: 'Swift', languages: ['swift'], command: 'xcrun', args: ['sourcekit-lsp'] },
  {
    id: 'typescript',
    name: 'TypeScript',
    languages: ['typescript', 'javascript'],
    command: 'typescript-language-server/lib/cli.mjs',
    args: ['--stdio'],
    electronNode: true,
    initializationOptions: typeScriptOptions,
    completionTriggers: ['.', '"', "'", '/', '@', '<'],
    signatureTriggers: ['(', ',', '<']
  }
]
