import { ProfileForm, TrochoidalForm, FlutingForm, PocketForm, DrillForm, VCarveForm, PhotoVCarveForm, InlayForm, Profile3dForm, SurfaceForm, BooleanForm, WeldForm, OffsetForm, PatternForm, NestForm, TabsForm, NodeEditForm, TraceForm, AlongPathForm, DuplicateForm, DoubleSidedForm, TilingForm } from './machine'
import { useShallow } from 'zustand/react/shallow'
import { useState, useEffect } from 'react'
import { useToolpathStore, formOpOf } from '../store/toolpathStore'
import { usePathsStore } from '../store/pathsStore'
import type { BooleanEditCtx } from './machine/BooleanForm'
import type { OffsetEditCtx } from './machine/OffsetForm'
import type { PatternEditCtx } from './machine/PatternForm'
import type { NestEditCtx } from './machine/NestForm'
import type { TraceEditCtx } from './machine/TraceForm'
import type { AlongEditCtx } from './machine/AlongPathForm'
import { OP_TYPE_COLORS, PATH_COLOR } from '../colors'
import { ICON } from '../theme'
import { OP_ICONS, PATH_TOOL_ICONS } from '../icons/registry'
import { useUIStore } from '../store/uiStore'
import { SelectionKindsBar } from './machine/SelectionKindsBar'
import { helpAttr } from '../help/helpTopics'

export { InlayIcon } from '../icons/registry'

// ─── Operation type selector ──────────────────────────────────────────────────

const OpIcon = ({ type }: { type: string }) => { const I = OP_ICONS[type]; return <I size={ICON.md} /> }
const ToolIcon = ({ type }: { type: string }) => { const I = PATH_TOOL_ICONS[type]; return <I size={ICON.md} /> }

type OpType = 'profile' | 'trochoidal' | 'fluting' | 'pocket' | 'drill' | 'surface' | 'vcarve' | 'photovcarve' | 'inlay' | 'profile3d' | 'boolean' | 'weld' | 'offset' | 'pattern' | 'nest' | 'tabs' | 'nodeedit' | 'trace' | 'along' | 'duplicate' | 'doublesided' | 'tiling'
type FormState = null | 'menu' | OpType

const opBtnCls = 'flex flex-col items-center gap-0.5 py-1.5 rounded text-body transition-colors border border-strong hover:bg-hover'

