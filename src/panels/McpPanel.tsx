// The MCP connect dialog, opened from the top bar's MCP button: turn the MCP bridge on for
// this browser, see whether the server is answering, and the few lines of setup
// that make an AI app (any MCP client) start the server. The bridge itself is mcp/bridgeClient.ts.

import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy, X } from 'lucide-react'
import {
  useMcpBridgeStore, setMcpBridgeEnabled, reconnectMcpBridge, setMcpBridgePort, type BridgeState,
} from '../mcp/bridgeClient'
import { DEFAULT_PORT } from '../mcp/protocol'
import { NPX, claudeCodeCommand, configJson, plainCommand, type ServerCommand } from '../mcp/setup'
import { desktop } from '../desktop/bridge'
import { Modal, cx } from '../ui'

export const DOT: Record<BridgeState, string> = {
  off: 'bg-gray-400',
  waiting: 'bg-amber-500',
  connecting: 'bg-amber-500',
  connected: 'bg-green-500',
  replaced: 'bg-gray-400',
  error: 'bg-danger',
}

function stateText(state: BridgeState, detail: string | null): string {
  switch (state) {
    case 'off': return 'Off — no AI assistant can see this tab.'
    case 'waiting': return 'Waiting for the FreazyKam MCP server. Is your AI app running, with the server set up below?'
    case 'connecting': return 'Server found, connecting…'
    case 'connected': return `Connected${detail ? ` (${detail})` : ''}. Your AI assistant can work with this project.`
    case 'replaced': return 'Another FreazyKam tab connected, so this one let go.'
    case 'error': return detail ?? 'The connection failed.'
  }
}

const numCls = 'flex-shrink-0 w-6 h-6 rounded-full bg-inverse text-on-inverse text-xs font-semibold flex items-center justify-center [counter-increment:step] before:content-[counter(step)]'
const codeCls = 'px-1 rounded bg-raised font-mono text-[0.85em]'
const noteCls = 'text-xs text-tertiary'

function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="relative">
      <pre className="p-2 pr-9 rounded bg-raised font-mono text-xs whitespace-pre-wrap break-all">{text}</pre>
      <button
        title="Copy"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }}
        className="absolute top-1.5 right-1.5 p-1 rounded text-tertiary hover:text-primary hover:bg-hover"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  )
}

/** Numbered as it comes, as the first step is not always there. */
function SetupStep({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={numCls} aria-hidden />
      <div className="flex-1 min-w-0 space-y-1.5">{children}</div>
    </li>
  )
}

/** The server to set up: the desktop app's own, or Node's. Null for the moment it takes to ask. */
function useServer(): { server: ServerCommand; own: boolean; move: boolean } | null {
  const [found, setFound] = useState<Awaited<ReturnType<NonNullable<NonNullable<typeof desktop>['mcpServer']>>> | null>(null)
  useEffect(() => { void desktop?.mcpServer?.().then(setFound, () => setFound({ problem: 'appimage' })) }, [])
  if (!desktop?.mcpServer) return { server: NPX, own: false, move: false }
  if (!found) return null
  return 'problem' in found ? { server: NPX, own: false, move: found.problem === 'move' } : { server: found, own: true, move: false }
}

export function McpDialog({ onClose }: { onClose: () => void }) {
  const { enabled, state, detail, port, lastCall } = useMcpBridgeStore()
  const [portText, setPortText] = useState(String(port))
  const code = (t: string) => <code className={codeCls}>{t}</code>

  const setup = useServer()
  const windows = desktop?.platform === 'win32'

  return (
    <Modal label="Connect an AI assistant" onClose={onClose} className="w-[560px] max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b border-subtle">
          <h2 className="text-base font-semibold text-primary">Connect an AI assistant (MCP)</h2>
          <button onClick={onClose} className="text-secondary hover:text-primary transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="px-5 py-4 overflow-y-auto space-y-4 text-body text-secondary">
          <p>
            An AI assistant that supports MCP — Claude, ChatGPT, Cursor and others — can work with
            the project open in this tab, through a small program on this computer: the FreazyKam
            MCP server. Nothing leaves your computer except what your AI app itself sends to its
            provider. It cannot run your machine.
          </p>

          <label className="flex items-center gap-2 font-medium cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={(e) => setMcpBridgeEnabled(e.target.checked)} />
            Allow AI assistants to connect to this tab
          </label>

          <div className="flex items-start gap-2 p-2 rounded bg-raised">
            <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${DOT[state]}`} />
            <div className="flex-1 space-y-1">
              <p>{stateText(state, detail)}</p>
              {lastCall && state === 'connected' && (
                <p className={noteCls}>
                  Last request: {code(lastCall.method)} at {new Date(lastCall.at).toLocaleTimeString()}
                  {lastCall.ok ? '' : ' — failed'}
                </p>
              )}
            </div>
            {(state === 'replaced' || state === 'waiting' || state === 'error') && (
              <button onClick={reconnectMcpBridge} className="px-2 py-0.5 rounded bg-inverse hover:bg-inverse text-on-inverse text-xs">
                {state === 'replaced' ? 'Take over' : 'Retry now'}
              </button>
            )}
          </div>

          <h3 className="font-semibold text-primary">One-time setup</h3>
          {setup?.move ? (
            <p>
              Move FreazyKam to your <b>Applications</b> folder and open it from there. Your AI app
              starts the server from inside FreazyKam, so FreazyKam has to stay in one place.
            </p>
          ) : setup && (
            <ol className="space-y-4 [counter-reset:step]">
              {!setup.own && (
                <SetupStep>
                  <p>Install <a className="text-tint-select-fg hover:underline" href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a> 18 or later, if you don't have it.</p>
                </SetupStep>
              )}
              <SetupStep>
                {setup.own && <p>The server comes with this app: there is nothing to install.</p>}
                <p>
                  Add the server to your AI app. <b>Any MCP client:</b> the command is{' '}
                  <code className={cx(codeCls, 'break-all')}>{plainCommand(setup.server, port, windows)}</code>.
                </p>
                <p>
                  <b>Claude Desktop:</b> Settings → Developer → Edit Config, and add this to{' '}
                  {code('claude_desktop_config.json')} (merge it in if the file already has {code('mcpServers')}):
                </p>
                <CopyBlock text={configJson(setup.server, port)} />
                <p><b>Claude Code:</b> run</p>
                <CopyBlock text={claudeCodeCommand(setup.server, port, windows)} />
              </SetupStep>
              <SetupStep><p>Restart your AI app. The light above turns green within a few seconds.</p></SetupStep>
            </ol>
          )}

          <details className={noteCls}>
            <summary className="cursor-pointer">Port</summary>
            <div className="mt-2 flex items-center gap-2">
              <span>The server listens on 127.0.0.1 port</span>
              <input
                className="w-20 px-1 py-0.5 rounded border border-default bg-panel text-primary"
                value={portText}
                inputMode="numeric"
                onChange={(e) => setPortText(e.target.value)}
                onBlur={() => {
                  const n = Number(portText)
                  if (Number.isInteger(n) && n >= 1024 && n <= 65535) setMcpBridgePort(n)
                  else setPortText(String(port))
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              />
              <span>(default {DEFAULT_PORT}). Change it only if something else uses that port; the setup above follows.</span>
            </div>
          </details>
        </div>
    </Modal>
  )
}
