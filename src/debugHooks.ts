// Dev-only console handles on the stores.
//
// `window.__fkamReplayCheck` used to serve this purpose incidentally — it was
// registered by the replay oracle, which went when undo became a snapshot stack.
// Losing it meant no way to ask a running app what state it is in, which is
// exactly the question a "why did that shortcut do nothing" report needs.
//
//   __fkam.ui().nodeEditPathId     // non-null disables the Delete shortcut
//   __fkam.paths().selectedIds
//   __fkam.focus()                 // what has keyboard focus right now
import { usePathsStore } from './store/pathsStore'
import { useToolpathStore } from './store/toolpathStore'
import { useUIStore } from './store/uiStore'
import { useToolStore } from './store/toolStore'
import { useTimelineStore } from './timeline/timelineStore'
import { visibleRectMM, fitViewTo } from './store/canvasStore'
import { useTabStore } from './store/tabStore'
import { useWorkpieceStore } from './store/workpieceStore'
import { useConstraintsStore } from './store/constraintsStore'
import { useCanvasStore } from './store/canvasStore'
import { useSimStore } from './store/simStore'
import { useMachineStore } from './machine/machineStore'
import { useAppUpdate } from './pwa/updateStore'
import { loadProject } from './io/projectLoad'
import { aimCameraFromAbove } from './three/cameraAim'
import { perf } from './canvas/perfProbe'

declare global {
  interface Window { __fkam?: Record<string, unknown> }
}

// VITE_FKAM_HOOKS: a production build with these in, for what only a production build has,
// which is the service worker (scripts/pwa-check.mts). Never set for a deployed build.
if (import.meta.env.DEV || import.meta.env.VITE_FKAM_HOOKS) {
  window.__fkam = {
    paths: () => usePathsStore.getState(),
    ops: () => useToolpathStore.getState(),
    ui: () => useUIStore.getState(),
    timeline: () => useTimelineStore.getState(),
    tabs: () => useTabStore.getState(),
    workpiece: () => useWorkpieceStore.getState(),
    constraints: () => useConstraintsStore.getState(),
    canvas: () => useCanvasStore.getState(),
    sim: () => useSimStore.getState(),
    machine: () => useMachineStore,
    tools: () => useToolStore.getState(),
    /** Apply a waiting update, past the button (which a linked machine disables). */
    applyUpdate: () => useAppUpdate.getState().apply(),
    /** Open a parsed .fkam as File > Open would — lets a script (scripts/screenshots) start a shot from a fixture. */
    loadProject: (data: unknown, fileName?: string) => loadProject(data, fileName),
    /** Any MCP bridge command (src/mcp/commands.ts) — add_shape, offset_paths, trace_image… —
     *  so a script builds a scene through the same actions the UI and Claude use. Loaded on
     *  first use, so the dev app does not pull the bridge in at boot. */
    run: async (method: string, params?: unknown) => (await import('./mcp/commands')).runCommand(method, params),
    /** What the canvas shows, in CNC mm — lets a script (scripts/video) click a CNC point. */
    view: () => visibleRectMM(),
    /** Frame this CNC-mm box on the canvas, as Zoom to fit frames the stock. */
    /** Look down on a CNC point in the 3D view, showing `spanMM` top to bottom, tilted back `tiltDeg`. */
    aim3d: (x: number, y: number, spanMM: number, tiltDeg?: number) => aimCameraFromAbove(x, y, spanMM, tiltDeg),
    fitView: (box: { minX: number; minY: number; maxX: number; maxY: number }) => fitViewTo(box),
    /** Canvas draw timings — `await __fkam.perf.layers()`, `await __fkam.perf.frames(5000)` (canvas/perfProbe.ts). */
    perf,
    /** The element the keyboard is talking to — an INPUT here swallows shortcuts. */
    focus: () => {
      const el = document.activeElement as HTMLElement | null
      return el ? { tag: el.tagName, cls: el.className, editable: el.isContentEditable } : null
    },
    /** Why is Delete doing nothing? Answers it in one call. */
    whyNoDelete: () => {
      const ui = useUIStore.getState()
      const el = document.activeElement as HTMLElement | null
      const inInput = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
      return {
        selected: usePathsStore.getState().selectedIds,
        nodeEditPathId: ui.nodeEditPathId,
        focused: el?.tagName ?? null,
        verdict: inInput ? 'focus is in a text field — shortcuts are ignored'
          : ui.nodeEditPathId ? 'node edit is active — Delete is reserved for points/segments'
          : usePathsStore.getState().selectedIds.length === 0 ? 'nothing is selected'
          : 'should work',
      }
    },
  }
}
