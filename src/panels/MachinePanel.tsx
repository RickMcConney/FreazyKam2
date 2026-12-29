import { ProfileForm, TrochoidalForm, FlutingForm, PocketForm, DrillForm, VCarveForm, PhotoVCarveForm, InlayForm, Profile3dForm, RotaryCarveForm, SurfaceForm, BooleanForm, AlignForm, WeldForm, RevolveForm, OffsetForm, PatternForm, NestForm, TabsForm, NodeEditForm, TraceForm, AlongPathForm, DuplicateForm, DoubleSidedForm, TilingForm } from './machine'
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
import { useUIStore, markFormDirty } from '../store/uiStore'
import { SelectionKindsBar } from './machine/SelectionKindsBar'
import { helpAttr } from '../help/helpTopics'

type OpType = 'profile' | 'trochoidal' | 'fluting' | 'pocket' | 'drill' | 'surface' | 'vcarve' | 'photovcarve' | 'inlay' | 'profile3d' | 'rotary3d' | 'align' | 'boolean' | 'weld' | 'revolve' | 'offset' | 'pattern' | 'nest' | 'tabs' | 'nodeedit' | 'trace' | 'along' | 'duplicate' | 'doublesided' | 'tiling'
type FormState = null | 'menu' | OpType

// ─── Main panel ───────────────────────────────────────────────────────────────

/** The form host. In Design's panel it stays mounted (so the rail, Add toolpath and the lists
 *  can open a form through uiStore's requests) and shows nothing until a form is open. */
export default function MachinePanel() {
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

  // The operation being edited was deleted (from a list, by undo): put its form away. Not when a
  // Regenerate dropped it and asked, in the same breath, for the form on another of the batch.
  useEffect(() => {
    if (editOpId && !editOp && activeForm !== 'menu' && !requestEditOpId) { clearEditCtx(); setActiveForm('menu'); setMachineFormActive(false) }
  }, [editOpId, editOp]) // eslint-disable-line react-hooks/exhaustive-deps

  const closeForm = () => {
    clearEditCtx(); setActiveForm('menu'); setMachineFormActive(false)
  }

  if (activeForm === 'menu' || !activeForm) return null

  return (
    // Typing in a field, ticking a box or pressing a choice marks the form changed, so it is
    // not put away unasked (uiStore formMayClose). Applying it clears the mark (GenerateBtn).
    <div className="flex-1 min-h-0 flex flex-col"
      onChangeCapture={markFormDirty}
      onClickCapture={(e) => { if ((e.target as HTMLElement).closest('button[aria-pressed]')) markFormDirty() }}>
      {/* A drawing with many layers has a tall bar: it scrolls rather than push the form out. */}
      <div className="flex-shrink-0 max-h-[30vh] overflow-y-auto"><SelectionKindsBar /></div>
      {/* An open form explains its own operation in help mode. */}
      <div className="contents" {...helpAttr(activeForm)}>
      {activeForm === 'profile' ? (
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
      ) : activeForm === 'rotary3d' ? (
        <RotaryCarveForm key={editOpId ?? 'new'} onClose={closeForm} editOp={editOp?.type === 'rotary3d' ? editOp : undefined} />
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
      ) : activeForm === 'align' ? (
        <AlignForm onClose={closeForm} />
      ) : activeForm === 'weld' ? (
        <WeldForm onClose={closeForm} />
      ) : activeForm === 'revolve' ? (
        <RevolveForm onClose={closeForm} />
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
