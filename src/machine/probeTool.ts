// Where the tool is while Z is probed, for the pictures of it (the Z bar and the rotary's end view).

export interface ProbeView { startZ: number; startWorkZ: number | null; searchMM: number; contactZ: number | null }

/**
 * The tool's height in the work Z the probe is setting; null while nobody knows it.
 *
 * Once it has touched: the plate's top plus however far it has moved since, exact. Before that, its
 * work Z, but only if Z is zeroed, and only while it is still above the plate. A zero is often a rough
 * one, set near the plate on the way down to probe; then the work Z is off by however far, and the tool
 * was drawn sailing through the plate before the touch snapped it back. Below the plate without a touch,
 * the zero was evidently not on the stock (`zeroOff`): unknown again until the touch.
 */
export function probeToolZ(view: ProbeView, plateTop: number, tool: { mZ: number; wZ: number; zeroed: boolean }): { toolZ: number | null; zeroOff: boolean } {
  if (view.contactZ !== null) return { toolZ: plateTop + (tool.mZ - view.contactZ), zeroOff: false }
  if (!tool.zeroed) return { toolZ: null, zeroOff: false }
  const zeroOff = tool.wZ < plateTop - 0.01
  return { toolZ: zeroOff ? null : tool.wZ, zeroOff }
}
