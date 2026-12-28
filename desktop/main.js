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
const { checkForUpdate } = require('./updates')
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

let win = null
let relay = null // the hidden relay window: open exactly while a machine is linked

const updateContext = { window: () => win, machineLinked: () => relay !== null }

/** Electron's own menu, but for Help, which would otherwise link to Electron's site. */
function setMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { role: 'help', submenu: [
      { label: 'Check for a New Desktop Version…', click: () => checkForUpdate({ ...updateContext, asked: true }) },
      { label: 'FreazyKam Help', click: () => shell.openExternal('https://freazykam.com/help/') },
    ] },
  ]))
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
const MAC = process.platform === 'darwin'
const STATE_FILE = path.join(userData, 'window.json')
const FIRST_THEME = { dark: true, background: '#0b0c0e', symbols: '#a3a9b1' }
let theme = FIRST_THEME

/** The buttons' strip; a pixel short of the bar, so the bar's bottom line runs on under them. */
const buttonStrip = () => MAC ? true : { color: theme.background, symbolColor: theme.symbols, height: windowState.TITLE_BAR - 1 }

function applyTheme(next) {
  theme = next
  // Dialogs and menus follow the app's theme, not the system's.
  nativeTheme.themeSource = theme.dark ? 'dark' : 'light'
  if (!win) return
  win.setBackgroundColor(theme.background)
  if (!MAC) win.setTitleBarOverlay(buttonStrip())
}

/** Is this message from the app's own page: this window, its top frame, still on the site? */
function fromApp(e) {
  return !!win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && originOf(e.senderFrame.url) === ORIGIN
}

ipcMain.on('theme', (e, t) => {
  const next = fromApp(e) && windowState.validTheme(t)
  if (next) applyTheme(next)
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
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [`--fkam-origin=${ORIGIN}`],
    },
  })
  if (last.maximized) win.maximize()
  win.on('close', () => windowState.write(STATE_FILE, {
    bounds: win.getNormalBounds(), maximized: win.isMaximized(), fullScreen: win.isFullScreen(), theme,
  }))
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
  page.on('will-navigate', (e) => {
    if (originOf(e.url) !== ORIGIN) { e.preventDefault(); openInBrowser(e.url) }
  })

  // Electron shows no "Leave site?" dialog of its own: without this, a page that asks to
  // stay makes the window impossible to close.
  page.on('will-prevent-unload', (e) => {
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
  // Once the app is up, so the offer does not land on a blank window.
  page.once('did-finish-load', () => setTimeout(() => checkForUpdate(updateContext), 4000))
  win.loadURL(START)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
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
    setMenu()
    createWindow()
  })
}
