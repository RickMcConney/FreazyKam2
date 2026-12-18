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
import { TabsIcon, AlongPathIcon, FlutingIcon, WeldIcon } from './pathToolIcons'
import { Circle, CircleDot, Target, Layers, Star, SquaresUnite, SquareSquare, LayoutGrid, Blocks, VectorSquare, FlipHorizontal2, Columns3, Box, RefreshCw, PencilSparkles, Image as ImageIcon, CopyPlus } from 'lucide-react'
import { useUIStore } from '../store/uiStore'
import { SelectionKindsBar } from './machine/SelectionKindsBar'
import { helpAttr } from '../help/helpTopics'

// Exported for reuse (TimelinePanel chips use the same per-op icons as this menu)
export const InlayIcon = ({ size = 24 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 1h20a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-6v2H8V8H2a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1z" />
    <path d="M2 14h6v2h8v-2h6a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z" />
  </svg>
)

// ─── Operation type selector ──────────────────────────────────────────────────

type OpType = 'profile' | 'trochoidal' | 'fluting' | 'pocket' | 'drill' | 'surface' | 'vcarve' | 'photovcarve' | 'inlay' | 'profile3d' | 'boolean' | 'weld' | 'offset' | 'pattern' | 'nest' | 'tabs' | 'nodeedit' | 'trace' | 'along' | 'duplicate' | 'doublesided' | 'tiling'
type FormState = null | 'menu' | OpType

const opBtnCls = 'flex flex-col items-center gap-0.5 py-1.5 rounded text-body transition-colors border border-gray-400 dark:border-neutral-600 hover:bg-gray-100 dark:hover:bg-neutral-700'

function AddOperationMenu({ onSelect }: { onSelect: (t: OpType) => void }) {
  return (
    <div className="px-3 py-2 space-y-2 border-b border-gray-300 dark:border-neutral-700">
      <p className="text-label font-semibold text-gray-600 dark:text-neutral-400 uppercase tracking-wider">CAM Operations</p>
      <div className="grid grid-cols-3 gap-1">
        {([
          ['profile', 'Profile', 'Cut along path edge', <Circle size={ICON.md} />],
          ['trochoidal', 'Trochoidal', 'Looping cuts along path — reduces engagement, ideal for hard materials', <RefreshCw size={ICON.md} />],
          ['pocket', 'Pocket', 'Clear inside boundary', <Target size={ICON.md} />],
          ['drill', 'Drill', 'Peck or helical drill', <CircleDot size={ICON.md} />],
          ['surface', 'Surface', 'Flatten stock top', <Layers size={ICON.md} />],
          ['vcarve', 'V-Carve', 'V-bit depth-varying carve', <Star size={ICON.md} />],
          ['photovcarve', 'Photo V-Carve', 'Raster a photo as V-grooves — dark areas cut deeper', <ImageIcon size={ICON.md} />],
          ['inlay', 'Inlay', 'V-carved sloped walls with flat pocket bottom', <InlayIcon size={ICON.md} />],
          ['profile3d', '3D Profile', 'Carve an STL or a depth map image with a ball nose', <Box size={ICON.md} />],
          ['fluting', 'Fluting', 'Centreline carve along a path, its depth following a height profile you draw', <FlutingIcon size={ICON.md} />],
          ['doublesided', 'Double-Sided', 'Cut both faces of a board: dowel holes to flip it on, and a sheet for side B', <FlipHorizontal2 size={ICON.md} />],
          ['tiling', 'Tiling', 'Cut a board longer than the machine in tiles, sliding it along between them on dowel pins', <Columns3 size={ICON.md} />],
        ] as [OpType, string, string, React.ReactNode][]).map(([type, name, desc, icon]) => (
          <button key={type} {...helpAttr(type)} onClick={() => onSelect(type)} title={desc} className={opBtnCls}>
            <span style={{ color: OP_TYPE_COLORS[type] }}>{icon}</span>
            <span className="text-label text-gray-500 dark:text-neutral-400">{name}</span>
          </button>
        ))}
      </div>
      <p className="text-label font-semibold text-gray-600 dark:text-neutral-400 uppercase tracking-wider">Path Tools</p>
      <div className="grid grid-cols-3 gap-1">
        {([
          ['boolean', 'Boolean', 'Union, intersect, or subtract paths', <SquaresUnite size={ICON.md} />],
          ['weld', 'Weld', 'Join the ends of open paths into closed shapes', <WeldIcon size={ICON.md} />],
          ['offset', 'Offset', 'Inset or outset path by distance', <SquareSquare size={ICON.md} />],
          ['pattern', 'Pattern', 'Linear or circular array', <LayoutGrid size={ICON.md} />],
          ['nest', 'Nest', 'Arrange the selected paths on the stock so the least material is wasted', <Blocks size={ICON.md} />],
          ['tabs', 'Tabs', 'Add holding tabs to keep part from moving', <TabsIcon size={ICON.md} />],
          ['nodeedit', 'Corners', 'Apply corner treatments: round, chamfer, dogbone', <VectorSquare size={ICON.md} />],
          ['trace', 'Trace', 'Turn an imported picture into vector outlines', <PencilSparkles size={ICON.md} />],
          ['along', 'Along Path', 'Lay text along a path — round a circle, along a curve', <AlongPathIcon size={ICON.md} />],
          // The stamp (Ctrl/⌘+D): its form explains it and starts it — see DuplicateForm.
          ['duplicate', 'Duplicate', 'Copies of the selection follow the mouse — click to place each one (Ctrl/⌘+D)', <CopyPlus size={ICON.md} />],
        ] as [OpType, string, string, React.ReactNode][]).map(([type, name, desc, icon]) => (
          <button key={type} {...helpAttr(type)} onClick={() => onSelect(type)} title={desc} className={opBtnCls}>
            {/* WHAT IT LEAVES ON THE CANVAS: every path tool makes or changes ordinary
                paths, so it wears the path colour — except Tabs, which draws its tabs in
                its own. The toolpath row above follows the same rule. */}
            <span style={{ color: type === 'tabs' ? OP_TYPE_COLORS.tabs : PATH_COLOR }}>{icon}</span>
            <span className="text-label text-gray-500 dark:text-neutral-400">{name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ─── Main panel ───────────────────────────────────────────────────────────────

export default function MachinePanel({ fill = false }: { fill?: boolean }) {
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

  const openForm = (t: FormState) => { clearEditCtx(); startForm(t) }
  const closeForm = () => {
    clearEditCtx(); setActiveForm('menu'); setMachineFormActive(false)
    // Opened from the Toolpaths list: go back to it, not to the Draw menu.
    const ui = useUIStore.getState()
    if (ui.returnToToolpaths) { ui.setReturnToToolpaths(false); ui.setPathsView('toolpaths'); ui.setSidebarTab('paths') }
  }

  return (
    <div className={fill ? 'flex-1 overflow-y-auto' : ''}>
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
