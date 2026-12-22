import { useEffect, useState } from 'react'
import { fmtDuration } from '../cam/opTime'
import { AlertTriangle, Info, CheckCircle2, Loader2, X } from 'lucide-react'
import { ICON } from '../theme'
import { rigidityInfo } from '../rigidity'
import { useProjectStore } from '../store/projectStore'
import { useUIStore } from '../store/uiStore'
import type { ExportPreflight } from '../cam/exportPreflight'
import { fmtLen, fmtFeed, useWorkpieceStore } from '../store/workpieceStore'

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-0.5">
      <span className="text-tertiary">{label}</span>
      <span className="text-primary text-right font-mono">{value}</span>
    </div>
  )
}

/** What the dialog shows while the review is worked out (TopBar): open at once, so the click
 *  is seen to have landed. The check runs on this thread, so Cancel is read once it ends. */
export function ExportPreflightChecking({ onCancel }: { onCancel: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCancel() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onCancel}>
      <div className="bg-panel rounded-lg shadow-2xl border border-subtle w-[460px] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-subtle">
          <h2 className="text-base font-semibold text-primary">G-code review</h2>
          <button onClick={onCancel} className="text-secondary hover:text-primary transition-colors"><X size={18} /></button>
        </div>
        <div className="flex items-center gap-3 px-5 py-8 text-[13px] text-secondary" role="status" aria-live="polite">
          <Loader2 size={20} className="animate-spin text-primary flex-shrink-0" />
          <span>Checking the program — writing it, timing it and looking for rapids into stock. A big job takes a few seconds.</span>
        </div>
      </div>
    </div>
  )
}

