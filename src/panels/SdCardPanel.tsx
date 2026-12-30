// The controller's SD card, filling the sidebar while the Machine tab is open (the
// draw tools have nothing to do there, and a card's file list can be long): the
// files, upload, delete, and Load — which reads a file off the card, draws its
// toolpath on the go-to map and makes it the job. The job box is pinned under the
// scrolling list, so Run / Pause / Stop are always in reach, and the feed, rapid and
// spindle overrides and the macros sit right under it: they are what is reached for
// while the job runs.
//
// Above the card's files sits the CURRENT DESIGN, with Send to card, which posts it out
// and loads it as the job. The map shows ONLY the loaded job — the design cannot run until
// it is on the card and loaded, so it is not drawn before then, and Unload leaves the map
// bare. Clicking a file always re-reads it from the card, so what is shown is what is on
// the card, and Run runs exactly that.
// An upload — through the button or dropped on the file list — becomes the job too.

import { acceptFor } from '../io/pickFile'
import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Bell, BellOff, RefreshCw, Upload, Trash2, Folder, FileText, CornerLeftUp, Play, Pause, Square, X, Eject, DraftingCompass, Send, CircleCheck, Circle, TriangleAlert, SlidersHorizontal } from 'lucide-react'
import { ICON } from '../theme'
import { thousands } from '../thousands'
import { cardName, hasRotaryAxis, needsAZero, useMachineStore, wholeTurns } from '../machine/machineStore'
import { workZeroText } from '../machine/workZeroText'
import { sdJoin, sdParent } from '../machine/fluidnc/sdFiles'
import { holdComplete } from '../machine/fluidnc/status'
import { useProjectStore } from '../store/projectStore'
import MachineConnectionCard from './MachineConnectionCard'
import { useWorkpieceStore, lenValue } from '../store/workpieceStore'
import { barMismatch, barOf } from '../cam/barComment'
import { useUIStore } from '../store/uiStore'
import { useSpindleStore } from '../store/spindleStore'
import { spindleInfo, spindleSetByHand, spindleHasDial, spindleSpeedText } from '../store/spindle'
import { rigidityInfo } from '../rigidity'
import { asciiFileName } from '../io/filename'
import { Button, ChevronDown, IconButton, Menu, cx } from '../ui'
import MacrosSection from './MacrosSection'
import { MachineIcon } from '../icons/MachineIcon'
import { useMachineMenu } from './MachineList'
import { useMachineLibraryStore } from '../store/machineLibraryStore'
import { useToolpathStore } from '../store/toolpathStore'
import { openedGcode, willReachProgram } from '../cam/programOps'

const iconBtn = 'p-1 touch:p-2 rounded text-secondary hover:bg-hover hover:text-primary disabled:opacity-40 disabled:hover:bg-transparent'
const sectionCls = 'rounded-xl border border-subtle bg-raised'

// THE MACHINE IN USE, at the head of the Machine step: the router this screen drives. With more
// than one it opens the list to choose from, and the button beside it the profile (issue #7);
// with only one the whole card does. First, as it decides which controller Connect goes to.
function MachineCard() {
  const wp = useWorkpieceStore(useShallow((s) => ({ name: s.machineName, rigidity: s.machineRigidity, spindle: s.spindleType, w: s.tableLimitWidthMM, h: s.tableLimitHeightMM, units: s.units })))
  useSpindleStore((s) => s.spindles)
  const { machines, activeId } = useMachineLibraryStore()
  const menu = useMachineMenu()
  const several = machines.length > 1
  const n = (mm: number) => String(Number(lenValue(mm, wp.units, 1)))
  const facts = `${n(wp.w)} × ${n(wp.h)} ${wp.units} · ${rigidityInfo(wp.rigidity).label} · ${spindleInfo(wp.spindle).label}`
  const openProfile = () => useUIStore.getState().setSheet('machine')
  const face = (
    <>
      <span className="w-9 h-9 rounded-lg bg-hover flex items-center justify-center flex-shrink-0">
        <MachineIcon look={machines.find((m) => m.id === activeId)?.look ?? 'gantry'} size={20} className="text-icon" />
      </span>
      <span className="flex-1 min-w-0 flex flex-col text-left">
        <span className="flex items-center gap-1 text-body font-semibold text-primary">
          <span className="truncate">{wp.name || 'Unnamed machine'}</span>
          {several && <ChevronDown size={14} className="text-icon flex-shrink-0" />}
        </span>
        <span className="text-label text-tertiary truncate">{facts}</span>
      </span>
    </>
  )
  if (!several) return (
    <button type="button" onClick={openProfile} title={`Machine settings: limits, spindle and motion. ${facts}`}
      className={cx(sectionCls, 'flex items-center gap-3 p-3.5 hover:border-default')}>
      {face}<SlidersHorizontal size={16} className="text-icon flex-shrink-0" />
    </button>
  )
  return (
    <section aria-label="Machine in use" className={cx(sectionCls, 'flex items-center gap-1 p-2')}>
      <Menu className="flex-1 min-w-0" buttonClassName="w-full !gap-3 p-1.5" title={`Choose another machine. ${facts}`} trigger={face}
        items={menu} />
      <IconButton label="Machine settings: limits, spindle and motion" onClick={openProfile}><SlidersHorizontal size={16} /></IconButton>
    </section>
  )
}
const headCls = 'px-3.5 pt-3 pb-1.5 text-section uppercase text-tertiary'

