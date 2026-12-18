// What the Tool library sheet's tabs share: table headers, fields and number formats.

import type { ReactNode } from 'react'
import { MATERIAL_COLORS } from '../colors'
import { materialLook } from '../store/materialStore'
import type { Material } from '../store/workpieceStore'

export const thousands = (n: number) => Math.round(n).toLocaleString('en-US').replace(/,/g, ' ')
export const th = 'px-2 h-9 text-left text-section uppercase text-tertiary font-semibold select-none whitespace-nowrap'
export const fieldCls = 'h-8 w-full rounded-md bg-app border border-default px-2.5 text-body text-primary font-mono tabular-nums focus:outline-none focus:border-strong'
export const sideBtn = 'w-full flex items-center gap-2 h-8 px-2.5 rounded-md text-body text-secondary hover:bg-hover hover:text-primary disabled:opacity-40 disabled:pointer-events-none'

export function Labeled({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <label className="flex flex-col gap-1.5 min-w-0" title={title}>
      <span className="text-label text-secondary">{label}</span>
      {children}
    </label>
  )
}

/** A material's colour as the canvas draws its stock. */
export function MaterialSwatch({ id, size = 16 }: { id: Material; size?: number }) {
  const c = MATERIAL_COLORS[materialLook(id)].light
  return <span className="inline-block rounded-[4px] flex-shrink-0 border border-black/10" style={{ width: size, height: size, background: `linear-gradient(${c}, color-mix(in srgb, ${c} 78%, black))` }} />
}

/** A left-column row: a filter or a group, with its count. */
export function SideRow({ on, icon, label, count, onClick, title }: { on: boolean; icon?: ReactNode; label: string; count?: number; onClick: () => void; title?: string }) {
  return (
    <button onClick={onClick} title={title}
      className={`w-full flex items-center gap-2 h-8 pl-2.5 rounded-md text-body text-left ${on ? 'bg-hover text-primary font-medium' : 'text-secondary hover:bg-hover/60'}`}>
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && <span className="w-7 pr-2.5 text-right font-mono text-label text-tertiary tabular-nums font-normal">{count}</span>}
    </button>
  )
}
