// A hue per tool, so one tool's band can be told from the next at a glance (01 Design ›
// Program, 02 Toolpaths › Program panel). By the order the tools first run in the program,
// so the first three tools are always the design's three; muted, so they never read as an
// operation's colour. Imported G-code, which has no tool, is grey.
import { toolRuns } from '../panels/operationsOrder'
import { GCODE_IMPORT_TOOL_ID, type AnyOperation } from '../store/toolpathStore'

export const TOOL_HUES = ['#8B9CF7', '#5FC7A2', '#E2B25C', '#D98BC9', '#6FB7E0', '#C9A27A', '#A3C45F', '#E08C7A']

export function toolHues(operations: AnyOperation[]): (toolId: string) => string {
  const order: string[] = []
  for (const r of toolRuns(operations)) if (!order.includes(r.toolId)) order.push(r.toolId)
  return (id) => id === GCODE_IMPORT_TOOL_ID ? '#9CA3AF' : TOOL_HUES[Math.max(0, order.indexOf(id)) % TOOL_HUES.length]
}