export default function SdCardPanel() {
  const m = useMachineStore(useShallow((s) => ({ link: s.link, sdBusy: s.sdBusy, position: s.position, sdListing: s.sdListing, job: s.job, sdPath: s.sdPath, sdLoad: s.sdLoad, sdUpload: s.sdUpload, sdRefresh: s.sdRefresh, sendDesignToCard: s.sendDesignToCard, sendFileToCard: s.sendFileToCard, sdDelete: s.sdDelete, sdError: s.sdError })))
  const fileRef = useRef<HTMLInputElement>(null)
  // Delete is two clicks on the same row: the first arms it, the second deletes.
  const [armed, setArmed] = useState<string | null>(null)
  // A file being dragged over the list, which then reads as a drop target.
  const [dropping, setDropping] = useState(false)

  const connected = m.link === 'connected'
  const busy = m.sdBusy !== null
  // Held counts as running, as on the Job card: an M0 hold may report no SD: progress.
  const running = connected && (m.position.sd !== null || m.position.state === 'Hold')
  const listing = m.sdListing
  const isJob = (name: string) => m.job?.dir === m.sdPath && m.job.name === name
  const projectName = useProjectStore((s) => s.name)
  const hasToolpaths = useToolpathStore((s) => s.operations.some((o) => (o.visible && o.status === 'done' && o.type !== 'gcode' && o.segments.length > 0) || willReachProgram(o)))
  const operations = useToolpathStore((s) => s.operations)
  const opened = openedGcode(operations)
  // A click ALWAYS reads the file off the card. Re-showing the loaded copy instead
  // was instant but could be stale: after Send to card or an upload under the same
  // name it kept showing the old program, and only loading another file first
  // got the new one.
  const pick = (name: string) => void m.sdLoad(name)
  const canUpload = connected && !busy && !running
  // Several files are uploaded one after another (the card takes one transfer at a time),
  // so the LAST one dropped ends up the job.
  const uploadAll = async (files: File[]) => { for (const f of files) await m.sdUpload(f) }
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')
  // A file dropped just OUTSIDE the list would otherwise be opened by the browser, which
  // navigates away from the app to show the G-code as text. While this panel is up, a
  // file drop anywhere else is swallowed; only the list uploads.
  useEffect(() => {
    const swallow = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault()
    }
    window.addEventListener('dragover', swallow)
    window.addEventListener('drop', swallow)
    return () => {
      window.removeEventListener('dragover', swallow)
      window.removeEventListener('drop', swallow)
    }
  }, [])
  // The folder path as breadcrumbs, each a link to that folder.
  const crumbs = m.sdPath.split('/').filter(Boolean)

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 p-3 overflow-y-auto">
      <MachineCard />
      <MachineConnectionCard />
      <JobBox />
      <section className={cx(sectionCls, 'flex-1 min-h-[260px] flex flex-col overflow-hidden')}>
      <div className="flex items-center gap-1 pl-3.5 pr-2 pt-2.5 pb-1 flex-shrink-0">
        <span className="flex-1 min-w-0 truncate whitespace-nowrap text-section uppercase text-tertiary" title={listing?.used && listing.total ? `${listing.used} of ${listing.total} used` : undefined}>
          SD card{listing?.used && listing.total ? <span className="ml-1.5 font-mono normal-case tracking-normal whitespace-nowrap">{listing.used} / {listing.total}</span> : null}
        </span>
        {/* No card traffic while a job runs: the controller is reading the job off that
            same card, and a transfer competing for the ESP32 is what stalls its link. */}
        {/* Labelled, not a bare icon: it is the way in for a program from any other CAM,
            and as an arrow beside Refresh it went unnoticed. */}
        <button className={`${iconBtn} flex items-center gap-1`}
          title={running ? 'Not while a job is running' : `Upload a G-code file from this computer to the card (${m.sdPath})`}
          disabled={!connected || busy || running} onClick={() => fileRef.current?.click()}>
          <Upload size={ICON.sm} /> <span>Upload</span>
        </button>
        <button className={`${iconBtn} flex items-center gap-1`} title="Read the card's file list again" disabled={!connected || busy} onClick={() => void m.sdRefresh()}>
          <RefreshCw size={ICON.sm} className={busy ? 'animate-spin' : ''} />
        </button>
        <input ref={fileRef} type="file" multiple className="hidden" accept={acceptFor('.nc,.gcode,.gc,.ngc,.tap,.txt')}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''
            if (files.length) void uploadAll(files)
          }} />
      </div>

      {/* Opened G-code files first, a row each: split by tool, they are sent one at a time. The whole
          design, when there is one too, goes only from its own row. */}
      {opened.map((f) => {
        const loaded = isJob(cardName(f.filename))
        return (
          <div key={f.filename} className="mx-2.5 mt-1 flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-label flex-shrink-0 border-subtle bg-app">
            <FileText size={ICON.sm} className="flex-shrink-0 text-tint-select-fg" />
            <span className="flex-1 min-w-0 truncate font-semibold text-primary" title={`${f.filename}, opened in FreazyKam. Send to card writes it to the card as it is and loads it`}>{f.filename}</span>
            {loaded && <span className="flex-shrink-0 text-ok">loaded</span>}
            <button className={`${iconBtn} flex items-center gap-1`} disabled={!connected || busy || running} aria-label={`Send ${f.filename} to card`}
              onClick={() => void m.sendFileToCard(f.filename)}
              title={`Write this file to the card (${m.sdPath}) and load it as the job`}>
              <Send size={ICON.sm} /> <span>Send to card</span>
            </button>
          </div>
        )
      })}
      {(hasToolpaths || opened.length === 0) && <div className="mx-2.5 mt-1 flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-label flex-shrink-0 border-subtle bg-app">
        <DraftingCompass size={ICON.sm} className="flex-shrink-0 text-tint-select-fg" />
        <span className="flex-1 min-w-0 truncate text-primary"
          title="The design open in FreazyKam. It is not on the machine until Send to card writes it to the card and loads it">
          <span className="font-semibold">{opened.length ? 'Whole design' : 'Current design'}</span>
          {projectName !== 'Untitled Project' && <span className="text-tertiary"> — {projectName}</span>}
        </span>
        <button className={`${iconBtn} flex items-center gap-1`} disabled={!connected || busy || !hasToolpaths || running}
          onClick={() => void m.sendDesignToCard()}
          title={hasToolpaths ? `Write the design's G-code to the card (${m.sdPath}) and load it as the job` : 'Generate toolpaths first'}>
          <Send size={ICON.sm} /> <span>Send to card</span>
        </button>
      </div>}

      <div className="flex items-center gap-1 px-2.5 py-1 text-label text-tertiary flex-shrink-0">
        <button className={`${iconBtn} flex items-center gap-1`} title="Up one folder" disabled={!connected || busy || m.sdPath === '/'}
          onClick={() => void m.sdRefresh(sdParent(m.sdPath))}>
          <CornerLeftUp size={ICON.sm} /> <span>Up</span>
        </button>
        {/* The path as breadcrumbs: any folder above this one is one click away. */}
        <span className="flex-1 min-w-0 truncate font-mono">
          <button className="hover:underline disabled:no-underline" disabled={!connected || busy || m.sdPath === '/'}
            onClick={() => void m.sdRefresh('/')} title="The card's top folder">/</button>
          {crumbs.map((c, i) => {
            const path = '/' + crumbs.slice(0, i + 1).join('/')
            const here = i === crumbs.length - 1
            return (
              <span key={path}>
                {i > 0 && '/'}
                <button className={here ? '' : 'hover:underline'} disabled={here || !connected || busy}
                  onClick={() => void m.sdRefresh(path)}>{c}</button>
              </span>
            )
          })}
        </span>
      </div>

      {/* Drop G-code files here to upload them to the folder shown. Not while a job runs
          or the card is busy — the same rule as the Upload button. */}
      <div
        onDragOver={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = canUpload ? 'copy' : 'none'
          if (canUpload && !dropping) setDropping(true)
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false) }}
        onDrop={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          e.stopPropagation()
          setDropping(false)
          if (canUpload) void uploadAll(Array.from(e.dataTransfer.files))
        }}
        title={canUpload ? 'Drop G-code files here to upload them to this folder' : undefined}
        className={`flex-1 min-h-0 overflow-y-auto mx-1.5 mb-1.5 rounded-md border ${connected ? '' : 'opacity-40'} ${dropping
          ? 'border-tint-select-fg border-dashed ring-2 ring-tint-select-fg/40'
          : 'border-transparent'}`}>
        {!listing || listing.files.length === 0
          ? <p className="px-2 py-1.5 text-xs text-tertiary">{!connected ? 'Connect on the Machine tab to see the card' : listing ? 'No files — drop G-code here, or Upload file' : '—'}</p>
          : listing.files.map((f) => (
            <div key={f.name}
              className={`group flex items-center gap-2 h-9 px-2 rounded-md font-mono text-[12px] ${isJob(f.name) ? 'bg-hover' : 'hover:bg-hover/60'}`}>
              {f.isDir
                ? <Folder size={ICON.sm} className="flex-shrink-0 text-warn" />
                : <FileText size={ICON.sm} className="flex-shrink-0 text-tertiary" />}
              {f.isDir
                ? (
                  <button className="flex-1 min-w-0 text-left truncate hover:underline text-primary"
                    disabled={busy} onClick={() => void m.sdRefresh(sdJoin(m.sdPath, f.name))}>{f.name}</button>
                )
                : (
                  <button className="flex-1 min-w-0 text-left truncate text-primary"
                    disabled={busy || running} title={isJob(f.name) ? 'Reload it from the card and show it on the map' : 'Load: preview it on the map, ready to run'}
                    onClick={() => pick(f.name)}>{f.name}</button>
                )}
              {!f.isDir && <span className="tabular-nums text-tertiary">{f.size}</span>}
              {!f.isDir && (armed === f.name
                ? (
                  <button className="px-1.5 rounded bg-danger-fill text-white" onMouseLeave={() => setArmed(null)}
                    onClick={() => { setArmed(null); void m.sdDelete(f.name) }}>Delete?</button>
                )
                : (
                  <button className={`${iconBtn} opacity-0 group-hover:opacity-100 touch:opacity-100 focus:opacity-100`} title="Delete"
                    disabled={busy || running} onClick={() => setArmed(f.name)}>
                    <Trash2 size={ICON.sm} />
                  </button>
                ))}
            </div>
          ))}
      </div>

      {(m.sdBusy || m.sdError) && (
        <div className="px-3.5 pb-2 flex-shrink-0">
          {m.sdBusy && <p className="text-label text-secondary">{m.sdBusy}</p>}
          {m.sdError && <p className="text-label text-danger">{m.sdError}</p>}
        </div>
      )}
      </section>

      {/* Saved command sequences, run with one click. */}
      <MacrosSection sectionCls={sectionCls} headCls={headCls} />
    </div>
  )
}

