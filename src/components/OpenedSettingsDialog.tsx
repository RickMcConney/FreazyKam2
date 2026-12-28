import { useOpenedSettings } from '../io/openFile'
import ImportSettingsDialog from './ImportSettingsDialog'
import ToolImportDialog from './ToolImportDialog'

/** What to bring in from a settings file opened from outside its own panel, on any step. */
export default function OpenedSettingsDialog() {
  const { settings, tools } = useOpenedSettings()
  const close = () => useOpenedSettings.setState({ settings: null, tools: null })
  if (settings) return <ImportSettingsDialog file={settings} onClose={close} />
  if (tools) return <ToolImportDialog file={tools} onClose={close} />
  return null
}
