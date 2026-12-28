import { useMemo } from 'react'
import { macroLines } from '../machine/machineStore'
import { useUIStore } from '../store/uiStore'
import { applySettings, libraryPlan, planMacroMerge, planSummary, type LibrarySection } from '../io/settingsFile'
import type { SettingsFile } from '../io/settingsMerge'
import { Modal } from '../ui'

// The check before a tool set, post-processors, materials, spindles, macros or machines come in from their own tab: what the
// import WOULD add, worked out by the same merge it then runs, with OK and Cancel. A
// re-import that would add nothing says so and offers only Close — the "two of each
// tool" surprise is exactly what this is here to catch before it lands.
const NOUN: Record<LibrarySection, string> = { tools: 'tool', postProcessors: 'post-processor', materials: 'material', spindles: 'spindle', macros: 'macro', machines: 'machine' }

export default function ImportPreviewDialog({ file, sectionKey, onClose }: {
  file: SettingsFile
  sectionKey: LibrarySection
  onClose: () => void
}) {
  const plan = useMemo(() => libraryPlan(file, sectionKey), [file, sectionKey])
  const noun = NOUN[sectionKey]
  const plural = (n: number) => `${n} ${noun}${n === 1 ? '' : 's'}`
  const adds = plan.added.length + plan.copied.length
  // Materials only: built-ins the file edits are not new to the user, so they are listed apart.
  const edited = 'edited' in plan ? plan.edited : []
  const left = [...edited]
  const fresh = plan.added.filter((n) => { const i = left.indexOf(n); if (i < 0) return true; left.splice(i, 1); return false })

  // A macro moves the machine, so what each one would send is there to read before it comes in.
  const sends = useMemo(() => new Map(sectionKey === 'macros'
    ? planMacroMerge(file.sections.macros).list.map((m) => [m.name, macroLines(m.gcode).join('\n')]) : []), [file, sectionKey])

  const alongside = useMemo(() => sectionKey !== 'machines' ? [] : (['spindles', 'postProcessors'] as const)
    .flatMap((k) => { const p = libraryPlan(file, k); return [...p.added, ...p.copied] }), [file, sectionKey])

  const doImport = () => {
    // A machine's own spindle and post-processor go first, for it to find them.
    const line = applySettings(file, sectionKey === 'machines' ? ['postProcessors', 'spindles', 'machines'] : [sectionKey]).pop()
    useUIStore.getState().showStatus(line ? `Imported — ${line}.` : 'Nothing imported.', 'info')
    onClose()
  }

  const list = (names: string[]) => (
    <ul className={`mt-1 mb-2 ml-4 list-disc text-secondary overflow-y-auto ${sends.size ? 'max-h-64' : 'max-h-32'}`}>
      {names.map((n) => (
        <li key={n}>
          {n}
          {sends.has(n) && <pre className="mt-0.5 mb-1.5 font-mono text-xs text-tertiary whitespace-pre-wrap break-words">{sends.get(n)}</pre>}
        </li>
      ))}
    </ul>
  )

  return (
    <Modal label="Import" onClose={onClose} className="w-[420px] flex flex-col">
        <div className="px-5 py-3 border-b border-subtle">
          <h2 className="text-base font-semibold text-primary">
            {adds ? `Import ${plural(adds)}?` : `Nothing new to import`}
          </h2>
        </div>

        <div className="px-5 py-4 text-body text-secondary">
          {fresh.length > 0 && (<>
            <p>About to add <span className="font-medium text-primary">{plural(fresh.length)}</span> you don't have:</p>
            {list(fresh)}
          </>)}
          {edited.length > 0 && (<>
            <p>New numbers for <span className="font-medium text-primary">{plural(edited.length)}</span> FreazyKam comes with, which you have not edited — Restore default puts {edited.length === 1 ? 'it' : 'them'} back:</p>
            {list(edited)}
          </>)}
          {plan.copied.length > 0 && (<>
            <p><span className="font-medium text-primary">{plural(plan.copied.length)}</span> share a name with one of yours but differ, so {plan.copied.length === 1 ? 'it comes' : 'they come'} in beside {plan.copied.length === 1 ? 'it' : 'them'} as a copy — yours {plan.copied.length === 1 ? 'is' : 'are'} not changed:</p>
            {list(plan.copied)}
          </>)}
          {adds > 0 && alongside.length > 0 && (<>
            <p>What they run on that you don't have comes with them:</p>
            {list(alongside)}
          </>)}
          {plan.same > 0 && (
            <p className="mt-1">{plural(plan.same)} in the file {plan.same === 1 ? 'is' : 'are'} already in yours exactly, and will be skipped.</p>
          )}
          {!adds && !plan.same && <p>The file has no usable {noun}s in it.</p>}
          {adds > 0 && <p className="mt-2 text-xs">({planSummary(plan)})</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-subtle">
          <button onClick={onClose} autoFocus={!adds}
            className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors">
            {adds ? 'Cancel' : 'Close'}
          </button>
          {adds > 0 && (
            <button onClick={doImport} autoFocus
              className="px-3 py-1.5 text-body rounded bg-inverse hover:bg-inverse text-on-inverse transition-colors">
              OK
            </button>
          )}
        </div>
    </Modal>
  )
}
