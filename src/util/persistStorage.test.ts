import { describe, it, expect, vi } from 'vitest'
import { askToKeepStorage } from './persistStorage'

const browser = (kept: boolean, gives: boolean) => ({ persisted: vi.fn(async () => kept), persist: vi.fn(async () => gives) })

describe('asking the browser to keep what is stored', () => {
  it('asks, and takes no for an answer', async () => {
    expect(await askToKeepStorage(browser(false, true), false)).toBe(true)
    expect(await askToKeepStorage(browser(false, false), false)).toBe(false)
  })
  it('does not ask twice, nor where the user would get the question', async () => {
    const has = browser(true, true), firefox = browser(false, true)
    expect(await askToKeepStorage(has, false)).toBe(true)
    expect(await askToKeepStorage(firefox, true)).toBe(false)
    expect(has.persist).not.toHaveBeenCalled()
    expect(firefox.persist).not.toHaveBeenCalled()
  })
  it('does without where the browser cannot, or fails', async () => {
    expect(await askToKeepStorage({} as StorageManager, false)).toBe(false)
    expect(await askToKeepStorage({ persisted: async () => { throw new Error('no') }, persist: async () => true }, false)).toBe(false)
  })
})