// What the operator checks before Start: the zero, and the tool. The tool line is a
// reminder only, ticked by hand; it never holds Start back.
function CheckLine({ ok, warn, label, sub, onClick, title }: {
  ok: boolean; warn?: boolean; label: string; sub: string; onClick?: () => void; title?: string
}) {
  const Icon = ok ? CircleCheck : warn ? TriangleAlert : Circle
  const body = (
    <>
      <Icon size={16} className={cx('flex-shrink-0 mt-0.5', ok ? 'text-ok' : warn ? 'text-warn' : 'text-tertiary')} />
      <span className="min-w-0">
        <span className="block text-body text-primary">{label}</span>
        <span className={cx('block text-label', !ok && warn ? 'text-warn' : 'text-tertiary')}>{sub}</span>
      </span>
    </>
  )
  return onClick
    ? <button className="w-full flex items-start gap-2.5 text-left rounded-md hover:bg-hover/60 -mx-1 px-1 py-0.5" onClick={onClick} title={title}>{body}</button>
    : <div className="flex items-start gap-2.5 py-0.5" title={title}>{body}</div>
}

/** How far a running job is, readable from across the shop (issue #13): the percentage in
 *  the position readouts' size, a bar, the time it has run and about how long is left. The
 *  G-code has no times in it, so "left" is the pace so far carried on: measured from when
 *  this page first saw the job running (a reload mid-job starts over), and only once there
 *  is enough of it to go on. The percentage is the controller's, of the file's bytes. */
