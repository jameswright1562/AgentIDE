// Your own MCP servers, read from opencode, Codex and Claude Code so the tutor can use them too
// (in the IDE and in the VS Code extension: both run agents.ts). Nothing is copied or rewritten on
// disk: the three config files stay the source of truth and are re-read on every run.
import { readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import JSON5 from 'json5'

export type OwnMcp =
  | { type: 'stdio'; command: string; args: string[]; env?: Record<string, string> }
  | { type: 'http'; url: string; headers?: Record<string, string> }

const read = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}
const sub = (s: string): string => s.replace(/\{env:([^}]+)\}|\$\{([^}]+)\}/g, (_, a, b) => process.env[a || b] ?? '')
const subAll = (o?: Record<string, string>): Record<string, string> | undefined => (o && Object.keys(o).length ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, sub(String(v))])) : undefined)

// ~/.config/opencode/opencode.json: "mcp" (or "servers") -> { name: { type: local|remote, ... } }
function fromOpencode(): Record<string, OwnMcp> {
  const out: Record<string, OwnMcp> = {}
  const raw = read(join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode', 'opencode.json'))
  if (!raw) return out
  try {
    const cfg = JSON5.parse(raw)
    for (const [name, s] of Object.entries<any>(cfg.mcp?.servers || cfg.mcp || {})) {
      if (!s || typeof s !== 'object' || s.disabled || s.enabled === false) continue
      if (s.type === 'local' && Array.isArray(s.command) && s.command.length)
        out[name] = { type: 'stdio', command: s.command[0], args: s.command.slice(1), env: subAll(s.environment) }
      else if (s.type === 'remote' && s.url) out[name] = { type: 'http', url: s.url, headers: subAll(s.headers) }
    }
  } catch {}
  return out
}

// ~/.claude.json: user-scope "mcpServers"
function fromClaude(): Record<string, OwnMcp> {
  const out: Record<string, OwnMcp> = {}
  const raw = read(join(homedir(), '.claude.json'))
  if (!raw) return out
  try {
    for (const [name, s] of Object.entries<any>(JSON.parse(raw).mcpServers || {})) {
      if (s?.command) out[name] = { type: 'stdio', command: s.command, args: s.args || [], env: subAll(s.env) }
      else if (s?.url) out[name] = { type: 'http', url: s.url, headers: subAll(s.headers) }
    }
  } catch {}
  return out
}

// ~/.codex/config.toml: [mcp_servers.<name>] with url / command / args / env_vars and an [..env] table.
// Only the plain shapes Codex writes; anything fancier is skipped (Codex still loads it itself).
function fromCodex(): Record<string, OwnMcp> {
  const out: Record<string, OwnMcp> = {}
  const raw = read(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'))
  if (!raw) return out
  const val = (v: string): any => {
    v = v.trim()
    try {
      return JSON.parse(v.replace(/'([^']*)'/g, (_, s) => JSON.stringify(s)))
    } catch {
      return undefined
    }
  }
  const servers: Record<string, { f: Record<string, any>; env: Record<string, string> }> = {}
  let cur: { f: Record<string, any>; env: Record<string, string> } | null = null
  let into: 'f' | 'env' = 'f'
  for (const line of raw.split('\n')) {
    const t = line.trim()
    const h = t.match(/^\[mcp_servers\.("[^"]+"|[\w-]+)(?:\.(env))?\]$/)
    if (h) {
      const name = h[1].replace(/^"(.*)"$/, '$1')
      cur = servers[name] ||= { f: {}, env: {} }
      into = h[2] ? 'env' : 'f'
      continue
    }
    if (t.startsWith('[')) {
      cur = null
      continue
    }
    const kv = t.match(/^([\w-]+)\s*=\s*(.+)$/)
    if (!cur || !kv) continue
    const v = val(kv[2])
    if (v === undefined) continue
    if (into === 'env') cur.env[kv[1]] = String(v)
    else cur.f[kv[1]] = v
  }
  for (const [name, { f, env }] of Object.entries(servers)) {
    if (f.enabled === false) continue
    const pass = Object.fromEntries((f.env_vars || []).filter((k: string) => process.env[k] !== undefined).map((k: string) => [k, process.env[k]!]))
    if (f.command) out[name] = { type: 'stdio', command: f.command, args: f.args || [], env: { ...pass, ...env } }
    else if (f.url) out[name] = { type: 'http', url: f.url }
  }
  return out
}

const idOf = (s: OwnMcp) => (s.type === 'http' ? s.url.replace(/\/$/, '') : `${s.command} ${s.args.join(' ')}`)

// All of them, one entry per name. Claude Code's own config wins, then Codex, then opencode.
// The same endpoint under two names (e.g. webstorm in Claude and Codex) is only kept once.
export function ownMcpServers(): Record<string, OwnMcp> {
  const merged: Record<string, OwnMcp> = {}
  const seen = new Set<string>()
  for (const [name, s] of Object.entries({ ...fromOpencode(), ...fromCodex(), ...fromClaude() })) {
    if (name === 'agentide' || seen.has(idOf(s))) continue
    seen.add(idOf(s))
    merged[name] = s
  }
  return merged
}

// Codex -c overrides (its own servers already load from config.toml, so skip the ones it has).
const tomlStr = (s: string) => JSON.stringify(s)
const tomlTable = (o: Record<string, string>) => `{${Object.entries(o).map(([k, v]) => `${tomlStr(k)}=${tomlStr(v)}`).join(',')}}`
export function codexMcpOverrides(): string[] {
  const have = new Set(Object.values(fromCodex()).map(idOf))
  const out: string[] = []
  for (const [name, s] of Object.entries(ownMcpServers())) {
    if (have.has(idOf(s)) || !/^[\w-]+$/.test(name)) continue
    const base = `mcp_servers.${name}`
    if (s.type === 'stdio')
      out.push(`${base}={command=${tomlStr(s.command)},args=[${s.args.map(tomlStr).join(',')}]${s.env ? `,env=${tomlTable(s.env)}` : ''},tool_timeout_sec=3600,default_tools_approval_mode="approve"}`)
    else {
      const { Authorization, ...rest } = s.headers || {}
      out.push(`${base}={url=${tomlStr(s.url)}${Authorization ? `,http_headers=${tomlTable({ Authorization, ...rest })}` : Object.keys(rest).length ? `,http_headers=${tomlTable(rest)}` : ''},tool_timeout_sec=3600,default_tools_approval_mode="approve"}`)
    }
  }
  return out
}
