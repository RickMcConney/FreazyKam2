// "A new desktop version is out." FreazyKam itself updates with the site; this is only for the
// part that has to be downloaded again. It asks GitHub for the published releases once per
// start, sends nothing about the user, and says nothing when there is no internet. The page
// shows what it finds (src/components/UpdateBar.tsx); only a check the user asks for answers
// in a dialog.
//
// NO DIALOG WHILE A MACHINE IS LINKED: it covers the window, feed hold included.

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

/** The version last found, which Download and Skip are about. The page never names one itself. */
let found = null

/** For the page's bar, once per start: the new version, unless it was skipped. Null offline. */
async function toOffer() {
  try { found = await findUpdate() } catch { return null }
  return found && skipped() !== found.version ? { version: found.version, current: app.getVersion() } : null
}

function download() {
  if (found) shell.openExternal(`https://github.com/${REPO}/releases/tag/${found.tag}`)
}

function skip() {
  if (!found) return
  try { fs.writeFileSync(skipFile(), JSON.stringify({ version: found.version })) } catch { /* it asks again next time */ }
}

/** The user asked, from the menu or search: answer whatever the outcome, a skipped version too. */
async function checkForUpdate({ window, machineLinked }) {
  if (machineLinked()) {
    shell.openExternal(`https://github.com/${REPO}/releases`)
    return
  }
  const say = (options) => {
    const win = window()
    return win && !machineLinked() ? dialog.showMessageBox(win, options) : Promise.resolve({ response: -1 })
  }
  try {
    found = await findUpdate()
  } catch (e) {
    await say({ type: 'warning', message: 'Could not check for a new version', detail: e.message })
    return
  }
  if (!found) {
    await say({ type: 'info', message: 'You have the newest desktop version', detail: `Version ${app.getVersion()}` })
    return
  }
  const { response } = await say({
    type: 'info', buttons: ['Download', 'Later', 'Skip This Version'], defaultId: 0, cancelId: 1,
    message: `FreazyKam desktop ${found.version} is available`,
    detail: `You have ${app.getVersion()}. The download page opens in your browser. Your projects and settings stay as they are.`,
  })
  if (response === 0) download()
  if (response === 2) skip()
}

module.exports = { checkForUpdate, download, newestAbove, skip, toOffer }
