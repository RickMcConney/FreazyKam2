import { describe, it, expect, afterEach } from 'vitest'
import { singleGenerateArgs, type BatchSession } from './batchGenerate'
import { useToolpathStore, type AnyOperation } from '../../store/toolpathStore'

const session: BatchSession = { liveOpId: () => undefined, remember: () => {}, forget: () => {} }
const opened = { id: 'op1', name: 'Surface (6mm)', type: 'surface' } as unknown as AnyOperation

describe('singleGenerateArgs: the automatic name', () => {
  afterEach(() => useToolpathStore.setState({ operations: [] }))

  it('follows the settings while the op has no name of its own', () => {
    useToolpathStore.setState({ operations: [opened] })
    const a = singleGenerateArgs({ key: 'k', name: 'Surface (3mm)', settings: {}, editOp: opened }, session)
    expect(a.items[0].fields).toEqual({ name: 'Surface (3mm)' })
  })

  it('leaves a name typed after the form opened, which the form\'s copy of the op does not know', () => {
    useToolpathStore.setState({ operations: [{ ...opened, name: 'Table top', nameIsCustom: true }] })
    const a = singleGenerateArgs({ key: 'k', name: 'Surface (3mm)', settings: {}, editOp: opened }, session)
    expect(a.items[0].fields).toEqual({})
  })
})
