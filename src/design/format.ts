import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import { OP_TYPE_LABEL } from './OpTags'

/** "14m 32s", "0m 48s", "1h 05m": the program's times as the design writes them. */
export function fmtMinSec(s: number | undefined): string {
  if (s === undefined || !(s > 0)) return '–'
  const t = Math.round(s)
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}m ${String(sec).padStart(2, '0')}s`
}

/** "Fluting: Rosette (1/4" End mill)" → "Fluting · Rosette": the band already names the tool. */
export function compactOpName(op: AnyOperation, tool: Tool | undefined): string {
  let name = op.name
  if (tool) name = name.replace(` (${tool.name})`, '')
  const label = OP_TYPE_LABEL[op.type] ?? op.type
  const m = /^([^:]+):\s*(.+)$/.exec(name)
  if (m) return `${m[1]} · ${m[2]}`
  return name.startsWith(label) ? name : `${label} · ${name}`
}

