// The desktop app: a window onto the live site, so it updates whenever the site does and
// only has to be reinstalled when this file or Electron changes. Offline it runs from the
// site's own service worker, exactly as the installed PWA does.
//
// To run it against a dev server: open the app with --dev, or --url=<address>.

// THE CONTROLLER IS REACHED DIRECTLY: nothing is installed on it and no window shows. An
// https page may not talk to plain http/ws, which is why the browser version opens
// controller/relay.html ON the controller. Here the same page comes out of this app, served
// AT the controller's address in a hidden window (serveRelay), so its requests go straight
// to the controller and the site's relayClient.ts needs no second transport.

const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, screen, session, shell } = require('electron')
const fs = require('fs')
const path = require('path')
const { createFiles, filesIn } = require('./files')
const updates = require('./updates')
const { serverCommand } = require('./mcp')
const { template } = require('./menu')
const windowState = require('./windowState')

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const START = arg('url') ?? (process.argv.includes('--dev') ? 'http://localhost:5173/app/' : 'https://freazykam.com/app/')
const ORIGIN = new URL(START).origin

// The name relayClient.ts gives the controller's window, and the page it asks for there.
const RELAY_WINDOW = 'freazykam-relay'
const RELAY_PATH = '/flash/freazyKam.html'
const RELAY_FILE = app.isPackaged
  ? path.join(process.resourcesPath, 'relay.html')
  : path.join(__dirname, '..', 'controller', 'relay.html')

const originOf = (url) => { try { return new URL(url).origin } catch { return null } }
const openInBrowser = (url) => { if (/^https?:/i.test(url)) shell.openExternal(url) }

const MAC = process.platform === 'darwin'

let win = null
let relay = null // the hidden relay window: open exactly while a machine is linked

const updateContext = { window: () => win, machineLinked: () => relay !== null }

const DEV = !app.isPackaged || process.argv.includes('--dev')

function setMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(template({
    mac: MAC, dev: DEV, dark: theme.dark, run: runInPage,
    recent: files.recent(), openRecent: openInPage,
    clearRecent: () => { app.clearRecentDocuments(); files.clearRecent() },
    help: () => shell.openExternal('https://freazykam.com/help/'),
    checkForUpdate: () => updates.checkForUpdate(updateContext),
  })))
}

/** A menu command, for the page. `window`: the one in front, which can be a help page. */
async function runInPage(id, window) {
  const own = { undo: 'undo', redo: 'redo', 'select-all': 'selectAll' }[id]
  if (own && window && window !== win) { window.webContents[own](); return }
  if (!win) return
  if (window !== win) win.focus()
  // A page may only open a file dialog on a user's action, and does not see this one happen:
  // running anything as a user gesture says so.
  await win.webContents.executeJavaScript('0', true).catch(() => {})
  win?.webContents.send('command', id)
  if (id === 'theme') setMenu() // the tick follows the theme the page reports, not the click
}

// The name the menus show. Electron also files the user's data under the name, so that folder
// is held where it was, or everyone's tools and settings would seem to vanish.
const userData = app.getPath('userData')
app.setName('FreazyKam')
app.setPath('userData', userData)

// Tells the site it need not offer the relay setup (src/desktopApp.ts).
app.userAgentFallback += ' FreazyKamDirect/1'

/**
 * Answer the next request for `url` with this app's own relay page. The handler sees every
 * http request while it is in place, so it goes as soon as the page has been handed over:
 * the relay's own traffic (uploads with progress, long downloads) is then Chromium's.
 */
function serveRelay(url) {
  stopServingRelay()
  protocol.handle('http', (req) => {
    if (req.url !== url) return net.fetch(req, { bypassCustomProtocolHandlers: true })
    return new Response(fs.readFileSync(RELAY_FILE), { headers: { 'content-type': 'text/html; charset=utf-8' } })
  })
}
function stopServingRelay() {
  if (protocol.isProtocolHandled('http')) protocol.unhandle('http')
}

/** A relay address on a plain-http controller: the only kind this app stands in for. */
function isRelayUrl(url) {
  try { const u = new URL(url); return u.protocol === 'http:' && u.pathname === RELAY_PATH } catch { return false }
}

// THE TITLE BAR IS THE PAGE'S OWN TOP BAR (.app-titlebar in src/index.css): the system draws
// only its window buttons over it, and the page keeps clear of them.
const STATE_FILE = path.join(userData, 'window.json')
const FIRST_THEME = { dark: true, background: '#0b0c0e', symbols: '#a3a9b1' }
let theme = FIRST_THEME

/** The buttons' strip; a pixel short of the bar, so the bar's bottom line runs on under them. */
const buttonStrip = () => MAC ? true : { color: theme.background, symbolColor: theme.symbols, height: windowState.TITLE_BAR - 1 }

