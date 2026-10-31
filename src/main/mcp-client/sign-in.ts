// A server's sign-in secrets: the keys they are stored under, and the OAuth provider that reads and writes them.
import { randomBytes } from 'crypto'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { REDIRECT } from './callback-server'
import type { McpEnv } from './types'

const secretKey = (id: string, what: string) => `agentide.mcp.${id}.${what}`
// The header value a server with 'basic' or 'bearer' auth sends (stored as one secret).
export const authHeaderKey = (id: string) => secretKey(id, 'authorization')

// Remembers a server's sign-in in the secret store (OAuth client registration, tokens, the PKCE verifier).
export class SignIn implements OAuthClientProvider {
  interactive = false // only a Sign in click opens the browser, never a background reconnect
  private verifier = ''
  readonly stateValue = randomBytes(16).toString('hex')

  constructor(
    private id: string,
    private env: McpEnv
  ) {}

  get redirectUrl(): string {
    return REDIRECT
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'AgentIDE',
      redirect_uris: [REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    }
  }
  state(): string {
    return this.stateValue
  }
  private async read<T>(what: string): Promise<T | undefined> {
    const raw = await this.env.secrets.get(secretKey(this.id, what))
    try {
      return raw ? (JSON.parse(raw) as T) : undefined
    } catch {
      return undefined
    }
  }
  clientInformation = () => this.read<OAuthClientInformationMixed>('client')
  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    await this.env.secrets.store(secretKey(this.id, 'client'), JSON.stringify(info))
  }
  tokens = () => this.read<OAuthTokens>('tokens')
  async saveTokens(t: OAuthTokens): Promise<void> {
    await this.env.secrets.store(secretKey(this.id, 'tokens'), JSON.stringify(t))
  }
  redirectToAuthorization(url: URL): void {
    if (this.interactive) this.env.openBrowser(url.toString())
  }
  saveCodeVerifier(v: string): void {
    this.verifier = v
  }
  codeVerifier(): string {
    return this.verifier
  }
  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
    if (scope === 'all' || scope === 'client') await this.env.secrets.delete(secretKey(this.id, 'client'))
    if (scope === 'all' || scope === 'tokens') await this.env.secrets.delete(secretKey(this.id, 'tokens'))
    if (scope === 'all' || scope === 'verifier') this.verifier = ''
  }
}
