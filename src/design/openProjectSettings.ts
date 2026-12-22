// Open the PROJECT SETTINGS (issue #7): the name, the stock (size, origin, material) and the
// job (safe height, Auto Feeds, how the parts are held), side by side in one sheet over
// whatever step is on show, as the machine profile is.
import { useUIStore } from '../store/uiStore'

export function openProjectSettings(): void {
  useUIStore.getState().setSheet('project')
}
