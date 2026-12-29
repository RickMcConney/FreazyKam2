import { useMemo, useState } from 'react'
import ToolLibrarySheet from '../ToolLibrary'
import { useUIStore } from '../../store/uiStore'
import { OP_TYPE_LABEL } from '../../design/OpTags'
import { useToolStore, folderOf, MY_TOOLS, type Tool } from '../../store/toolStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'

// A form's tool picker, in two halves.
//
// THE DROPDOWN IS SHORT ON PURPOSE: My Tools — the user's own rack, what nearly every pick
// comes from — then the few catalogue bits used lately, then "Browse library…". A vendor
// catalogue is 80 bits, and as options of a native select it buried the user's own six.
// The current tool is always listed, wherever it is filed, or the select would show blank.
//
// BROWSE LIBRARY opens the Tool library sheet as a chooser: folders down the side, a search
// across all of them, and the numbers that tell two near-identical bits apart. Only the
// tools this form can cut with — the same `tools` the dropdown gets — can be picked.

const BROWSE = '\u0000browse'
const selectCls = 'w-full h-[1.875rem] bg-app border border-default rounded-md px-2.5 text-label text-primary focus:outline-none focus:border-strong disabled:opacity-60'

export function ToolPicker({ id, tools, value, onChange, none, emptyText, label, purpose }: {
  id?: string
  tools: Tool[]                                // the tools this form can use
  value: string
  onChange: (id: string) => void
  // "No tool" — or any other choice that is not a tool — listed ahead of the tools.
  none?: { value: string; label: string } | { value: string; label: string }[]
  emptyText?: string                           // shown, disabled, when there is no tool to pick
  label?: (t: Tool) => string
  purpose?: string                             // what the tool is for, in the library's title
}) {
  const units = useWorkpieceStore((s) => s.units)
  const recentIds = useToolStore((s) => s.recentToolIds)
  const noteToolUsed = useToolStore((s) => s.noteToolUsed)
  const [browsing, setBrowsing] = useState(false)
  // The open form's operation names what the tool is for, unless the caller says otherwise.
  const formType = useUIStore((s) => s.openFormId)
  const forWhat = purpose ?? (formType ? OP_TYPE_LABEL[formType] : undefined)
  const text = label ?? ((t: Tool) => `${t.name} (Ø${fmtLen(t.diameterMM, units)})`)

  const mine = tools.filter((t) => folderOf(t) === '')
  // Recent catalogue bits, newest first, then the current tool if it is not among them.
  const others = useMemo(() => {
    const byId = new Map(tools.map((t) => [t.id, t]))
    const list = recentIds.map((r) => byId.get(r)).filter((t): t is Tool => !!t && folderOf(t) !== '')
    const cur = byId.get(value)
    if (cur && folderOf(cur) !== '' && !list.includes(cur)) list.unshift(cur)
    return list
  }, [tools, recentIds, value])
  const canBrowse = tools.length > mine.length + others.length || tools.some((t) => folderOf(t) !== '')

  const pick = (id: string) => {
    onChange(id)
    if (tools.some((t) => t.id === id)) noteToolUsed(id)
  }

  return (
    <>
      <select id={id} value={value} disabled={tools.length === 0 && !none} className={selectCls}
        onChange={(e) => { if (e.target.value === BROWSE) setBrowsing(true); else pick(e.target.value) }}>
        {tools.length === 0 && !none && <option value="">{emptyText ?? 'No suitable tool — add one in the Tool Library'}</option>}
        {none && [none].flat().map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
        {others.length > 0 ? (<>
          {mine.length > 0 && (
            <optgroup label={MY_TOOLS}>{mine.map((t) => <option key={t.id} value={t.id}>{text(t)}</option>)}</optgroup>
          )}
          <optgroup label="Recent from other folders">
            {others.map((t) => <option key={t.id} value={t.id}>{text(t)} — {folderOf(t)}</option>)}
          </optgroup>
        </>) : mine.map((t) => <option key={t.id} value={t.id}>{text(t)}</option>)}
        {canBrowse && <option value={BROWSE}>Browse library…</option>}
      </select>
      <ToolLibrarySheet open={browsing} onClose={() => setBrowsing(false)} chooser={{ tools, value, onPick: pick, purpose: forWhat }} />
    </>
  )
}
