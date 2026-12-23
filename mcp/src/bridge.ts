// The WebSocket end of the bridge: holds at most one FreazyKam tab and forwards
// tool calls to it.
//
// One tab, newest wins. Two tabs both answering would leave the assistant editing a
// project the user is not looking at; the replaced tab is told why (CLOSE_REPLACED)
// and stops retrying until the user reconnects it.
//
// ONE PORT, ANY NUMBER OF SERVERS. Claude Desktop starts every local server twice, and two
// AI apps start one each; only one process can hold the port the tab connects to. The others
// JOIN it: a WebSocket to the same port at /peer, over which their calls go to the holder's
// tab and the tab's comings, goings and tools come back. When the holder exits they race for
// the port, one takes it, the rest join that one, and the tab — which keeps knocking — finds
// it by itself. If the port belongs to something else, it is retried rather than given up on.

import { WebSocketServer, WebSocket } from 'ws'
import { hostAllowed, originAllowed } from './origin.js'
import {
  CLOSE_PROTOCOL, CLOSE_REPLACED, PEER_PATH, PEER_PROTOCOL, PROTOCOL_VERSION,
  type CallMsg, type ErrorMsg, type JoinMsg, type PeerCallMsg, type ResultMsg,
  type TabMsg, type TabStateMsg, type ToolDef, type WelcomeMsg,
} from './protocol.js'

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

export interface TabInfo { build: string; origin: string }

