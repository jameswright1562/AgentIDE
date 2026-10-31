// The shapes the MCP client hands out: a server's tools and status, and what the host supplies (secrets, browser).
import type { McpState } from '../../shared/types'

export interface McpToolInfo {
  server: string
  name: string // the server's own name for it
  tool: string // what the tutor calls it: <server>__<name>
  title: string
  description: string
  readOnly: boolean
  inputSchema: Record<string, unknown>
}

export interface McpStatus {
  state: McpState
  error?: string
  tools: McpToolInfo[]
  serverName?: string // what the server calls itself
}

// PromiseLike, so VS Code's SecretStorage (which returns Thenables) fits as it is.
export interface McpSecrets {
  get(key: string): PromiseLike<string | undefined>
  store(key: string, value: string): PromiseLike<void>
  delete(key: string): PromiseLike<void>
}

export interface McpEnv {
  secrets: McpSecrets
  openBrowser(url: string): void
  version: string
}
