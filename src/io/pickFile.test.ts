import { describe, it, expect } from 'vitest'
import { acceptFor } from './pickFile'
import { stripExt } from './currentFile'

const on = (platform: string, maxTouchPoints: number, userAgent = '') => acceptFor('.fkam', { platform, maxTouchPoints, userAgent })

describe('files on a tablet', () => {
  it('the picker names no extensions there, as the system greys out the ones it does not know', () => {
    expect(on('MacIntel', 5)).toBe('')
    expect(on('iPad', 5)).toBe('')
    expect(on('Linux armv81', 5, 'Mozilla/5.0 (Linux; Android 10; K) Chrome/143')).toBe('')
    expect(on('Linux armv81', 5, 'Mozilla/5.0 (X11; Linux x86_64) Chrome/143')).toBe('')
  })
  it('it does on a computer, one with a touch screen too', () => {
    expect(on('MacIntel', 0)).toBe('.fkam')
    expect(on('Win32', 10)).toBe('.fkam')
    expect(on('Linux x86_64', 10)).toBe('.fkam')
  })
  it('a file it saved as .fkam.json is named without either', () => {
    expect(stripExt('Sign v1.2.fkam.json')).toBe('Sign v1.2')
    expect(stripExt('Sign v1.2.fkam')).toBe('Sign v1.2')
    expect(stripExt('Bits.fkset.json')).toBe('Bits')
    expect(stripExt('Bits.json')).toBe('Bits')
  })
})
