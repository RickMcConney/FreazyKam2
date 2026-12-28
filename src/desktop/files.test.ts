import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'module'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, lstatSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const { createFiles, filesIn, writeWhole } = createRequire(import.meta.url)('../../desktop/files.js')

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'fkam-files-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const make = () => { const onRecent = vi.fn(); return { onRecent, files: createFiles({ recentFile: join(dir, 'recent.json'), onRecent }) } }

describe('files on a command line', () => {
  it('takes FreazyKam files, as paths or as addresses, and nothing else', () => {
    expect(filesIn(['--dev', '.', 'a.fkam', '/x/B.FKSET', 'file:///home/me/my%20door.fkam', '--url=x.fkam', 'c.svg'], '/work'))
      .toEqual(['/work/a.fkam', '/x/B.FKSET', '/home/me/my door.fkam'])
  })
})

describe('writing a project', () => {
  it('replaces the file whole, leaving nothing beside it, and keeps its permissions', async () => {
    const f = join(dir, 'a.fkam'); writeFileSync(f, 'old'); chmodSync(f, 0o640)
    await writeWhole(f, 'new')
    expect(readFileSync(f, 'utf8')).toBe('new')
    expect(statSync(f).mode & 0o777).toBe(0o640)
    expect(readdirSync(dir)).toEqual(['a.fkam'])
  })
  it('writes through a link', async () => {
    mkdirSync(join(dir, 'real')); const real = join(dir, 'real', 'a.fkam'), link = join(dir, 'link.fkam')
    writeFileSync(real, 'old'); symlinkSync(real, link)
    await writeWhole(link, 'new')
    expect(readFileSync(real, 'utf8')).toBe('new')
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
  })
  it('says why it could not, and only writes where the user pointed', async () => {
    const { files } = make()
    const gone = files.choose(join(dir, 'no', 'such', 'a.fkam'))
    expect(await files.write(gone.id, 'x')).toBe('its folder is no longer there')
    await expect(files.write('/etc/hosts', 'x')).rejects.toThrow('not a file the user chose')
  })
})

describe('recent projects', () => {
  it('come newest first, once each, and survive a restart', async () => {
    const { files } = make()
    const [a, b] = ['a', 'b'].map((n) => files.choose(join(dir, `${n}.fkam`)))
    for (const f of [a, b, a]) await files.write(f.id, '{}')
    expect(make().files.recent()).toEqual([join(dir, 'a.fkam'), join(dir, 'b.fkam')])
  })
  it('lose a file that is gone', async () => {
    const { files } = make()
    const a = files.choose(join(dir, 'a.fkam')); await files.write(a.id, '{}'); rmSync(join(dir, 'a.fkam'))
    expect(await files.read(join(dir, 'a.fkam'))).toEqual({ name: 'a.fkam', error: 'it is no longer there' })
    expect(files.recent()).toEqual([])
  })
})
