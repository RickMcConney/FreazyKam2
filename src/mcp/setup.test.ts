import { describe, expect, it } from 'vitest'
import { createRequire } from 'module'
import { NPX, claudeCodeCommand, configJson, plainCommand } from './setup'

const { serverCommand } = createRequire(import.meta.url)('../../desktop/mcp.js')
const server = 'dist/server.mjs'

describe('the MCP setup lines in a browser', () => {
  it('run the published server', () => {
    expect(claudeCodeCommand(NPX, 47615, false)).toBe('claude mcp add freazykam -- npx -y freazykam-mcp@latest')
    expect(plainCommand(NPX, 47615, false)).toBe('npx -y freazykam-mcp@latest')
    expect(JSON.parse(configJson(NPX, 47615))).toEqual({ mcpServers: { freazykam: { command: 'npx', args: ['-y', 'freazykam-mcp@latest'] } } })
  })
  it('carry another port', () => {
    expect(claudeCodeCommand(NPX, 5000, false)).toBe('claude mcp add freazykam -e FREAZYKAM_MCP_PORT=5000 -- npx -y freazykam-mcp@latest')
    expect(JSON.parse(configJson(NPX, 5000)).mcpServers.freazykam.env).toEqual({ FREAZYKAM_MCP_PORT: '5000' })
  })
})

describe('the MCP setup lines in the desktop app', () => {
  it('on a Mac run the app itself as Node', () => {
    const s = serverCommand({ execPath: '/Applications/FreazyKam.app/Contents/MacOS/FreazyKam', mcpDir: '/Applications/FreazyKam.app/Contents/Resources/mcp' })
    expect(claudeCodeCommand(s, 47615, false)).toBe(`claude mcp add freazykam -e ELECTRON_RUN_AS_NODE=1 -- /Applications/FreazyKam.app/Contents/MacOS/FreazyKam /Applications/FreazyKam.app/Contents/Resources/mcp/${server}`)
  })
  it('quote a path with a space, as each system does', () => {
    const s = { command: 'C:\\Users\\Jo Doe\\FreazyKam.exe', args: ['C:\\x\\server.mjs'], env: { ELECTRON_RUN_AS_NODE: '1' } }
    expect(claudeCodeCommand(s, 47615, true)).toContain('-- "C:\\Users\\Jo Doe\\FreazyKam.exe" "C:\\x\\server.mjs"')
    expect(JSON.parse(configJson(s, 47615)).mcpServers.freazykam.command).toBe(s.command)
    expect(plainCommand({ command: "/Users/o'neil/My Apps/x", args: [] }, 47615, false)).toBe(`'/Users/o'\\''neil/My Apps/x'`)
  })
  it('are not given where the path would not last', () => {
    expect(serverCommand({ appImage: '/home/jo/FreazyKam.AppImage', execPath: '/tmp/.mount_x/freazykam', mcpDir: '/tmp/.mount_x/mcp' })).toEqual({ problem: 'appimage' })
    expect(serverCommand({ movable: true, execPath: '/Volumes/FreazyKam/x', mcpDir: '/Volumes/y' })).toEqual({ problem: 'move' })
  })
})
