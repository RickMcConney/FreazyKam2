import { describe, expect, it } from 'vitest'
import { canvasCursor, PLACE_CURSOR, RESIZE_CURSOR, ROTATE_CURSOR, type CursorState } from './cursors'

const idle: CursorState = {
  mode: { type: 'idle' }, spaceHeld: false, hover: null, overObject: false,
  activeTool: 'select', nodeEdit: false, shapeToolOn: false,
}
const at = (s: Partial<CursorState>) => canvasCursor({ ...idle, ...s })

describe('canvasCursor', () => {
  it('shows the default arrow on empty canvas', () => {
    expect(at({})).toBe('default')
  })

  it('shows move over a part a drag would move', () => {
    expect(at({ overObject: true })).toBe('move')
  })

  it('shows the handle a layer reports, over a part as well', () => {
    expect(at({ hover: RESIZE_CURSOR.tl, overObject: true })).toBe('nwse-resize')
    expect(at({ hover: ROTATE_CURSOR })).toBe(ROTATE_CURSOR)
  })

  it('maps each handle to the axis it pulls along', () => {
    expect([RESIZE_CURSOR.tl, RESIZE_CURSOR.br]).toEqual(['nwse-resize', 'nwse-resize'])
    expect([RESIZE_CURSOR.tr, RESIZE_CURSOR.bl]).toEqual(['nesw-resize', 'nesw-resize'])
    expect([RESIZE_CURSOR.t, RESIZE_CURSOR.b]).toEqual(['ns-resize', 'ns-resize'])
    expect([RESIZE_CURSOR.l, RESIZE_CURSOR.r]).toEqual(['ew-resize', 'ew-resize'])
  })

  it('keeps the cursor of the gesture in flight, whatever the pointer passes over', () => {
    expect(at({ mode: { type: 'move' }, hover: RESIZE_CURSOR.t })).toBe('move')
    expect(at({ mode: { type: 'resize', handle: 'tr' } })).toBe('nesw-resize')
    expect(at({ mode: { type: 'rotate' }, hover: null })).toBe(ROTATE_CURSOR)
    expect(at({ mode: { type: 'dragbox' }, overObject: true })).toBe('crosshair')
  })

  it('shows an open hand while Space is held and a closed one while panning, in any tool', () => {
    expect(at({ spaceHeld: true, overObject: true })).toBe('grab')
    expect(at({ spaceHeld: true, activeTool: 'pen' })).toBe('grab')
    expect(at({ mode: { type: 'pan' }, spaceHeld: true })).toBe('grabbing')
    expect(at({ mode: { type: 'pan' }, activeTool: 'pen' })).toBe('grabbing')
  })

  it('keeps the tool cursors', () => {
    expect(at({ activeTool: 'pen' })).toBe('crosshair')
    expect(at({ activeTool: 'drill' })).toBe('crosshair')
    expect(at({ activeTool: 'rect', shapeToolOn: true, overObject: true })).toBe(PLACE_CURSOR)
    expect(at({ activeTool: 'measure' })).toBe('crosshair')
    expect(at({ nodeEdit: true, overObject: true })).toBe('default')
  })
})
