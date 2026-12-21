// The Tool library sheet's three faces: the cutters, the spindles that turn them, and the
// materials they cut. One sheet, so the numbers Auto Feeds works from are all in one place.

import type { ReactNode } from 'react'
import { Cylinder, Layers, Wrench } from 'lucide-react'
import { Segmented } from '../ui'
import { useUIStore, type LibraryTab } from '../store/uiStore'

const TABS: { value: LibraryTab; label: string; icon: ReactNode; title: string }[] = [
  { value: 'tools', label: 'Tools', icon: <Wrench size={14} />, title: 'The cutters: sizes, flutes and the chip load each is rated for' },
  { value: 'spindles', label: 'Spindles', icon: <Cylinder size={14} />, title: 'The spindles and routers: their speed range, and the dial of one set by hand' },
  { value: 'materials', label: 'Materials', icon: <Layers size={14} />, title: 'What you cut: the cutting resistance and chip load Auto Feeds works from' },
]

export function LibraryTabs() {
  const tab = useUIStore((s) => s.libraryTab)
  return <Segmented value={tab} options={TABS} onChange={(t) => useUIStore.getState().setLibraryTab(t)} />
}