// Pre-export summary + safety warnings. The user must acknowledge by pressing
// Export; Cancel aborts. (PRD REQ-184/185, 327, 335.)
export default function ExportPreflightDialog({
  report,
  onConfirm,
  onCancel,
}: {
  report: ExportPreflight
  onConfirm: (splitByTool: boolean, prefix: string) => void
  onCancel: () => void
}) {
  const { machine, job, warnings, units, stock } = report
  const ft = useWorkpieceStore((s) => s.feedTime)
  const machineName = useWorkpieceStore((s) => s.machineName)
  const ext = job.extents
  const rig = rigidityInfo(machine.rigidity)
  const RigIcon = rig.Icon
  const hasWarnings = warnings.length > 0
  const canSplit = job.tools.length > 1
  // In the order the bits are loaded, one the job comes back to listed again — so the list
  // reads as the split files do (A, B, C…). Several programs have no single order.
  const toolRows = job.toolSequence ?? job.tools
  // A program over several sheets of stock is ALWAYS written one file per sheet (each moved
  // to the machine origin — see cam/sheets); one file would cut sheet 2 off the board.
  const multiSheet = job.sheets > 1
  const projectName = useProjectStore((s) => s.name)
  const [splitByTool, setSplitByTool] = useState(false)
  // Only the split export names its own files: it writes a whole set into a folder the
  // directory picker can't name them in. A single-file export is named in the OS save
  // dialog instead, so it gets no field here.
  const [prefix, setPrefix] = useState(() => (projectName === 'Untitled Project' ? '' : projectName))

  // Esc closes the dialog. (Enter is intentionally not bound — Export should be a
  // deliberate click in a review dialog.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCancel() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onCancel}>
      <div
        className="bg-panel rounded-lg shadow-2xl border border-subtle w-[460px] max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-subtle flex-shrink-0">
          <h2 className="text-base font-semibold text-primary flex items-center gap-2.5">
            <RigIcon size={30} className={rig.color} />
            <span><span className={rig.color}>{machineName || rig.label}</span> · G-code review</span>
          </h2>
          <button onClick={onCancel} className="text-secondary hover:text-primary transition-colors">
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-5 py-4 flex flex-col gap-4 text-[13px]">
          {!report.hasToolpaths ? (
            <p className="text-warn">
              No visible, generated toolpaths to export. Create or show an operation first.
            </p>
          ) : (
            <>
              {/* Warnings, or an all-clear confirmation when there are none */}
              {hasWarnings ? (
                <div className="flex flex-col gap-2">
                  {warnings.map((w, i) => (
                    <div
                      key={i}
                      className={[
                        'flex items-start gap-2 rounded-md px-3 py-2',
                        w.level === 'warn'
                          ? 'bg-danger/10 text-danger border border-danger/30'
                          : 'bg-tint-warn-bg text-warn border border-warn/30',
                      ].join(' ')}
                    >
                      {w.level === 'warn' ? <AlertTriangle size={ICON.sm} className="mt-0.5 flex-shrink-0" /> : <Info size={ICON.sm} className="mt-0.5 flex-shrink-0" />}
                      <span className="leading-relaxed">{w.text}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-md px-3 py-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                  <CheckCircle2 size={ICON.sm} className="flex-shrink-0" />
                  <span>No issues found — safety checks passed.</span>
                </div>
              )}

              {/* Machine settings */}
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-secondary mb-1">Machine</h3>
                {/* Which machine this is for, and the post that decides what the file says:
                    each one click away from here. */}
                <div className="flex justify-between gap-4 py-0.5">
                  <span className="text-tertiary">Machine</span>
                  <button type="button" className="text-primary text-right font-mono underline decoration-dotted underline-offset-2 hover:text-tint-select-fg"
                    title="Open the machine profile"
                    onClick={() => { onCancel(); useUIStore.getState().setSheet('machine') }}>
                    {machineName ? `${machineName} · ${rig.label}` : rig.label}
                  </button>
                </div>
                <div className="flex justify-between gap-4 py-0.5">
                  <span className="text-tertiary">Post-processor</span>
                  <button type="button" className="text-primary text-right font-mono underline decoration-dotted underline-offset-2 hover:text-tint-select-fg"
                    title="Open the post-processor settings"
                    onClick={() => { onCancel(); useUIStore.getState().setSheet('post') }}>
                    {machine.profileName}
                  </button>
                </div>
                <Row label="Output units" value={machine.outputUnits === 'in' ? 'inch' : 'mm'} />
                <Row label="Work origin (XY)" value={machine.origin.replace(/-/g, ' ')} />
                <Row
                  label="Z origin"
                  value={machine.zOrigin === 'bottom'
                    ? `Bottom of stock — set Z0 at the spoilboard/table surface`
                    : `Top of stock — set Z0 at the top surface`}
                />
                <Row label="Safe height" value={fmtLen(machine.safeHeightMM, units, 1)} />
                <Row label="Max feed" value={fmtFeed(machine.maxFeedMmMin, units, ft)} />
                <Row label="Spindle range" value={`${machine.minSpindleRpm}–${machine.maxSpindleRpm} RPM`} />
                <Row label="Auto feeds & speeds" value={machine.autoFeed ? 'On' : 'Off'} />
              </section>

              {/* Stock */}
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-secondary mb-1">Stock</h3>
                <Row label="Size" value={`${fmtLen(stock.widthMM, units, 1)} × ${fmtLen(stock.heightMM, units, 1)}`} />
                <Row label="Thickness" value={fmtLen(stock.thicknessMM, units, 1)} />
              </section>

              {/* Job summary */}
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-secondary mb-1">Job</h3>
                <Row label="Operations" value={String(job.operationCount)} />
                <Row label="Estimated run time" value={fmtDuration(job.estimatedTimeS)} />
                {ext && <Row label="Deepest cut" value={fmtLen(job.deepestCutMM, units, 1)} />}
              </section>

              {/* Tools */}
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-secondary mb-1">
                  {toolRows.length > job.tools.length ? `Tools (${job.tools.length}) · loaded in this order` : `Tools (${job.tools.length})`}
                </h3>
                <div className="flex flex-col gap-0.5">
                  {toolRows.map((t, i) => (
                    <div key={i} className="flex justify-between gap-4 py-0.5">
                      <span className="text-primary">{i + 1}. {t.name}</span>
                      <span className="text-tertiary font-mono text-right">
                        {fmtLen(t.diameterMM, units, 1)} · {t.rpm} RPM
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <p className="text-[12px] text-secondary leading-relaxed border-t border-subtle pt-3">
                Simulation is not a substitute for a dry run. Verify the work origin, Z-zero, and tool before cutting.
              </p>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-2 px-5 py-3 border-t border-subtle flex-shrink-0">
          {multiSheet && (
            <p className="text-[13px] text-secondary">
              {job.tiled
                ? <>The board is cut in {job.sheets} tiles: one file per tile with toolpaths ({job.sheetsWithCuts}), each cut from the same machine spot{canSplit && splitByTool ? ', and one per tool change within it' : ''}.</>
                : <>The parts are on {job.sheets} sheets: one file per sheet with toolpaths ({job.sheetsWithCuts}), each cut from the sheet's own corner{canSplit && splitByTool ? ', and one per tool change within it' : ''}.</>}
            </p>
          )}
          {(multiSheet || (canSplit && splitByTool)) && (
            <div className="flex items-center gap-2">
              <label htmlFor="export-file-prefix" className="text-[13px] text-secondary whitespace-nowrap">File prefix</label>
              <input
                id="export-file-prefix"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="gcode"
                autoFocus
                className="flex-1 min-w-0 text-body bg-raised text-primary rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-tint-select-fg"
              />
              <span className="text-[12px] text-secondary font-mono whitespace-nowrap">{multiSheet ? '_sheet1' : ''}{canSplit && splitByTool ? '_A_tool' : ''}.gcode</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            {canSplit ? (
              <label className="flex items-center gap-2 text-[13px] text-secondary cursor-pointer" title="Write a separate, standalone file each time the tool changes, so you can change the tool and spindle speed by hand between files. Files are lettered in the order of the Toolpaths list; a tool the job comes back to gets another file.">
                <input
                  type="checkbox"
                  checked={splitByTool}
                  onChange={(e) => setSplitByTool(e.target.checked)}
                  className="accent-tint-select-fg"
                />
                Split into one file per tool change
              </label>
            ) : <span />}
            <div className="flex gap-2">
              <button
                onClick={onCancel}
                className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => onConfirm(canSplit && splitByTool, prefix)}
                disabled={!report.hasToolpaths}
                className="px-3 py-1.5 text-body rounded bg-inverse hover:bg-inverse disabled:opacity-40 disabled:cursor-not-allowed text-on-inverse transition-colors"
              >
                {multiSheet ? `Export ${job.sheetsWithCuts} ${job.tiled ? 'tile' : 'sheet'}${job.sheetsWithCuts === 1 ? '' : 's'}` : splitByTool && canSplit ? `Export ${toolRows.length} files` : hasWarnings ? 'Export anyway' : 'Export'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
