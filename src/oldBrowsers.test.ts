// The oldest browser the build is made for is Safari 15.4 (vite.config.ts, build.target). The build
// rewrites new syntax for it, except in a regular expression, which it leaves as it is; and it adds no
// function the browser lacks.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'

const sources = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(tsx?|js)$/.test(f) && !/\.test\.ts$/.test(f))

const code = (f: string) => readFileSync(`src/${f}`, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')
const using = (re: RegExp) => sources.filter((f) => re.test(code(f)))

describe('Safari 15.4 can read the app', () => {
  it('no regular expression looks behind: one stops the whole file from loading', () => {
    expect(sources.length).toBeGreaterThan(100)
    expect(using(/\(\?<[=!]/)).toEqual([])
  })
  it('nothing calls a function Safari has only from 16 or later', () => {
    expect(using(/\.(roundRect|createConicGradient|toSorted|toReversed|toSpliced|checkVisibility|showPopover)\(|(Object|Map)\.groupBy\(|\.withResolvers\(|Array\.fromAsync\(/)).toEqual([])
  })
})
