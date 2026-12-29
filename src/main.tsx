import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Interface type (00 Foundations): Inter for text, JetBrains Mono for readouts. Latin only,
// the weights the type scale uses; bundled, so the app keeps its type offline.
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import './index.css'
import App from './App'
import './debugHooks' // dev-only window.__fkam
import { startMcpBridgeIfEnabled } from './mcp/bridgeClient'
import { startAppUpdates } from './pwa/updateStore'
import { installCrashLog } from './util/crashLog'
import { installPageZoomGuard } from './pageZoom'
import { askToKeepStorage } from './util/persistStorage'
import { CrashBoundary } from './components/CrashBoundary'

installCrashLog()
installPageZoomGuard()
startMcpBridgeIfEnabled()
startAppUpdates()
void askToKeepStorage()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashBoundary>
      <App />
    </CrashBoundary>
  </StrictMode>,
)