function JobProgress({ pct, held }: { pct: number; held: boolean }) {
  const seen = useRef<{ t: number; pct: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])
  useEffect(() => () => { seen.current = null }, [])
  if (!seen.current) seen.current = { t: Date.now(), pct }
  const ranS = (now - seen.current.t) / 1000
  const done = pct - seen.current.pct
  const leftS = !held && ranS >= 20 && done >= 0.5 ? (100 - pct) * ranS / done : null
  const clock = (sec: number) => {
    const m = Math.round(sec / 60)
    return m < 1 ? '< 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
  }
  return (
    <div>
      <div className="flex items-end gap-3">
        <span className="font-mono text-[34px] leading-[38px] tabular-nums text-primary">{pct.toFixed(1)}<span className="text-[20px] text-secondary">%</span></span>
        <span className="flex-1 text-right text-label leading-tight">
          <span className="block text-secondary">{held ? 'Paused' : leftS !== null ? `about ${clock(leftS)} left` : 'working out the time left…'}</span>
          <span className="block text-tertiary">{clock(ranS)} running</span>
        </span>
      </div>
      <div className="mt-2 h-2 rounded-full bg-hover overflow-hidden">
        <div className={`h-full transition-[width] ${held ? 'bg-warn' : 'bg-inverse'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function JobBox() {
  const m = useMachineStore(useShallow((s) => ({ link: s.link, position: s.position, holdMessage: s.holdMessage, job: s.job, jobSound: s.jobSound, setJobSound: s.setJobSound, zeroed: s.zeroed, unloadJob: s.unloadJob, sdBusy: s.sdBusy, runJob: s.runJob, resume: s.resume, feedHold: s.feedHold, cancelJob: s.cancelJob, softReset: s.softReset })))
  const origin = useWorkpieceStore((s) => s.origin)
  const zOrigin = useWorkpieceStore((s) => s.zOrigin)
  const spindleType = useWorkpieceStore((s) => s.spindleType)
  const customDialRpm = useWorkpieceStore((s) => s.customDialRpm)
  useSpindleStore((s) => s.spindles)
  const projectName = useProjectStore((s) => s.name)
  const connected = m.link === 'connected'
  const state = m.position.state
  const idle = connected && state === 'Idle'
  const sd = m.position.sd
  const held = state === 'Hold'
  // A hold counts as a job in progress whether or not the status still carries SD:
  // progress. A program's own M0 (every tool change) holds the machine, and with the job
  // keyed on SD: alone the card fell back to a greyed-out Start job — no Resume, no Cancel,
  // and only the console's ~ to get going again.
  const running = connected && (sd !== null || held)
  const stopped = holdComplete(m.position)
  const job = m.job
  const shown = !!job
  const rotary = useWorkpieceStore((s) => s.rotary)
  const units = useWorkpieceStore((s) => s.units)
  const where = workZeroText(origin, zOrigin, rotary, units)
  const turnsA = !!job?.preview.turnsA
  const otherBar = job?.preview.bar ? barMismatch(job.preview.bar, rotary ? barOf(rotary) : null, (mm) => String(Number(lenValue(mm, units))), units) : null
  const aFirst = !!job && needsAZero(job.preview)
  const turns = hasRotaryAxis(m.position) ? wholeTurns(m.position.wpos[3]) : 0
  const unzeroed = ([...(['x', 'y', 'z'] as const), ...(aFirst ? ['a' as const] : [])]).filter((a) => !m.zeroed[a]).map((a) => a.toUpperCase()).join(', ')
  const allZeroed = unzeroed === ''
  const pct = sd ? Math.max(0, Math.min(100, sd.percent)) : 0
  const base = asciiFileName(projectName === 'Untitled Project' ? 'design' : projectName, 'design').toLowerCase()
  const fromProject = !!job && job.name.toLowerCase().startsWith(base)
  // The tool reminder, per loaded job: a new job asks again.
  const jobKey = job ? `${job.dir}/${job.name}` : ''
  const [toolOk, setToolOk] = useState<string | null>(null)
  const toolConfirmed = toolOk === jobKey && jobKey !== ''
  // A router's speed is set on the router, so it has to be known before Start: the speed the
  // job itself asks for, as a dial setting. A reminder like the tool's; a spindle the
  // controller drives needs none. Reloading a job at another speed asks again.
  const speeds = job?.preview.speeds ?? []
  const speedText = (rpm: number) => spindleSpeedText(spindleType, rpm, customDialRpm)
  const byHand = spindleSetByHand(spindleType)
  const speedKey = speeds.length ? `${jobKey}@${speeds[0].rpm}` : ''
  const [speedOk, setSpeedOk] = useState<string | null>(null)
  const speedConfirmed = speedOk === speedKey && speedKey !== ''
  return (
    <section className={sectionCls}>
      <div className="flex items-center pl-3.5 pr-2.5 pt-3 pb-1.5">
        <span className="flex-1 text-section uppercase text-tertiary">Job</span>
        {fromProject && <span className="text-label text-tertiary">from this project</span>}
        <IconButton size={28} className="ml-1" label={m.jobSound ? 'Sound when a job ends: on' : 'Sound when a job ends: off'} aria-pressed={m.jobSound}
          onClick={() => m.setJobSound(!m.jobSound)}>
          {m.jobSound ? <Bell size={15} /> : <BellOff size={15} />}
        </IconButton>
      </div>
      <div className="px-3.5 pb-3.5 space-y-3">
        <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-hover/60 border border-subtle">
          <FileText size={16} className="text-icon flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="truncate font-mono text-[12px] text-primary">
              {sd?.file || (job ? job.name : <span className="font-sans text-tertiary">No job loaded</span>)}
            </div>
            <div className="truncate text-label text-tertiary">
              {job ? `${thousands(job.preview.segments)} moves${job.dir !== '/' ? ` · ${job.dir}` : ''}` : 'Click a file on the card, or send the design'}
            </div>
          </div>
          {job && !running && (
            // Labelled, with no ×: a bare × beside a file name reads as "delete this file".
            <button className={`${iconBtn} flex items-center gap-1 text-label`} onClick={m.unloadJob}
              title="Unload the job — the file stays on the card; the map is left clear">
              <Eject size={ICON.sm} />
            </button>
          )}
        </div>
        {job?.preview.warnings.length ? (
          <p className="text-label text-warn">{job.preview.warnings.join('; ')}</p>
        ) : null}
        {otherBar && <p role="status" className="rounded-lg bg-tint-warn-bg text-tint-warn-fg px-3 py-2.5 text-label">{otherBar}</p>}

        {!running && (
          <div className="space-y-1.5">
            <CheckLine ok={m.zeroed.x && m.zeroed.y} label="Work zero X Y" sub={where.xy}
              title={m.zeroed.x && m.zeroed.y ? 'Zeroed on this connection' : 'Jog to the stock\'s origin and press Zero X and Zero Y'} />
            <CheckLine ok={m.zeroed.z} label="Z zero" sub={where.z}
              title={m.zeroed.z ? 'Zeroed on this connection' : rotary?.zZero === 'centre' ? 'Probe the top of the bar, which allows for half its size, or zero Z on the centreline by hand' : 'Zero Z, or probe it'} />
            {turnsA && (
              <CheckLine ok={!!m.zeroed.a && turns === 0} warn={!aFirst || turns !== 0} label="A zero"
                sub={turns !== 0 ? `${Math.abs(turns)} whole turns to unwind` : aFirst ? 'a flat face level on top' : 'any angle, on a fresh round bar'}
                title={aFirst ? 'The corners of a square bar have to be where the program expects them' : 'It does not hold Start back on a round bar. One already part cut must keep the zero it was cut from'} />
            )}
            {/* TODO(redesign): "probed 1 min ago" needs the time of the last probe kept. */}
            <CheckLine ok={toolConfirmed} warn={!!job && !toolConfirmed} label="Tool in spindle"
              sub={toolConfirmed ? 'confirmed' : `confirm ${speeds[0]?.tool ?? 'the job\'s first tool'}`}
              onClick={job ? () => setToolOk(toolConfirmed ? null : jobKey) : undefined}
              title="A reminder only: check the bit in the spindle, then tick it. It does not hold Start back." />
            {byHand && job && (
              <CheckLine ok={speedConfirmed} warn={!speedConfirmed} label={spindleHasDial(spindleType) ? 'Router speed' : 'Spindle speed'}
                sub={speeds.length ? speedText(speeds[0].rpm) : 'the job names no speed'}
                onClick={speeds.length ? () => setSpeedOk(speedConfirmed ? null : speedKey) : undefined}
                title="The speed the job starts at. Set it by hand, then tick it. A reminder only: it does not hold Start back." />
            )}
          </div>
        )}
        {/* Set by hand and the job changes speed: every speed in order, kept in view while it
            runs, as the next one is wanted while it waits at the tool change. */}
        {byHand && speeds.length > 1 && (
          <div className="space-y-0.5 text-label" title="Set the speed by hand at each change">
            <div className="text-tertiary">Speeds in this job</div>
            {speeds.map((s, i) => (
              <div key={i} className="flex gap-2">
                <span className="flex-1 min-w-0 truncate text-secondary" title={s.tool ?? undefined}>{i + 1}. {s.tool ?? 'Tool'}</span>
                <span className="font-mono tabular-nums text-primary whitespace-nowrap">{speedText(s.rpm)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Which bit to fit, at a tool change: the program's own message, sent with its M0. */}
        {held && m.holdMessage && (
          <div role="status" className="rounded-lg bg-tint-warn-bg text-tint-warn-fg px-3 py-2.5">
            <p className="text-label font-medium">Waiting for you</p>
            <p className="text-body font-semibold break-words">{m.holdMessage}</p>
          </div>
        )}

        {running && sd && <JobProgress pct={pct} held={held} />}

        {!running ? (
          <Button variant="primary" className="w-full h-10" icon={<Play size={15} />}
            disabled={!idle || !shown || !allZeroed || m.sdBusy !== null} onClick={m.runJob}
            title={!allZeroed ? `Zero ${unzeroed} first — the job's coordinates are measured from work zero`
              : m.sdBusy ? `Wait — ${m.sdBusy.replace(/…$/, '')}` : shown ? 'Run this file from the SD card' : 'Load a file, or Send the design to the card'}>
            Start job
          </Button>
        ) : (
          <div className="flex gap-2">
            {held
              ? <Button className="flex-1" icon={<Play size={14} />} onClick={m.resume}>Resume</Button>
              : <Button className="flex-1" icon={<Pause size={14} />} onClick={m.feedHold}>Pause</Button>}
            {/* Paused, Cancel abandons the job once the hold has fully stopped: no alarm,
                position kept. Stop is always there while a job is live. */}
            {held && (
              <Button className="flex-1 !text-danger" icon={<X size={14} />} disabled={!stopped} onClick={m.cancelJob}
                title={stopped ? 'Abandon the job here — no alarm, position and zero kept; Z then lifts to the safe height' : 'Waiting for the machine to come to a stop…'}>
                {stopped ? 'Cancel' : 'Stopping…'}
              </Button>
            )}
            <Button className="!text-danger" icon={<Square size={14} />} onClick={m.softReset}
              title={held
                ? 'Stop now (soft reset). Prefer Cancel once it is available — Stop may alarm if the axes were still moving'
                : 'Stop now (soft reset). The machine alarms, since it was moving — Pause first, then Cancel, to stop without one'}>
              {held ? '' : 'Stop'}
            </Button>
          </div>
        )}
        {/* TODO(redesign): Dry run (the design's button beside Pause) is not built yet. */}
        {!running && job && !allZeroed && <p className="text-label text-warn">Zero {unzeroed} before running.</p>}
        {held && stopped && (
          <p className="text-label text-secondary">{m.holdMessage ? 'Resume when you are ready' : 'Paused. Resume'}, or Cancel to end the job here — the spindle stops and Z lifts to the safe height.</p>
        )}
      </div>
    </section>
  )
}
