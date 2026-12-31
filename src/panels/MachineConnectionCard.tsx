// The MACHINE card (04 Machine › left, top): which controller, whether it is reachable and
// what state it is in, its WiFi, and Connect / Disconnect. Disconnected, it opens up to the
// address and the way to put the relay on a new controller. (The Connection section of the
// old control column, unchanged in what it does.)
import { useState } from 'react'
import { Wifi, WifiLow, WifiOff, Download, Cable } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useMachineStore } from '../machine/machineStore'
import { alarmInfo } from '../machine/fluidnc/messages'
import type { WifiStatus } from '../machine/fluidnc/esp800'
import RelaySetupDialog, { downloadRelay } from './RelaySetupDialog'
import { RELAY_FILE_NAME, framingRelayOrigin } from '../machine/relayClient'
import { DIRECT_CONTROLLER } from '../desktopApp'
import { Button, cx } from '../ui'

/** Opened from the controller's own page (an iPad): the controller is that one, and has the relay. */
const FRAMED_BY = framingRelayOrigin()?.replace(/^http:\/\//, '')

// Green from 60 % (−70 dBm, the usual floor for a reliable link): at 58 % the link dropped a
// quarter of its packets; at 62 % it held. Amber says "may", not "will".
function signalTone(pct: number): [typeof Wifi, string] {
  return pct >= 60 ? [Wifi, 'text-ok'] : pct >= 45 ? [WifiLow, 'text-warn'] : [WifiOff, 'text-danger']
}

function wifiTitle(wifi: WifiStatus): string {
  const detail = [wifi.ssid, wifi.channel ? `channel ${wifi.channel}` : '', `${Math.round(wifi.rssiDbm)} dBm`].filter(Boolean).join(' · ')
  return `Controller WiFi signal: ${detail}${wifi.signalPct < 60 ? ' — weak; the connection may drop' : ''}`
}

const STATE_TONE: Record<string, string> = {
  Idle: 'bg-tint-ok-bg text-tint-ok-text',
  Run: 'bg-tint-select-bg text-tint-select-fg',
  Jog: 'bg-tint-select-bg text-tint-select-fg',
  Home: 'bg-tint-select-bg text-tint-select-fg',
  Hold: 'bg-tint-warn-bg text-tint-warn-fg',
  Door: 'bg-tint-warn-bg text-tint-warn-fg',
  Alarm: 'bg-danger/15 text-danger',
}

export default function MachineConnectionCard() {
  const m = useMachineStore(useShallow((s) => ({
    link: s.link, address: s.address, setAddress: s.setAddress, connect: s.connect, disconnect: s.disconnect,
    position: s.position, info: s.info, wifi: s.wifi, error: s.error, relayMissing: s.relayMissing,
    alarmCode: s.alarmCode, clearAlarm: s.clearAlarm, softReset: s.softReset,
  })))
  const [setupOpen, setSetupOpen] = useState(false)
  const connected = m.link === 'connected'
  const address = FRAMED_BY ?? m.address
  const p = m.position
  const alarm = alarmInfo(m.alarmCode)
  const state = connected ? p.state + (p.subState ? `:${p.subState}` : '') : m.link === 'connecting' ? 'Connecting…' : 'Offline'
  const tone = connected ? STATE_TONE[p.state] ?? 'bg-hover text-secondary' : 'bg-hover text-secondary'
  const [WifiIcon, wifiCls] = m.wifi ? signalTone(m.wifi.signalPct) : [Cable, 'text-icon']

  return (
    <section className="rounded-xl bg-raised border border-subtle p-3.5 space-y-3">
      {setupOpen && <RelaySetupDialog address={m.address} onClose={() => setSetupOpen(false)} />}
      <div className="flex items-start gap-3">
        <span className={cx('w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0', connected ? 'bg-tint-ok-bg' : 'bg-hover')}
          title={connected && m.wifi ? wifiTitle(m.wifi) : undefined}>
          <WifiIcon size={18} className={connected ? wifiCls : 'text-icon'} />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-body font-semibold text-primary truncate">{m.info?.hostName ?? address}</div>
          <div className="text-label text-tertiary truncate">
            {[m.info?.firmware, m.info?.hostName ? address : null].filter(Boolean).join(' · ') || (DIRECT_CONTROLLER ? 'FluidNC' : 'FluidNC through the relay')}
          </div>
        </div>
        <span className={cx('flex items-center gap-1.5 h-6 px-2 rounded-full text-label font-medium flex-shrink-0', tone)}>
          <span className="w-1.5 h-1.5 rounded-full bg-current" />{state}
        </span>
      </div>

      {connected && p.state === 'Alarm' && (
        <div role="alert" className="rounded-lg bg-danger/10 border border-danger/30 px-3 py-2.5 space-y-1.5">
          <p className="text-body font-semibold text-danger">{alarm.title}</p>
          <p className="text-label text-secondary">{alarm.todo}</p>
          {alarm.action !== 'restart' && (
            <div className="flex gap-2 pt-0.5">
              {/* $X does nothing in the alarms that need a reset, so the button is the one that works. */}
              {alarm.action === 'reset'
                ? <Button size="sm" onClick={m.clearAlarm} title="Reset the controller (Ctrl-X) to leave this alarm">Reset</Button>
                : <Button size="sm" onClick={m.clearAlarm} title="Clear the alarm ($X)">Unlock</Button>}
              {alarm.action === 'unknown' && <Button size="sm" onClick={m.softReset} title="Reset the controller (Ctrl-X)">Reset</Button>}
            </div>
          )}
        </div>
      )}
      {connected ? (
        <div className="flex items-center gap-3 font-mono text-label text-secondary">
          {m.wifi && <span title={wifiTitle(m.wifi)}>Wi-Fi <span className={wifiCls}>{Math.round(m.wifi.signalPct)}%</span></span>}
          <span className="flex-1" />
          <button className="touch:h-8 touch:px-2 font-sans text-tertiary hover:text-primary" onClick={m.disconnect}>Disconnect</button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex touch:flex-col gap-2">
            <input
              className="min-w-0 flex-1 touch:flex-none h-8 rounded-md bg-app border border-default px-2.5 font-mono text-[12px] text-primary focus:outline-none focus:border-strong disabled:opacity-50"
              value={address} onChange={(e) => m.setAddress(e.target.value)}
              disabled={!!FRAMED_BY || m.link !== 'disconnected'} placeholder="fluidnc.local" title="Controller address (host name or IP)" />
            {m.link === 'disconnected'
              ? <Button variant="primary" onClick={() => void m.connect()}>Connect</Button>
              : <Button onClick={m.disconnect}>Cancel</Button>}
          </div>
          {/* Before the first connection the relay has to be on the controller, so the way
              to get it is on show whenever there is no link. The desktop app needs none. */}
          {m.link === 'disconnected' && !DIRECT_CONTROLLER && !FRAMED_BY && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-tertiary">
              <span>First time on this controller?</span>
              <button className="touch:h-8 inline-flex items-center gap-1 text-tint-select-fg hover:underline"
                onClick={() => downloadRelay()} title={`Download the relay, already named ${RELAY_FILE_NAME}, to copy onto the controller's flash (FluidNC v4+; for v3 see How to install)`}>
                <Download size={12} /> {RELAY_FILE_NAME}
              </button>
              <button className="touch:h-8 text-tint-select-fg hover:underline" onClick={() => setSetupOpen(true)}>How to install</button>
            </div>
          )}
        </div>
      )}
      {m.error && (
        <p className="text-label text-danger">
          {m.error}
          {m.relayMissing && <> {' '}<button className="underline font-semibold" onClick={() => setSetupOpen(true)}>Set up the relay</button></>}
        </p>
      )}
    </section>
  )
}
