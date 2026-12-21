// The pen's five curve types as tile icons: each draws its kind of line through the same
// sort of points (the dots), so the tiles read side by side. 24 × 24, stroked in
// currentColor like the lucide icons around them.
import type { ReactNode } from 'react'

const Dots = ({ at }: { at: [number, number][] }) => <>{at.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={1.6} fill="currentColor" stroke="none" />)}</>

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)

export const LinearIcon = () => (
  <Icon><path d="M4 18 L10 8 L15 15 L20 6" /><Dots at={[[4, 18], [10, 8], [15, 15], [20, 6]]} /></Icon>
)

/** Two end points and their handles. */
export const BezierIcon = () => (
  <Icon>
    <path d="M4 18 C8 4 16 20 20 6" />
    <path d="M4 18 L8 4 M20 6 L16 20" strokeWidth={1} opacity={0.6} />
    <Dots at={[[4, 18], [20, 6]]} />
    <rect x={6.8} y={2.8} width={2.4} height={2.4} fill="currentColor" stroke="none" opacity={0.8} />
    <rect x={14.8} y={18.8} width={2.4} height={2.4} fill="currentColor" stroke="none" opacity={0.8} />
  </Icon>
)

/** Catmull-Rom through the linear icon's points. */
export const CatmullRomIcon = () => (
  <Icon>
    <path d="M4 18 C5.5 15.5 7.25 8.75 10 8 C12.75 7.25 12.5 15.5 15 15 C17.5 14.5 18.75 8.25 20 6" />
    <Dots at={[[4, 18], [10, 8], [15, 15], [20, 6]]} />
  </Icon>
)

/** A cubic spline: the same kind of points, a rounder wave. */
export const SplineIcon = () => (
  <Icon>
    <path d="M3 15 C5 10 6.5 7 9 7 C12 7 12.5 17 15 17 C17.5 17 19 13 21 9" />
    <Dots at={[[3, 15], [9, 7], [15, 17], [21, 9]]} />
  </Icon>
)

/** Circular arcs, meeting at the middle point. */
export const ArcIcon = () => (
  <Icon>
    <path d="M3 15 A4.5 4.5 0 0 1 12 15 A4.5 4.5 0 0 0 21 15" />
    <Dots at={[[3, 15], [12, 15], [21, 15]]} />
  </Icon>
)
