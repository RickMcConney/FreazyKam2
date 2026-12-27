// "A new desktop version is out." FreazyKam itself updates with the site; this is only for the
// part that has to be downloaded again. It asks GitHub for the published releases once per
// start, sends nothing about the user, and says nothing when there is no internet.
//
// NEVER WHILE A MACHINE IS LINKED: the dialog covers the window, feed hold included.

const { app, dialog, net, shell } = require('electron')
const fs = require('fs')
const path = require('path')

const REPO = 'RickMcConney/FreazyKam2'
const TAG = /^desktop-v(\d+)\.(\d+)\.(\d+)$/
const skipFile = () => path.join(app.getPath('userData'), 'skipped-update.json')

const newer = (a, b) => { const i = a.findIndex((n, k) => n !== b[k]); return i >= 0 && a[i] > b[i] }

/** The newest published desktop release above `current` ("0.2.1"), or null. */
function newestAbove(releases, current) {
  let best = null
  for (const r of releases) {
    const m = !r.draft && TAG.exec(r.tag_name)
    if (!m) continue
    const v = m.slice(1).map(Number)
    if (newer(v, best?.v ?? current.split('.').map(Number))) best = { v, version: v.join('.'), tag: r.tag_name }
  }
  return best
}

async function findUpdate() {
  const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { cache: 'no-store', signal: AbortSignal.timeout(10000) })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  return newestAbove(await res.json(), app.getVersion())
}

function skipped() {
  try { return JSON.parse(fs.readFileSync(skipFile(), 'utf8')).version } catch { return null }
}

/**
 * Look for a new desktop version and offer it. `asked`: the user chose it from the menu, so
 * answer whatever the outcome, and offer a version they skipped before.
 */
async function checkForUpdate({ window, machineLinked, asked = false }) {
  if (machineLinked()) {
    if (asked) shell.openExternal(`https://github.com/${REPO}/releases`)
    return
  }
  const say = (options) => {
    const win = window()
    return win && !machineLinked() ? dialog.showMessageBox(win, options) : Promise.resolve({ response: -1 })
  }
  let update
  try {
    update = await findUpdate()
  } catch (e) {
    if (asked) await say({ type: 'warning', message: 'Could not check for a new version', detail: e.message })
    return
  }
  if (!update) {
    if (asked) await say({ type: 'info', message: 'You have the newest desktop version', detail: `Version ${app.getVersion()}` })
    return
  }
  if (!asked && skipped() === update.version) return
  const { response } = await say({
    type: 'info', buttons: ['Download', 'Later', 'Skip This Version'], defaultId: 0, cancelId: 1,
    message: `FreazyKam desktop ${update.version} is available`,
    detail: `You have ${app.getVersion()}. The download page opens in your browser. Your projects and settings stay as they are.`,
  })
  if (response === 0) shell.openExternal(`https://github.com/${REPO}/releases/tag/${update.tag}`)
  if (response === 2) {
    try { fs.writeFileSync(skipFile(), JSON.stringify({ version: update.version })) } catch { /* it asks again next time */ }
  }
}

module.exports = { checkForUpdate, newestAbove }
