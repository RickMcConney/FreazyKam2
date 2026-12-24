import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { pushLayer, layerOpen, modalOpen, dialogOpen } from './layers'

const off: (() => void)[] = []
const open = (kind: Parameters<typeof pushLayer>[0], close = vi.fn()) => { const o = pushLayer(kind, close); off.push(o); return { close, off: o } }
const press = (key: string) => { const e = Object.assign(new Event('keydown', { cancelable: true }), { key }); window.dispatchEvent(e); return e }

beforeEach(() => { vi.stubGlobal('window', new EventTarget()) })
afterEach(() => { off.splice(0).forEach((o) => o()); vi.unstubAllGlobals() })

describe('what is open over the app', () => {
  it('one Esc closes the top layer only, then the one under it', () => {
    const sheet = open('sheet'), dialog = open('dialog')
    press('Escape')
    expect(dialog.close).toHaveBeenCalledTimes(1)
    expect(sheet.close).not.toHaveBeenCalled()
    dialog.off()
    press('Escape')
    expect(sheet.close).toHaveBeenCalledTimes(1)
  })

  it('Esc with something open never reaches the handlers behind it', () => {
    open('dialog')
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    press('Escape')
    expect(behind).not.toHaveBeenCalled()
    press('a')
    expect(behind).toHaveBeenCalledTimes(1)
  })

  it('a handler listening before the layer opened still has first say on Esc (the machine stop)', () => {
    const stop = vi.fn((e: Event) => e.stopImmediatePropagation())
    window.addEventListener('keydown', stop, true)
    const dialog = open('dialog')
    press('Escape')
    expect(stop).toHaveBeenCalled()
    expect(dialog.close).not.toHaveBeenCalled()
  })

  // (That it still holds after an earlier dialog has come and gone is checked in a real browser,
  // scripts/dialog-keys-check.mjs: Node's EventTarget gives a re-added listener its old place.)

  it('a popover takes Esc but does not count as covering the workspace; a sheet is not a dialog', () => {
    expect(layerOpen()).toBe(false)
    const pop = open('popover')
    expect([layerOpen(), modalOpen(), dialogOpen()]).toEqual([true, false, false])
    pop.off()
    const sheet = open('sheet')
    expect([layerOpen(), modalOpen(), dialogOpen()]).toEqual([true, true, false])
    sheet.off()
    open('dialog')
    expect([layerOpen(), modalOpen(), dialogOpen()]).toEqual([true, true, true])
  })

  it('layers closed out of order leave the others standing', () => {
    const sheet = open('sheet'), dialog = open('dialog')
    sheet.off(); sheet.off()
    press('Escape')
    expect(dialog.close).toHaveBeenCalledTimes(1)
    dialog.off()
    expect(layerOpen()).toBe(false)
  })
})
