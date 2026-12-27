// What the site may ask of this app (src/desktop/bridge.ts has the types). Only named calls:
// the page never gets ipcRenderer itself.
//
// ONLY THE APP'S OWN PAGE GETS IT. The hidden relay window shows a page at the controller's
// address, which is plain http and not ours to trust. main.js checks every sender as well.
const { contextBridge, ipcRenderer } = require('electron')

const origin = process.argv.find((a) => a.startsWith('--fkam-origin='))?.slice('--fkam-origin='.length)

if (origin && location.origin === origin && !window.opener) {
  contextBridge.exposeInMainWorld('freazykamDesktop', {
    platform: process.platform,
    setTheme: (theme) => ipcRenderer.send('theme', theme),
    checkForUpdate: () => ipcRenderer.send('check-for-update'),
    onCommand: (run) => {
      const heard = (_e, id) => run(id)
      ipcRenderer.on('command', heard)
      return () => { ipcRenderer.off('command', heard) }
    },
  })
}
