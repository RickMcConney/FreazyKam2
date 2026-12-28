import { useEffect, useState, type ReactNode } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { desktop, type NewDesktopVersion } from '../desktop/bridge'
import { useMachineStore } from '../machine/machineStore'
import { useAppUpdate } from '../pwa/updateStore'
import { Button } from '../ui'

/**
 * The desktop app's updates, in a bar under the top bar. There are two kinds, apart from each
 * other: FreazyKam itself comes with the site and needs only a reload, the program around it
 * is a download. Each has its own line that says which it is.
 *
 * NEVER WHILE A MACHINE IS LINKED: a bar that appears moves everything below it, Stop and feed
 * hold included, just as someone reaches for them. It comes back after disconnecting.
 */
export default function UpdateBar() {
  const siteReady = useAppUpdate((s) => s.ready)
  const reload = useAppUpdate((s) => s.apply)
  const linked = useMachineStore((s) => s.link !== 'disconnected')
  const [siteLater, setSiteLater] = useState(false)
  const [app, setApp] = useState<NewDesktopVersion | null>(null)
  useEffect(() => { void desktop?.updates?.find().then(setApp) }, [])
  if (!desktop || linked) return null
  return <>
    {siteReady && !siteLater && (
      <Line icon={<RefreshCw size={16} />} title="A new version of FreazyKam is ready" detail="Reload to use it. There is nothing to install.">
        <Button size="sm" variant="ghost" onClick={() => setSiteLater(true)}>Later</Button>
        <Button size="sm" variant="primary" onClick={reload}>Reload</Button>
      </Line>
    )}
    {app && (
      <Line icon={<Download size={16} />} title={`Desktop app ${app.version} is available`}
        detail={`You have ${app.current}. Download it and install it over this one. Your projects and settings stay.`}>
        <Button size="sm" variant="ghost" onClick={() => { desktop?.updates?.skip(); setApp(null) }}>Skip this version</Button>
        <Button size="sm" variant="ghost" onClick={() => setApp(null)}>Later</Button>
        <Button size="sm" variant="primary" onClick={() => { desktop?.updates?.download(); setApp(null) }}>Download</Button>
      </Line>
    )}
  </>
}

function Line({ icon, title, detail, children }: { icon: ReactNode; title: string; detail: string; children: ReactNode }) {
  return (
    <div role="status" className="flex-shrink-0 min-h-10 flex items-center gap-3 px-4 py-1 bg-tint-select-bg border-b border-tint-select-fg text-body">
      <span className="text-tint-select-fg flex-shrink-0">{icon}</span>
      <span className="font-medium whitespace-nowrap">{title}</span>
      <span className="flex-1 min-w-0 truncate text-secondary" title={detail}>{detail}</span>
      {children}
    </div>
  )
}
