// Projects and settings files on disk: the dialogs, reading, writing, and the recent projects.
//
// THE PAGE NEVER NAMES A PATH. It gets an id for a file the user chose (a dialog, a double-click,
// the recent list) and can write only to those. The page comes from the internet, so a path
// it could make up would be every file of the user's.

const crypto = require('crypto')
const fs = require('fs')
const fsp = require('fs/promises')
const path = require('path')
const { fileURLToPath } = require('url')

const OPENS = /\.(fkam|fkset)$/i
const MAX_RECENT = 10

/** The files in a command line. Linux desktops hand them over as file:// addresses. */
function filesIn(argv, cwd) {
  return argv.flatMap((a) => {
    if (a.startsWith('-') || !OPENS.test(a)) return []
    if (/^file:/i.test(a)) { try { return [fileURLToPath(a)] } catch { return [] } }
    return [path.resolve(cwd, a)]
  })
}

/**
 * Write the whole file or leave the old one alone: into a new file beside it, then swapped in.
 * Where no file may be made beside it (a folder that is read-only but for this file), straight in.
 */
async function writeWhole(file, text) {
  const target = await fsp.realpath(file).catch(() => file) // a link stays a link
  const mode = await fsp.stat(target).then((s) => s.mode, () => undefined)
  const beside = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  try {
    const h = await fsp.open(beside, 'wx', mode)
    try { await h.writeFile(text); await h.sync() } finally { await h.close() }
    await fsp.rename(beside, target)
  } catch (e) {
    await fsp.rm(beside, { force: true }).catch(() => {})
    if (mode === undefined || !['EACCES', 'EPERM'].includes(e.code)) throw e
    await fsp.writeFile(target, text)
  }
}

const REASONS = { ENOENT: 'it is no longer there', EACCES: 'this computer does not allow it', EPERM: 'this computer does not allow it', ENOSPC: 'the disk is full', EROFS: 'the disk is read-only' }
const reason = (e) => REASONS[e.code] ?? e.message

/** `recentFile`: where the recent list is kept. `onRecent`: it changed. */
function createFiles({ recentFile, onRecent }) {
  const known = new Map() // id -> path
  const idOf = (file) => {
    for (const [id, p] of known) if (p === file) return id
    const id = crypto.randomUUID()
    known.set(id, file)
    return id
  }
  const pathOf = (id) => {
    const p = known.get(id)
    if (!p) throw new Error('not a file the user chose')
    return p
  }

  let recent = []
  try { recent = JSON.parse(fs.readFileSync(recentFile, 'utf8')).filter((p) => typeof p === 'string').slice(0, MAX_RECENT) } catch { /* none yet */ }
  const setRecent = (list) => {
    recent = list.slice(0, MAX_RECENT)
    try { fs.writeFileSync(recentFile, JSON.stringify(recent)) } catch { /* a convenience */ }
    onRecent(recent)
  }

  return {
    pathOf,
    /** `{ id, name, text }`, or `{ name, error }`. */
    async read(file) {
      const name = path.basename(file)
      try {
        return { id: idOf(file), name, text: await fsp.readFile(file, 'utf8') }
      } catch (e) {
        if (e.code === 'ENOENT') setRecent(recent.filter((p) => p !== file))
        return { name, error: reason(e) }
      }
    },
    choose: (file) => ({ id: idOf(file), name: path.basename(file) }),
    /** Null, or why it failed. */
    async write(id, text) {
      const file = pathOf(id)
      try { await writeWhole(file, text) } catch (e) { return e.code === 'ENOENT' ? 'its folder is no longer there' : reason(e) }
      this.used(id)
      return null
    },
    /** A project was opened or saved. */
    used(id) { const file = pathOf(id); setRecent([file, ...recent.filter((p) => p !== file)]) },
    recent: () => recent,
    recentForPage: () => recent.map((p) => ({ id: idOf(p), name: path.basename(p), folder: path.dirname(p) })),
    clearRecent: () => setRecent([]),
  }
}

module.exports = { createFiles, filesIn, writeWhole }