function AddOperationMenu({ onSelect }: { onSelect: (t: OpType) => void }) {
  return (
    <div className="px-3 py-2 space-y-2 border-b border-default">
      <p className="text-label font-semibold text-secondary uppercase tracking-wider">CAM Operations</p>
      <div className="grid grid-cols-3 gap-1">
        {([
          ['profile', 'Profile', 'Cut along path edge', <OpIcon type='profile' />],
          ['trochoidal', 'Trochoidal', 'Looping cuts along path — reduces engagement, ideal for hard materials', <OpIcon type='trochoidal' />],
          ['pocket', 'Pocket', 'Clear inside boundary', <OpIcon type='pocket' />],
          ['drill', 'Drill', 'Peck or helical drill', <OpIcon type='drill' />],
          ['surface', 'Surface', 'Flatten stock top', <OpIcon type='surface' />],
          ['vcarve', 'V-Carve', 'V-bit depth-varying carve', <OpIcon type='vcarve' />],
          ['photovcarve', 'Photo V-Carve', 'Raster a photo as V-grooves — dark areas cut deeper', <OpIcon type='photovcarve' />],
          ['inlay', 'Inlay', 'V-carved sloped walls with flat pocket bottom', <OpIcon type='inlay' />],
          ['profile3d', '3D Profile', 'Carve an STL or a depth map image with a ball nose', <OpIcon type='profile3d' />],
          ['fluting', 'Fluting', 'Centreline carve along a path, its depth following a height profile you draw', <OpIcon type='fluting' />],
          ['doublesided', 'Double-Sided', 'Cut both faces of a board: dowel holes to flip it on, and a sheet for side B', <OpIcon type='doublesided' />],
          ['tiling', 'Tiling', 'Cut a board longer than the machine in tiles, sliding it along between them on dowel pins', <OpIcon type='tiling' />],
        ] as [OpType, string, string, React.ReactNode][]).map(([type, name, desc, icon]) => (
          <button key={type} {...helpAttr(type)} onClick={() => onSelect(type)} title={desc} className={opBtnCls}>
            <span style={{ color: OP_TYPE_COLORS[type] }}>{icon}</span>
            <span className="text-label text-tertiary">{name}</span>
          </button>
        ))}
      </div>
      <p className="text-label font-semibold text-secondary uppercase tracking-wider">Path Tools</p>
      <div className="grid grid-cols-3 gap-1">
        {([
          ['boolean', 'Boolean', 'Union, intersect, or subtract paths', <ToolIcon type='boolean' />],
          ['weld', 'Weld', 'Join the ends of open paths into closed shapes', <ToolIcon type='weld' />],
          ['offset', 'Offset', 'Inset or outset path by distance', <ToolIcon type='offset' />],
          ['pattern', 'Pattern', 'Linear or circular array', <ToolIcon type='pattern' />],
          ['nest', 'Nest', 'Arrange the selected paths on the stock so the least material is wasted', <ToolIcon type='nest' />],
          ['tabs', 'Tabs', 'Add holding tabs to keep part from moving', <ToolIcon type='tabs' />],
          ['nodeedit', 'Corners', 'Apply corner treatments: round, chamfer, dogbone', <ToolIcon type='nodeedit' />],
          ['trace', 'Trace', 'Turn an imported picture into vector outlines', <ToolIcon type='trace' />],
          ['along', 'Along Path', 'Lay text along a path — round a circle, along a curve', <ToolIcon type='along' />],
          // The stamp (Ctrl/⌘+D): its form explains it and starts it — see DuplicateForm.
          ['duplicate', 'Duplicate', 'Copies of the selection follow the mouse — click to place each one (Ctrl/⌘+D)', <ToolIcon type='duplicate' />],
        ] as [OpType, string, string, React.ReactNode][]).map(([type, name, desc, icon]) => (
          <button key={type} {...helpAttr(type)} onClick={() => onSelect(type)} title={desc} className={opBtnCls}>
            {/* WHAT IT LEAVES ON THE CANVAS: every path tool makes or changes ordinary
                paths, so it wears the path colour — except Tabs, which draws its tabs in
                its own. The toolpath row above follows the same rule. */}
            <span style={{ color: type === 'tabs' ? OP_TYPE_COLORS.tabs : PATH_COLOR }}>{icon}</span>
            <span className="text-label text-tertiary">{name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ─── Main panel ───────────────────────────────────────────────────────────────

/** The form host. In the inspector it stays mounted (so the rail, Add toolpath and the lists can
 *  open a form through uiStore's requests) and shows nothing until a form is open: the menu
 *  it used to show is the tool rail and the inspector's Add toolpath now (`menu={false}`). */
const markFormDirty = () => { if (!useUIStore.getState().formDirty) useUIStore.setState({ formDirty: true }) }

export default function MachinePanel({ fill = false, menu = true }: { fill?: boolean; menu?: boolean }) {
  const { machineFormActive, setMachineFormActive, setActiveTool, setTabsFormActive } = useUIStore(useShallow((s) => ({ machineFormActive: s.machineFormActive, setMachineFormActive: s.setMachineFormActive, setActiveTool: s.setActiveTool, setTabsFormActive: s.setTabsFormActive })))
  const [activeForm, setActiveForm] = useState<FormState>('menu')
  // Editing an EXISTING operation in this panel (timeline op-chip click):
  // the matching form opens with editOp so its parameters can be amended.
  const [editOpId, setEditOpId] = useState<string | null>(null)
  const editOp = useToolpathStore((s) => s.operations.find((o) => o.id === editOpId)) ?? null
  // Editing an EXISTING generator chip (boolean/offset/pattern): the form
  // opens with the event's inputs and amends the chip on apply.
  const [editBool, setEditBool] = useState<BooleanEditCtx | null>(null)
  const [editOffset, setEditOffset] = useState<OffsetEditCtx | null>(null)
  const [editPattern, setEditPattern] = useState<PatternEditCtx | null>(null)
  const [editFill, setEditFill] = useState<NestEditCtx | null>(null)
  const [editTrace, setEditTrace] = useState<TraceEditCtx | null>(null)
  const [editAlong, setEditAlong] = useState<AlongEditCtx | null>(null)
  const clearEditCtx = () => { setEditOpId(null); setEditBool(null); setEditOffset(null); setEditPattern(null); setEditFill(null); setEditTrace(null); setEditAlong(null) }

  useEffect(() => () => { setMachineFormActive(false); setTabsFormActive(false) }, [setMachineFormActive, setTabsFormActive])
  useEffect(() => { setTabsFormActive(activeForm === 'tabs') }, [activeForm, setTabsFormActive])
  useEffect(() => { useUIStore.setState({ openFormId: activeForm === 'menu' || !activeForm ? null : activeForm }) }, [activeForm])
  useEffect(() => { useUIStore.setState({ editOpId: activeForm && activeForm !== 'menu' && editOp ? editOp.id : null }) }, [activeForm, editOp?.id])
  useEffect(() => { if (!machineFormActive) { setActiveForm('menu'); clearEditCtx() } }, [machineFormActive]) // eslint-disable-line react-hooks/exhaustive-deps

  const startForm = (t: FormState) => {
    setActiveForm(t)
    setMachineFormActive(true)
    setActiveTool('select')
  }

  // Consume "open this op's edit form" requests (timeline op-chip clicks)
  const requestEditOpId = useUIStore((s) => s.requestEditOpId)
  useEffect(() => {
    if (!requestEditOpId) return
    useUIStore.getState().setRequestEditOpId(null)
    useUIStore.setState({ formOrigin: null })
    const { operations } = useToolpathStore.getState()
    const clicked = operations.find((o) => o.id === requestEditOpId)
    const op = clicked && formOpOf(clicked, operations)
    if (!op || op.type === 'gcode') return // imported G-code has no editable form
    clearEditCtx()
    setEditOpId(op.id)
    startForm(op.type as FormState)
  }, [requestEditOpId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Consume "edit this generated path" requests (boolean/offset/pattern chips).
  // Everything the form needs is on the object, so this is a lookup rather than
  // a search through the log — and it cannot come up empty for a path that is
  // still in the document.
  const requestEditPathId = useUIStore((s) => s.requestEditPathId)
  useEffect(() => {
    if (!requestEditPathId) return
    useUIStore.getState().setRequestEditPathId(null)
    useUIStore.setState({ formOrigin: null })
    const def = usePathsStore.getState().paths.find((p) => p.id === requestEditPathId)?.definition
    if (!def) return
    clearEditCtx()
    if (def.kind === 'boolean') {
      setEditBool({ resultId: requestEditPathId })
      startForm('boolean')
    } else if (def.kind === 'offset') {
      setEditOffset({ defId: def.id })
      startForm('offset')
    } else if (def.kind === 'pattern') {
      setEditPattern({ defId: def.id })
      startForm('pattern')
    } else if (def.kind === 'fill') {
      setEditFill({ defId: def.id })
      startForm('nest')
    } else if (def.kind === 'trace') {
      setEditTrace({ defId: def.id })
      startForm('trace')
    } else if (def.kind === 'along') {
      setEditAlong({ pathId: requestEditPathId })
      startForm('along')
    }
  }, [requestEditPathId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Consume "open this form" requests (timeline tabs/corner chips — the chip
  // click already selected the relevant path; these forms edit the selection)
  const requestMachineForm = useUIStore((s) => s.requestMachineForm)
  useEffect(() => {
    if (!requestMachineForm) return
    useUIStore.getState().setRequestMachineForm(null)
    clearEditCtx()
    startForm(requestMachineForm as FormState)
  }, [requestMachineForm]) // eslint-disable-line react-hooks/exhaustive-deps

  // The operation being edited was deleted (from a list, by undo): put its form away.
  useEffect(() => {
    if (editOpId && !editOp && activeForm !== 'menu') { clearEditCtx(); setActiveForm('menu'); setMachineFormActive(false) }
  }, [editOpId, editOp]) // eslint-disable-line react-hooks/exhaustive-deps

  const openForm = (t: FormState) => { clearEditCtx(); startForm(t) }
  const closeForm = () => {
    clearEditCtx(); setActiveForm('menu'); setMachineFormActive(false)
  }

  if (!menu && activeForm === 'menu') return null

  return (
    // Typing in a field, ticking a box or pressing a choice marks the form changed, so it is
    // not put away unasked (uiStore formMayClose). Applying it clears the mark (GenerateBtn).
    <div className={fill ? 'flex-1 overflow-y-auto' : ''}
      onChangeCapture={markFormDirty}
      onClickCapture={(e) => { if ((e.target as HTMLElement).closest('button[aria-pressed]')) markFormDirty() }}>
      <SelectionKindsBar />
      {/* An open form explains its own operation in help mode; the menu, the Draw tab. */}
      <div className="contents" {...helpAttr(activeForm && activeForm !== 'menu' ? activeForm : 'draw-tab')}>
      {activeForm === 'menu' ? (
        <AddOperationMenu onSelect={openForm} />
      ) : activeForm === 'profile' ? (
        <ProfileForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'profile' ? editOp : undefined} />
      ) : activeForm === 'trochoidal' ? (
        <TrochoidalForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'trochoidal' ? editOp : undefined} />
      ) : activeForm === 'fluting' ? (
        <FlutingForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'fluting' ? editOp : undefined} />
      ) : activeForm === 'pocket' ? (
        <PocketForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'pocket' ? editOp : undefined} />
      ) : activeForm === 'drill' ? (
        <DrillForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'drill' ? editOp : undefined} />
      ) : activeForm === 'profile3d' ? (
        <Profile3dForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'profile3d' ? editOp : undefined} />
      ) : activeForm === 'surface' ? (
        <SurfaceForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'surface' ? editOp : undefined} />
      ) : activeForm === 'vcarve' ? (
        <VCarveForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'vcarve' ? editOp : undefined} />
      ) : activeForm === 'photovcarve' ? (
        <PhotoVCarveForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'photovcarve' ? editOp : undefined} />
      ) : activeForm === 'inlay' ? (
        <InlayForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'inlay' ? editOp : undefined} />
      ) : activeForm === 'boolean' ? (
        <BooleanForm key={editBool?.resultId ?? 'new'} onClose={closeForm} editCtx={editBool ?? undefined} />
      ) : activeForm === 'weld' ? (
        <WeldForm onClose={closeForm} />
      ) : activeForm === 'offset' ? (
        <OffsetForm key={editOffset?.defId ?? 'new'} onClose={closeForm} editCtx={editOffset ?? undefined} />
      ) : activeForm === 'pattern' ? (
        <PatternForm key={editPattern?.defId ?? 'new'} onClose={closeForm} editCtx={editPattern ?? undefined} />
      ) : activeForm === 'nest' ? (
        <NestForm key={editFill?.defId ?? 'new'} onClose={closeForm} editCtx={editFill ?? undefined} />
      ) : activeForm === 'trace' ? (
        <TraceForm key={editTrace?.defId ?? 'new'} onClose={closeForm} editCtx={editTrace ?? undefined} />
      ) : activeForm === 'along' ? (
        <AlongPathForm key={editAlong?.pathId ?? 'new'} onClose={closeForm} editCtx={editAlong ?? undefined} />
      ) : activeForm === 'duplicate' ? (
        <DuplicateForm onClose={closeForm} />
      ) : activeForm === 'tabs' ? (
        <TabsForm onClose={closeForm} />
      ) : activeForm === 'nodeedit' ? (
        <NodeEditForm onClose={closeForm} />
      ) : activeForm === 'doublesided' ? (
        <DoubleSidedForm onClose={closeForm} />
      ) : activeForm === 'tiling' ? (
        <TilingForm onClose={closeForm} />
      ) : null}
      </div>
    </div>
  )
}
