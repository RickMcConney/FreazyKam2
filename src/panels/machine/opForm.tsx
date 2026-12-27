// What every operation form does the same way: its fields and the tool they are seeded from, the
// batch of operations it edits, and its foot. Each form wrote these out for itself and the copies
// drifted (one kept a step-down typed for another cutter, one left behind the operations a changed
// grouping replaced). A form keeps what is its own: its settings, its fields and what it names an op.
import { useState } from 'react'
import { useToolStore, type Tool } from '../../store/toolStore'
import { useToolpathStore, batchOf, type AnyOperation, type PocketOperation, type VCarveOperation } from '../../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../../store/pathsStore'
import { seedStepDownMM } from '../../cam/feeds'
import { generateReason, type BatchItem, type FormGenerateArgs, type GenerateReason } from '../../ops/batchGenerate'
import { reviseBatch, reviseGroupBatch, halfKeyOf, staleGroupOps, type Half, type PathGroup } from '../../ops/reviseBatch'
import { clearingFirst } from '../../ops/operationsOrder'
import { useAllClickedOut } from './pathExclusion'
import { useSessionOps, useBatchGenerate, pathIndex, generateLabel, FormError, FormNotice, GenerateBtn } from './shared'

/** A step-down chosen for one cutter is not one for another (src/panels/CLAUDE.md). */
const seedStep = (t: Tool) => ({ stepDownMM: seedStepDownMM(t), stepDownManual: false })

/** A form's fields. `setTool` also reseeds what goes with the tool: the step-down, or what `reseed` says. */
export function useOpForm<F extends { toolId: string }>(init: () => F, reseed: (t: Tool, f: F) => object = seedStep) {
  const tools = useToolStore((s) => s.tools)
  const [form, setForm] = useState<F>(init)
  return {
    form, setForm,
    selectedTool: tools.find((t) => t.id === form.toolId),
    up: <K extends keyof F>(k: K, v: F[K]) => setForm((f) => ({ ...f, [k]: v })),
    setTool: (toolId: string) => {
      const t = tools.find((x) => x.id === toolId)
      if (t) setForm((f) => ({ ...f, toolId, ...reseed(t, f) }))
    },
  }
}

type FormKey<F> = string | ((form: F) => string[])

/**
 * The batch behind a form whose operations cut ONE path each. While one is open for editing, the
 * canvas selection is the set of paths it covers: shift-click one in, shift-click one out, and the
 * Regenerate click applies it. An empty selection means the user clicked away, not that the batch
 * should be emptied. See reviseBatch.
 */
export function usePathBatch<O extends Extract<AnyOperation, { pathId?: string }>, F extends object>(
  type: O['type'], formKey: FormKey<F>, editOp: O | undefined, selection: ImportedPath[],
) {
  const operations = useToolpathStore((s) => s.operations)
  const paths = usePathsStore((s) => s.paths)
  const { generating, errorMsg, generate } = useBatchGenerate<F>(type, formKey)
  const session = useSessionOps()
  // Editing covers every operation created by the same Generate click: profiling five selected
  // paths at once is one decision, so changing the depth afterwards is one edit.
  const batch = editOp ? (batchOf(editOp, operations) as O[]) : []
  const pairs = batch.flatMap((op) => {
    const path = op.pathId ? pathIndex(paths).get(op.pathId) : undefined
    return path ? [{ op, path }] : []
  })
  const emptied = useAllClickedOut(selection) && !!editOp
  const rev = reviseBatch(pairs, (e) => e.path, editOp ? selection : [], emptied)
  const selectedPaths = editOp ? [...rev.keep.map((e) => e.path), ...rev.add] : selection
  return {
    operations, generating, errorMsg, generate, session, batch, pairs, rev, selectedPaths,
    /** Every path clicked out in the list: nothing to cut until one is put back. */
    emptied,
    addedIds: new Set(rev.add.map((p) => p.id)),
    removed: rev.drop.map((e) => e.path),
    dropIds: rev.drop.map((e) => e.op.id),
    updating: !editOp && selectedPaths.length > 0 && selectedPaths.every((p) => session.liveOpId(p.id)),
    // The op a start height is asked about. What this form already made is about to be REPLACED by
    // the next Generate, so it must not count as a cut preceding itself: a lone 5 mm pocket would
    // read its own floor, and the Start row show Z −5 instead of the stock top.
    selfOpId: editOp?.id ?? session.firstLiveOpId(),
    /** Whose feeds the tool's box shows. */
    feedOp: editOp ?? session.madeOf(type, selectedPaths.map((p) => p.id)),
    /** One item per path, in cut order, on the operation already cutting it where there is one. */
    items: (item: (path: ImportedPath, op?: O) => BatchItem): BatchItem[] => (editOp
      ? [...rev.keep.map(({ op, path }) => item(path, op)), ...rev.add.map((path) => item(path))]
      : selectedPaths.map((path) => item(path))),
  }
}

/**
 * The same for a boundary with its islands, cut by one operation or by two HALVES (a pocket and its
 * finishing, a V-carve and its clearing). Which path is a boundary and which an island is not the
 * user's to say: the selection is re-read by the rule the first Generate used (`regroup`), so a path
 * shift-clicked inside an existing pocket becomes an island of it. See reviseGroupBatch.
 */
