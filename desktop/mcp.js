// The MCP server the app carries, for an AI app to start. The AI app runs it, not FreazyKam: it
// talks to it over stdin and stdout. FreazyKam's own program serves as the Node it needs.

const path = require('path')

/**
 * What an AI app has to run: `{ command, args, env }`. Or `{ problem }`:
 *   'appimage' — its files are in a different place on every start, so there is nothing to name;
 *   'move'     — a Mac app outside Applications (still on the disk image, say), whose path
 *                will not be there later.
 */
function serverCommand({ appImage, movable, execPath, mcpDir }) {
  if (appImage) return { problem: 'appimage' }
  if (movable) return { problem: 'move' }
  return { command: execPath, args: [path.join(mcpDir, 'dist', 'server.mjs')], env: { ELECTRON_RUN_AS_NODE: '1' } }
}

module.exports = { serverCommand }