function applyTheme(next) {
  theme = next
  // Dialogs and menus follow the app's theme, not the system's.
  nativeTheme.themeSource = theme.dark ? 'dark' : 'light'
  setMenu()
  if (!win) return
  win.setBackgroundColor(theme.background)
  if (!MAC) win.setTitleBarOverlay(buttonStrip())
}

/** Is this message from the app's own page: this window, its top frame, still on the site? */
function fromApp(e) {
  return !!win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && originOf(e.senderFrame.url) === ORIGIN
}

ipcMain.on('check-for-update', (e) => {
  if (fromApp(e)) void updates.checkForUpdate(updateContext)
})
ipcMain.handle('updates:find', (e) => fromApp(e) ? updates.toOffer() : null)
ipcMain.on('updates:download', (e) => { if (fromApp(e)) updates.download() })
ipcMain.on('updates:skip', (e) => { if (fromApp(e)) updates.skip() })

ipcMain.on('theme', (e, t) => {
  const next = fromApp(e) && windowState.validTheme(t)
  if (next) applyTheme(next)
})

// ─── Files ───────────────────────────────────────────────────────────────────

const files = createFiles({
  recentFile: path.join(userData, 'recent.json'),
  onRecent: (list) => { if (list[0]) app.addRecentDocument(list[0]); setMenu() },
})

// Files to open that the page is not up for yet: it says when it is (files:ready), which is
// after it has put the last session's unsaved work back.
let waiting = []
let pageReady = false

async function openInPage(file) {
  if (!pageReady) { waiting.push(file); return }
  const opened = await files.read(file)
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
  win.webContents.send('open-file', opened)
}

const TYPES = {
  project: { name: 'FreazyKam project', extensions: ['fkam'] },
  ours: { name: 'FreazyKam files', extensions: ['fkam', 'fkset', 'json'] },
}

/** A question from the page; only the app's own gets an answer. */
const answer = (channel, act) => ipcMain.handle(channel, (e, ...args) => {
  if (!fromApp(e)) throw new Error('not allowed')
  return act(...args)
})
const hear = (channel, act) => ipcMain.on(channel, (e, ...args) => { if (fromApp(e)) act(...args) })

answer('files:open', async () => {
  const { filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [TYPES.ours] })
  return filePaths[0] ? files.read(filePaths[0]) : null
})
answer('files:choose-save', async (suggested) => {
  const { filePath } = await dialog.showSaveDialog(win, {
    // Beside the open project; the name alone would land in whatever folder came last.
    defaultPath: path.join(doc?.file ? path.dirname(files.pathOf(doc.file)) : app.getPath('documents'), path.basename(String(suggested))),
    filters: [TYPES.project],
  })
  return filePath ? files.choose(filePath) : null
})
answer('files:write', (id, text) => files.write(id, String(text)))
answer('files:recent', () => files.recentForPage())
answer('files:open-recent', (id) => files.read(files.pathOf(id)))
hear('files:used', (id) => files.used(id))
hear('files:ready', () => {
  pageReady = true
  const all = waiting
  waiting = []
  all.forEach((f) => void openInPage(f))
})

// ─── The MCP server ──────────────────────────────────────────────────────────

answer('mcp:server', () => serverCommand({
  appImage: process.env.APPIMAGE,
  movable: MAC && app.isPackaged && !app.isInApplicationsFolder(),
  execPath: process.execPath,
  mcpDir: app.isPackaged ? path.join(process.resourcesPath, 'mcp') : path.join(__dirname, 'dist', 'mcp'),
}))

// ─── The document, and closing on unsaved work ───────────────────────────────

let doc = null // as the page last reported it; null while it has not (an older page never does)
let mayClose = false

hear('document', (d) => {
  doc = { name: String(d.name), unsaved: d.unsaved === true, file: d.file ?? null }
  win.setTitle(`${doc.name} — FreazyKam`)
  if (!MAC) return
  win.setDocumentEdited(doc.unsaved)
  win.setRepresentedFilename(doc.file ? files.pathOf(doc.file) : '')
})

/** Have the page save, or drop, its work. False: it did not. */
function settle(how) {
  return new Promise((resolve) => {
    // Dropping needs nothing from the page but a note to itself: one that hangs is closed anyway.
    const timer = how === 'discard' ? setTimeout(() => resolve(true), 2000) : undefined
    ipcMain.removeAllListeners('closing-done')
    hear('closing-done', (ok) => { clearTimeout(timer); resolve(ok === true) })
    win.webContents.send('closing', how)
  })
}

let asking = false
async function askToClose() {
  if (asking) return
  asking = true
  try {
    const linked = relay !== null
    if (doc.unsaved) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Save', 'Don’t Save', 'Cancel'], defaultId: 0, cancelId: 2,
        message: `Save the changes to “${doc.name}”?`,
        detail: `They are lost if you don’t save them.${linked ? ' Closing also ends the connection to the machine.' : ''}`,
      })
      if (response === 2 || !win) return
      if (!await settle(response === 0 ? 'save' : 'discard')) return
    } else if (linked) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Close', 'Cancel'], defaultId: 1, cancelId: 1,
        message: 'Close FreazyKam?', detail: 'This ends the connection to the machine.',
      })
      if (response === 1) return
    }
    mayClose = true
    win?.close()
  } finally { asking = false }
}