export function useGroupBatch<O extends PocketOperation | VCarveOperation, F extends object>(
  type: O['type'], editOp: O | undefined, selection: ImportedPath[],
  { regroup, force, isHalf, partnerOf, half }: {
    regroup: (paths: ImportedPath[]) => PathGroup[]
    /** The rule itself has changed, so an unchanged selection is read again too. */
    force?: boolean
    /** Is it the second half, which goes along with the one the form is about? */
    isHalf: (op: O) => boolean
    partnerOf: (op: O, operations: AnyOperation[]) => O | undefined
    /** What a second half is called in the session's keys, after its boundary. */
    half: Half
  },
) {
  const operations = useToolpathStore((s) => s.operations)
  const paths = usePathsStore((s) => s.paths)
  const { generating, errorMsg, generate } = useBatchGenerate<F>(type, type)
  const session = useSessionOps()
  const batch = editOp ? (batchOf(editOp, operations) as O[]).filter((op) => !isHalf(op)) : []
  const members = batch.flatMap((op) => {
    const boundary = pathIndex(paths).get(op.pathId)
    return boundary ? [{ op, boundary, islands: paths.filter((p) => op.islandIds.includes(p.id)) }] : []
  })
  const rev = reviseGroupBatch(members, editOp ? selection : [], regroup, { force, emptied: useAllClickedOut(selection) && !!editOp })
  const groups: (PathGroup & { op?: O })[] = editOp
    ? [...rev.keep.map((k) => ({ ...k.group, op: k.member.op })), ...rev.add]
    : regroup(selection)
  // What this session made of the paths STILL selected, and which of it the grouping no longer has.
  const { mine, stale } = staleGroupOps(editOp ? [] : session.liveEntries(), selection, groups)
  const halfKey = (boundaryId: string) => halfKeyOf(boundaryId, half)
  const companion = (op: O | undefined) => (op ? partnerOf(op, useToolpathStore.getState().operations) : undefined)
  return {
    operations, generating, errorMsg, session, rev, groups, halfKey, companion,
    // "Update" as soon as this session owns anything in the selection, not only when every current
    // boundary has an op: after a change of grouping, none of them do yet.
    updating: !editOp && groups.length > 0 && mine.length > 0,
    /** See usePathBatch. */
    selfOpId: editOp?.id ?? session.firstLiveOpId(),
    /** Whose feeds the tools' boxes show; its `companion` has the second tool's. */
    feedOp: editOp ?? (session.madeOf(type, selection.map((p) => p.id)) as O | undefined),
    /** The two paths fields. On every write, not only a revision: a kept boundary whose island set
     *  changed keeps its operation, and this is the only thing about it that moves. */
    fieldsOf: ({ boundary, islands }: PathGroup) => ({ pathId: boundary.id, islandIds: islands.map((p) => p.id) }),
    /** What goes: a boundary taken out of the batch with its other half, every other half once the
     *  second tool is off, and what this session made by a reading the grouping has left behind. */
    outgoing: (withHalves: boolean) => ({
      dropIds: [
        ...rev.drop.flatMap((m) => [m.op.id, ...(companion(m.op)?.id ? [companion(m.op)!.id] : [])]),
        ...(withHalves ? [] : groups.flatMap(({ op }) => companion(op)?.id ?? [])),
      ],
      replace: stale,
    }),
    /** Generate, with the halves the second tool's absence leaves over removed first (a new form;
     *  an edit drops them itself) and every clearing half ahead of every finishing one after. */
    generate: async (args: FormGenerateArgs, form: F, withHalves: boolean) => {
      const store = useToolpathStore.getState
      if (!editOp && !withHalves) {
        const keys = groups.map(({ boundary }) => halfKey(boundary.id))
        const left = keys.flatMap((k) => session.liveOpId(k) ?? [])
        if (left.length) { store().deleteOperations(left); session.forget(keys) }
      }
      await generate(args, form)
      if (!withHalves) return
      const ordered = clearingFirst(store().operations)
      if (ordered !== store().operations) store().reorderOperations(ordered)
    },
  }
}

/** The foot of an operation's form: what to know about this Generate, the button, and the paths it
 *  cuts, last, as they can be hundreds. `args` is what Generate would write, which is what decides
 *  whether the button has anything to do; `force` keeps it on regardless. */
export function OpFormFooter({ notices = [], errorMsg, list, disabled, generating, onGenerate, editing, updating, args, reason, force = false, title }: {
  notices?: (string | null)[]
  errorMsg: string | null
  /** The paths, as a BatchPathList or the form's own. */
  list?: React.ReactNode
  disabled: boolean
  generating: boolean
  onGenerate: (e: React.MouseEvent) => void
  editing: boolean
  updating: boolean
  args?: () => FormGenerateArgs | null
  /** The same, already worked out (a form of one operation). */
  reason?: GenerateReason
  force?: boolean
  title?: string
}) {
  return (
    <>
      {notices.map((msg, i) => <FormNotice key={i} msg={msg} />)}
      <FormError msg={errorMsg} />
      <GenerateBtn disabled={disabled || generating} generating={generating} onClick={onGenerate} title={title}
        label={generateLabel(editing, updating)} reason={force ? undefined : args ? generateReason(args()) : reason} />
      {list}
    </>
  )
}
