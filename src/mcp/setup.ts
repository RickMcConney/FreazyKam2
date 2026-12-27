// The lines that make an AI app start the MCP server, for the connect dialog. The desktop app
// carries the server and names its own program (desktop/mcp.js); elsewhere Node's npx gets it.
import { DEFAULT_PORT } from './protocol'

export interface ServerCommand { command: string; args: string[]; env?: Record<string, string> }

// @latest, or npx goes on running whatever version it cached first.
export const NPX: ServerCommand = { command: 'npx', args: ['-y', 'freazykam-mcp@latest'] }

const envFor = (s: ServerCommand, port: number): Record<string, string> =>
  ({ ...s.env, ...(port === DEFAULT_PORT ? {} : { FREAZYKAM_MCP_PORT: String(port) }) })

/** The entry for a config file in JSON, as Claude Desktop and most others have. */
export function configJson(s: ServerCommand, port: number): string {
  const env = envFor(s, port)
  return JSON.stringify({ mcpServers: { freazykam: { command: s.command, args: s.args, ...(Object.keys(env).length ? { env } : {}) } } }, null, 2)
}

/** One word of a command line, in quotes where it needs them. */
function word(w: string, windows: boolean): string {
  if (/^[\w@%+=:,./-]+$/.test(w)) return w
  return windows ? `"${w}"` : `'${w.replace(/'/g, `'\\''`)}'`
}

export function claudeCodeCommand(s: ServerCommand, port: number, windows: boolean): string {
  const env = Object.entries(envFor(s, port)).map(([k, v]) => `-e ${k}=${v} `).join('')
  return `claude mcp add freazykam ${env}-- ${[s.command, ...s.args].map((w) => word(w, windows)).join(' ')}`
}

/** The bare command, for any other client. */
export function plainCommand(s: ServerCommand, port: number, windows: boolean): string {
  return [...Object.entries(envFor(s, port)).map(([k, v]) => `${k}=${v}`), ...[s.command, ...s.args].map((w) => word(w, windows))].join(' ')
}