/** Is there something to ask before the window goes? */
const mustAsk = () => !mayClose && doc !== null && (doc.unsaved || relay !== null)

// Quitting would close the relay first, and then ask: Cancel would leave the machine unlinked.
app.on('before-quit', (e) => {
  if (win && mustAsk()) { e.preventDefault(); void askToClose() }
})

function createWindow() {
  const last = windowState.read(STATE_FILE)
  applyTheme(last.theme ?? FIRST_THEME)
  win = new BrowserWindow({
    ...windowState.usableBounds(last.bounds, screen.getAllDisplays().map((d) => d.workArea)),
    minWidth: MAC ? 1120 : 1170, minHeight: 600, // the top bar's own width beside the window buttons
    ...(last.fullScreen ? { fullscreen: true } : {}), // an explicit false takes full screen away on a Mac
    backgroundColor: theme.background,
    titleBarStyle: MAC ? 'hiddenInset' : 'hidden',
    titleBarOverlay: buttonStrip(),
    ...(MAC ? { trafficLightPosition: { x: 16, y: 17 } } : {}),
    autoHideMenuBar: true, // Windows and Linux: the page has the same menus
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [`--fkam-origin=${ORIGIN}`],
    },
  })
  if (last.maximized) win.maximize()
  win.on('close', (e) => {
    if (mustAsk()) { e.preventDefault(); void askToClose(); return }
    windowState.write(STATE_FILE, {
      bounds: win.getNormalBounds(), maximized: win.isMaximized(), fullScreen: win.isFullScreen(), theme,
    })
    if (doc) mayClose = true // nothing to lose, or it is settled: the page need not ask again
  })
  win.on('page-title-updated', (e) => { if (doc) e.preventDefault() })
  const page = win.webContents

  // The controller's relay and the site's own help open as windows here, since the relay
  // has to keep its opener. Everything else belongs in the user's browser.
  page.setWindowOpenHandler(({ url, frameName }) => {
    if (frameName === RELAY_WINDOW && isRelayUrl(url)) {
      serveRelay(url)
      return { action: 'allow', overrideBrowserWindowOptions: { show: false, webPreferences: { backgroundThrottling: false, preload: undefined } } }
    }
    if (originOf(url) === ORIGIN) return { action: 'allow' }
    openInBrowser(url)
    return { action: 'deny' }
  })
  page.on('did-create-window', (child, { frameName }) => {
    if (frameName !== RELAY_WINDOW) return
    relay = child
    child.once('closed', () => { if (relay === child) relay = null })
    child.webContents.once('did-finish-load', stopServingRelay)
    child.once('closed', stopServingRelay)
  })
  // A reload starts over: files wait until the page is up again.
  page.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { pageReady = false; doc = null } })
  page.on('will-navigate', (e) => {
    if (originOf(e.url) !== ORIGIN) { e.preventDefault(); openInBrowser(e.url) }
  })

  // Electron shows no "Leave site?" dialog of its own: without this, a page that asks to
  // stay makes the window impossible to close.
  page.on('will-prevent-unload', (e) => {
    if (mayClose) { e.preventDefault(); return }
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Stay', 'Leave'], defaultId: 0, cancelId: 0,
      message: 'Leave this project?', detail: 'Unsaved changes and the undo history may be lost.',
    })
    if (choice === 1) e.preventDefault()
  })

  page.on('did-fail-load', (_e, code, reason, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return // -3: a navigation replaced by another
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 1,
      message: 'FreazyKam could not be loaded',
      detail: `${url}\n${reason}\n\nThe first start needs an internet connection. After that it also works offline.`,
    })
    if (choice === 0) win.loadURL(START)
    else app.quit()
  })

  // The help window, and the hidden relay, are no use without the app.
  win.on('closed', () => { win = null; app.quit() })
  win.loadURL(START)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  waiting = filesIn(process.argv.slice(1), process.cwd())
  // A Mac hands files over as events, the first perhaps before the app is ready.
  app.on('open-file', (e, file) => { e.preventDefault(); void openInPage(file) })
  app.on('second-instance', (_e, argv, cwd) => {
    for (const f of filesIn(argv.slice(1), cwd)) void openInPage(f)
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.whenReady().then(() => {
    // Electron grants every permission to every page unless told otherwise. Only the app
    // gets any (saving files, the clipboard); a page from the controller gets none.
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, done, details) =>
      done(originOf(details.requestingUrl) === ORIGIN))
    session.defaultSession.setPermissionCheckHandler((_wc, _perm, origin) => originOf(origin) === ORIGIN)
    createWindow()
  })
}
