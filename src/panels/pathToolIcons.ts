// Path Tools and toolbar icons drawn to the Lucide spec (24 grid, 2 px round strokes, ≥ 2 px
// between elements), built with createLucideIcon so they take the same props as the stock icons.
import { createLucideIcon } from 'lucide-react'

// A part's profile cut, broken at four holding tabs that bridge the cut.
export const TabsIcon = createLucideIcon('fk-tabs', [
  ['path', { d: 'M8 4H6a2 2 0 0 0-2 2v2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2', key: 'cut' }],
  ['rect', { x: '11', y: '2', width: '2', height: '4', rx: '1', key: 'tab-top' }],
  ['rect', { x: '11', y: '18', width: '2', height: '4', rx: '1', key: 'tab-bottom' }],
  ['rect', { x: '2', y: '11', width: '4', height: '2', rx: '1', key: 'tab-left' }],
  ['rect', { x: '18', y: '11', width: '4', height: '2', rx: '1', key: 'tab-right' }],
])

// Three letters standing on a curve: a quarter arc r 12 about (22,22), each T a 4 px stem
// on the arc's normal at 27° spacing, its bar 5 px wide.
export const AlongPathIcon = createLucideIcon('fk-along-path', [
  ['path', { d: 'M10 22a12 12 0 0 1 12-12', key: 'guide' }],
  ['path', { d: 'M6.78 17.06L2.98 15.82M2.21 18.2l1.54-4.76', key: 't1' }],
  ['path', { d: 'M10.69 10.69L7.86 7.86M6.09 9.63l3.54-3.54', key: 't2' }],
  ['path', { d: 'M17.06 6.78L15.82 2.98M13.44 3.75l4.76-1.54', key: 't3' }],
])

// Weld: an open outline whose two ends meet at a point (r 3 about (19,5)).
export const WeldIcon = createLucideIcon('fk-weld', [
  ['path', { d: 'M16 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8', key: 'outline' }],
  ['circle', { cx: '19', cy: '5', r: '3', key: 'joint' }],
])

// Simulate: a router bit — wide shank, tapered body, cutter tip — with a play triangle tucked
// under the shank where the bit narrows (2.5 px clear of it).
export const SimulateIcon = createLucideIcon('fk-simulate', [
  ['path', { d: 'M3 2h6a1 1 0 0 1 1 1v4l-2 2v6l-2 2-2-2V9L2 7V3a1 1 0 0 1 1-1Z', key: 'bit' }],
  ['path', { d: 'M6 17v5', key: 'tip' }],
  ['path', { d: 'M12 11.75a1.25 1.25 0 0 1 1.88-1.08l7.5 4.375a1.25 1.25 0 0 1 0 2.16l-7.5 4.375A1.25 1.25 0 0 1 12 20.5Z', key: 'play' }],
])

// Fluting: a flute seen from above — a round end (r 5 about (7,13)) swelling out of nothing
// at a point (22,6), the two sides drawing together towards it as the depth runs out.
export const FlutingIcon = createLucideIcon('fk-fluting', [
  ['path', { d: 'M7 8A5 5 0 0 0 7 18C14 17.5 19 18.5 22 6C18.5 12.5 14 10 7 8Z', key: 'flute' }],
])

// SETUP icons for the tool panel's Setup row (the Stock, Job and Machine profile tiles).

// Stock: a board seen from above and in front — the top face, its thickness below, and a
// dashed line of grain along the top (secondary, so dashed).
export const StockIcon = createLucideIcon('fk-stock', [
  ['path', { d: 'M12 5 2 10l10 5 10-5Z', key: 'top' }],
  ['path', { d: 'M2 10v4l10 5 10-5v-4', key: 'sides' }],
  ['path', { d: 'M12 15v4', key: 'edge' }],
  ['path', { d: 'M8 9l7 3.5', strokeDasharray: '2 2', key: 'grain' }],
])

// Job: a clipboard holding the job's one picture — the safe height (dashed) above the stock
// top, and the lift between them.
export const JobIcon = createLucideIcon('fk-job', [
  ['rect', { x: '4', y: '4', width: '16', height: '18', rx: '2', key: 'board' }],
  ['rect', { x: '8', y: '2', width: '8', height: '4', rx: '1', key: 'clip' }],
  ['path', { d: 'M8 10h8', strokeDasharray: '2 2', key: 'safe' }],
  ['path', { d: 'M8 18h8', key: 'stock' }],
  ['path', { d: 'M12 16v-3', key: 'lift' }],
])

// Machine: a gantry router — two uprights and a beam over the bed, the carriage on the beam
// and its bit, over a board (dashed) on the bed.
export const MachineIcon = createLucideIcon('fk-machine', [
  ['path', { d: 'M2 21h20', key: 'bed' }],
  ['path', { d: 'M4 21V7h16v14', key: 'gantry' }],
  ['rect', { x: '9', y: '4', width: '6', height: '7', rx: '1', key: 'carriage' }],
  ['path', { d: 'M12 11v4', key: 'bit' }],
  ['path', { d: 'M8 18h8', strokeDasharray: '2 2', key: 'board' }],
])
