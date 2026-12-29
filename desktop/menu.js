// The menu bar. Its items are names of commands the page already has (runCommand in
// src/components/CommandPalette.tsx), so an action lives in one place and the menu only
// points at it. src/desktop/menuCommands.test.ts checks that every name exists.
//
// THE PAGE HANDLES THE KEYS (src/shortcuts.ts). It sees a key first and keeps it from the menu
// when it acts on it, so what is written here is mostly a label. On a Mac a key the page leaves
// alone (undo inside a text field) does reach the menu, which is how fields undo there. On
// Windows and Linux the browser engine does that itself, so nothing is registered.

const path = require('path')

/**
 * The template. `run(id, window)` gets a command of the page. `dark`: the app's theme.
 * `recent`: the paths of the recent projects.
 */
function template({ mac, dev, dark, recent, openRecent, clearRecent, run, help, checkForUpdate }) {
  const cmd = (label, id, accelerator, more) => ({
    label, id, ...(accelerator ? { accelerator, registerAccelerator: mac } : {}),
    click: (_item, window) => run(id, window), ...more,
  })
  const top = (label) => (mac ? label : `&${label}`) // Alt+F and so on, which a Mac has not
  const line = { type: 'separator' }
  return [
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: top('File'), submenu: [
      cmd('New Project', 'new', 'CmdOrCtrl+N'),
      cmd('Open…', 'open', 'CmdOrCtrl+O'),
      { label: 'Open Recent', enabled: recent.length > 0, submenu: [
        ...recent.map((file) => ({ label: path.basename(file).replace(/&/g, '&&'), toolTip: file, click: () => openRecent(file) })),
        line,
        { label: 'Clear Menu', click: clearRecent },
      ] },
      line,
      cmd('Save', 'save', 'CmdOrCtrl+S'),
      cmd('Save As…', 'save-as', 'Shift+CmdOrCtrl+S'),
      line,
      cmd('Import File…', 'import'),
      cmd('Export SVG or DXF…', 'export-drawing'),
      cmd('Export G-code…', 'export'),
      line,
      cmd('Project Settings…', 'stock'),
      line,
      { role: mac ? 'close' : 'quit' },
    ] },
    { label: top('Edit'), submenu: [
      cmd('Undo', 'undo', 'CmdOrCtrl+Z'),
      cmd('Redo', 'redo', mac ? 'Shift+Cmd+Z' : 'Ctrl+Y'),
      line,
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      cmd('Select All', 'select-all', 'CmdOrCtrl+A'),
      line,
      cmd('Search Commands and Objects…', 'palette', 'CmdOrCtrl+K'),
    ] },
    { label: top('View'), submenu: [
      cmd('Design', 'go-design'), cmd('Simulate', 'go-simulate'), cmd('Machine', 'go-machine'),
      line,
      cmd('Zoom to Fit', 'fit'),
      line,
      { role: 'zoomIn', label: 'Larger Interface' },
      { role: 'zoomOut', label: 'Smaller Interface' },
      { role: 'resetZoom', label: 'Normal Interface Size' },
      line,
      cmd('Dark Theme', 'theme', null, { type: 'checkbox', checked: dark }),
      { role: 'togglefullscreen' },
      // Not for users: a reload throws the undo history away.
      ...(dev ? [line, { role: 'reload' }, { role: 'toggleDevTools' }] : []),
    ] },
    { label: top('Workshop'), submenu: [
      cmd('Tool Library', 'lib-tools'), cmd('Materials', 'lib-materials'), cmd('Spindles', 'lib-spindles'),
      line,
      cmd('Machines', 'machine'), cmd('Post-processor', 'post'),
      line,
      cmd('Export All Settings…', 'export-settings'), cmd('Import Settings…', 'import-settings'),
    ] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [
      cmd('Help Mode', 'help'),
      { label: 'FreazyKam Help', click: help },
      line,
      { label: 'Check for a New Desktop Version…', click: checkForUpdate },
    ] },
  ]
}

module.exports = { template }
