// What the site may ask of this app (src/desktop/bridge.ts has the types). Only named calls:
// the page never gets ipcRenderer itself.
//
// ONLY THE APP'S OWN PAGE GETS IT. The hidden relay window shows a page at the controller's
// address, which is plain http and not ours to trust. main.js checks every sender as well.
const { contextBridge, ipcRenderer } = require('electron')

const origin = process.argv.find((a) => a.startsWith('--fkam-origin='))?.slice('--fkam-origin='.length)

if (origin && location.origin === origin && !window.opener) {
  const listen = (channel, heard) => {
    ipcRenderer.on(channel, heard)
    return () => { ipcRenderer.off(channel, heard) }
  }
  contextBridge.exposeInMainWorld('freazykamDesktop', {
    platform: process.platform,
    setTheme: (theme) => ipcRenderer.send('theme', theme),
    checkForUpdate: () => ipcRenderer.send('check-for-update'),
    updates: {
      find: () => ipcRenderer.invoke('updates:find'),
      download: () => ipcRenderer.send('updates:download'),
      skip: () => ipcRenderer.send('updates:skip'),
    },
    onCommand: (run) => listen('command', (_e, id) => run(id)),
    mcpServer: () => ipcRenderer.invoke('mcp:server'),
    files: {
      open: () => ipcRenderer.invoke('files:open'),
      chooseSave: (suggestedName) => ipcRenderer.invoke('files:choose-save', suggestedName),
      write: (id, text) => ipcRenderer.invoke('files:write', id, text),
      used: (id) => ipcRenderer.send('files:used', id),
      recent: () => ipcRenderer.invoke('files:recent'),
      openRecent: (id) => ipcRenderer.invoke('files:open-recent', id),
      setDocument: (doc) => ipcRenderer.send('document', doc),
      onOpen: (open) => {
        const off = listen('open-file', (_e, file) => open(file))
        ipcRenderer.send('files:ready')
        return off
      },
      onClosing: (act) => listen('closing', async (_e, answer) => {
        ipcRenderer.send('closing-done', await act(answer).catch(() => false))
      }),
    },
  })
}
