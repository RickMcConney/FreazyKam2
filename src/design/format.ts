/** "14m 32s", "0m 48s", "1h 05m": the program's times as the design writes them. */
export function fmtMinSec(s: number | undefined): string {
  if (s === undefined || !(s > 0)) return '–'
  const t = Math.round(s)
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}m ${String(sec).padStart(2, '0')}s`
}