const RETRY_MIN_MS = 500, RETRY_MAX_MS = 10_000
const JOIN_TIMEOUT_MS = 2000
/** How long a call waits for the tab to find a server that has just taken the port over. */
const TAKEOVER_WAIT_MS = 5000
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export class Bridge {
  private wss: WebSocketServer | null = null
  private tab: WebSocket | null = null
  private info: TabInfo | null = null
  private tabTools: ToolDef[] | null = null
  /** Copies relaying through this one, while it holds the port. */
  private peers = new Set<WebSocket>()
  /** The copy that holds the port, while another does. */
  private holder: WebSocket | null = null
  private opening: Promise<void> | null = null
  private retryTimer: NodeJS.Timeout | null = null
  private retryDelay = RETRY_MIN_MS
  private tookOverAt = 0
  private closed = false
  private nextId = 1
  private pending = new Map<number, Pending>()
  /** Why the server is not listening, when it is not — reported by every tool call. */
  listenError: string | null = null

  constructor(
    readonly port: number,
    private readonly serverVersion: string,
    private readonly extraOrigins: readonly string[] = [],
    private readonly log: (msg: string) => void = () => {},
    /** Called with the tools a newly connected tab declares. `own`: it is this server's tab,
     *  not another copy's — one process writes the cache. */
    private readonly onTools: (tools: ToolDef[], own: boolean) => void = () => {},
  ) {}

  /** Hold the port or join the copy that does. Resolves after the first try, either way. */
  start(): Promise<void> { return this.open() }

  private open(): Promise<void> {
    if (this.closed || this.wss || this.holder) return Promise.resolve()
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    return this.opening ??= this.tryOpen().finally(() => { this.opening = null })
  }

  private async tryOpen(): Promise<void> {
    const err = await this.listen()
    if (!err || (err.code === 'EADDRINUSE' && await this.join())) {
      this.listenError = null
      this.retryDelay = RETRY_MIN_MS
      return
    }
    const why = err.code === 'EADDRINUSE'
      ? `Port ${this.port} is in use by something that is not a current FreazyKam MCP server — an older freazykam-mcp (before 0.3.0) or another program. Quit it, or give this one another port with FREAZYKAM_MCP_PORT (and set the same port in FreazyKam).`
      : `Could not listen on port ${this.port}: ${err.message}`
    // Not fatal: the MCP side still answers, every tool call says why it cannot reach the
    // tab, and the port is tried again — whatever has it may go.
    if (why !== this.listenError) this.log(why)
    this.listenError = why
    this.retry()
  }

  private retry() {
    if (this.closed || this.retryTimer) return
    this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.open() }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS)
  }

  /** Take the port. Resolves with the error when it cannot be had. */
  private listen(): Promise<NodeJS.ErrnoException | null> {
    return new Promise((resolve) => {
      const wss = new WebSocketServer({
        host: '127.0.0.1',
        port: this.port,
        verifyClient: ({ req }, cb) => {
          const origin = req.headers.origin
          if (!hostAllowed(req.headers.host, this.port)) return cb(false, 403, 'Bad host')
          if (isPeer(req.url, origin)) return cb(true)
          if (!originAllowed(origin, this.extraOrigins)) {
            this.log(`refused a connection from origin ${origin ?? '(none)'}`)
            return cb(false, 403, 'Origin not allowed')
          }
          cb(true)
        },
      })
      wss.on('listening', () => {
        if (this.closed) { wss.close(); return resolve(null) }
        this.wss = wss
        this.log(`listening on ws://127.0.0.1:${this.port}`)
        resolve(null)
      })
      wss.on('error', (err: NodeJS.ErrnoException) => resolve(err))
      wss.on('connection', (ws, req) => {
        ws.on('error', (err) => this.log(`connection error: ${err.message}`)) // 'close' follows
        if (isPeer(req.url, req.headers.origin)) this.acceptPeer(ws)
        else this.accept(ws, req.headers.origin ?? '')
      })
    })
  }

  // ─── Relaying through the copy that holds the port ──────────────────────────

  /** Join whoever has the port. False when that is not a server that takes copies. */
  private join(): Promise<boolean> {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${this.port}${PEER_PATH}`)
      const timer = setTimeout(() => ws.terminate(), JOIN_TIMEOUT_MS)
      let joined = false
      ws.on('open', () => ws.send(JSON.stringify({ type: 'join', protocol: PEER_PROTOCOL } satisfies JoinMsg)))
      ws.on('message', (raw) => {
        let msg: TabStateMsg | ResultMsg | ErrorMsg
        try { msg = JSON.parse(String(raw)) } catch { return }
        if (msg.type !== 'tab') { if (joined) this.settle(msg); return }
        if (!joined) {
          joined = true
          clearTimeout(timer)
          if (this.closed) { ws.close(); return resolve(false) }
          this.holder = ws
          this.log(`port ${this.port} is held by another freazykam-mcp: relaying through it`)
          resolve(true)
        }
        this.info = msg.info
        if (msg.tools) this.onTools(msg.tools, false)
      })
      ws.on('error', () => {}) // refused, or gone: 'close' follows
      ws.on('close', () => {
        clearTimeout(timer)
        if (!joined) return resolve(false)
        if (this.holder !== ws) return
        this.holder = null
        this.info = null
        this.rejectPending('The FreazyKam MCP server this one was relaying through closed before answering. Try again.')
        if (this.closed) return
        this.log('the server holding the port closed: taking over')
        this.tookOverAt = Date.now()
        void this.open()
      })
    })
  }

  private acceptPeer(ws: WebSocket) {
    ws.on('message', (raw) => {
      let msg: JoinMsg | PeerCallMsg
      try { msg = JSON.parse(String(raw)) } catch { return }
      if (msg.type === 'join') {
        if (msg.protocol !== PEER_PROTOCOL) { ws.close(CLOSE_PROTOCOL, 'Another freazykam-mcp version holds the port'); return }
        this.peers.add(ws)
        this.log('another freazykam-mcp is relaying through this one')
        ws.send(this.tabState())
        return
      }
      if (msg.type !== 'call' || !this.peers.has(ws)) return
      const { id } = msg
      const answer = (m: ResultMsg | ErrorMsg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)) }
      this.call(msg.method, msg.params, msg.timeoutMs).then(
        (result) => answer({ type: 'result', id, result }),
        (err: Error) => answer({ type: 'error', id, message: err.message }))
    })
    ws.on('close', () => this.peers.delete(ws))
  }

  private tabState(): string {
    return JSON.stringify({ type: 'tab', info: this.info, tools: this.tabTools } satisfies TabStateMsg)
  }

  private tellPeers() {
    const state = this.tabState()
    for (const ws of this.peers) if (ws.readyState === WebSocket.OPEN) ws.send(state)
  }

  // ─── The tab ────────────────────────────────────────────────────────────────

  private accept(ws: WebSocket, origin: string) {
    let greeted = false
    ws.on('message', (raw) => {
      let msg: TabMsg
      try { msg = JSON.parse(String(raw)) } catch { return }
      if (!greeted) {
        if (msg.type !== 'hello') return
        if (msg.protocol !== PROTOCOL_VERSION) {
          const newer = msg.protocol > PROTOCOL_VERSION ? 'this MCP server (update freazykam-mcp)' : 'the FreazyKam page (reload it)'
          ws.close(CLOSE_PROTOCOL, `Protocol ${msg.protocol} vs ${PROTOCOL_VERSION}: update ${newer}`)
          return
        }
        greeted = true
        if (this.tab && this.tab !== ws) this.tab.close(CLOSE_REPLACED, 'Another FreazyKam tab connected')
        this.tab = ws
        this.info = { build: msg.build, origin }
        this.tabTools = Array.isArray(msg.tools) ? msg.tools : null
        const welcome: WelcomeMsg = { type: 'welcome', protocol: PROTOCOL_VERSION, server: this.serverVersion }
        ws.send(JSON.stringify(welcome))
        this.log(`tab connected from ${origin} (build ${msg.build}, ${msg.tools?.length ?? 0} tools)`)
        if (this.tabTools) this.onTools(this.tabTools, true)
        this.tellPeers()
        return
      }
      if (msg.type !== 'result' && msg.type !== 'error') return
      this.settle(msg)
    })
    ws.on('close', () => {
      if (this.tab !== ws) return
      this.tab = null
      this.info = null
      this.tabTools = null
      // A call in flight on a closed tab will never answer.
      this.rejectPending('The FreazyKam tab disconnected before answering.')
      this.log('tab disconnected')
      this.tellPeers()
    })
  }

  private settle(msg: ResultMsg | ErrorMsg) {
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    clearTimeout(p.timer)
    if (msg.type === 'result') p.resolve(msg.result)
    else p.reject(new Error(msg.message))
  }

  private rejectPending(why: string) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(why)) }
    this.pending.clear()
  }

  /** Before answering anything: try the port again if it was not to be had, and just after
   *  taking it over give the tab the moment it needs to find us. */
  async ready(): Promise<void> {
    await this.open()
    while (!this.info && Date.now() - this.tookOverAt < TAKEOVER_WAIT_MS) await sleep(50)
  }

  get connected(): TabInfo | null { return this.info }

  /** Run `method` in the tab. Rejects with a message meant for the user when there is no tab. */
  async call(method: string, params: unknown, timeoutMs = 60_000): Promise<unknown> {
    await this.ready()
    if (this.listenError) throw new Error(this.listenError)
    const to = this.holder ?? this.tab
    if (!this.info || !to || to.readyState !== WebSocket.OPEN) {
      throw new Error(
        `No FreazyKam tab is connected. Open FreazyKam, click the MCP button in the toolbar, and turn on "Allow AI assistants to connect" (port ${this.port}).`)
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      // Relayed, the holder times the tab; this one only guards against the holder.
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`FreazyKam did not answer "${method}" within ${Math.round(timeoutMs / 1000)} s.`))
      }, timeoutMs + (this.holder ? 2000 : 0))
      this.pending.set(id, { resolve, reject, timer })
      const msg: CallMsg | PeerCallMsg = { type: 'call', id, method, params, ...(this.holder ? { timeoutMs } : {}) }
      to.send(JSON.stringify(msg))
    })
  }

  close() {
    this.closed = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.holder?.close()
    this.wss?.close()
  }
}

/** Another copy of this server: it asks for /peer and has no Origin. A web page cannot pass
 *  for one, since a browser puts an Origin on every WebSocket it opens; a local program
 *  could, and gains nothing it does not have (see origin.ts). */
function isPeer(url: string | undefined, origin: string | undefined): boolean {
  return url === PEER_PATH && origin === undefined
}
