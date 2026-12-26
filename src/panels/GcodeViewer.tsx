import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Copy, Check, ListStart, PanelLeftClose, Search, ChevronUp, ChevronDown } from 'lucide-react'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { IconButton, cx } from '../ui'
import { useSimStore } from '../store/simStore'
import { getCurrentSegIdx, lineAt } from '../sim/gcodeParser'
import ResumeDialog from '../components/ResumeDialog'
import { axisPieces } from './gcodeTokens'
import { AXIS_COLORS } from '../colors'

const ROW_H = 20  // px per line — matches text-body + leading-5 + py-px

/** `onFold`: where the viewer is a side of its own (Simulate), the way to fold it, in the corner
 *  where the folded strip has its way back. */
export default function GcodeViewer({ onFold }: { onFold?: () => void }) {
  // The text and where its lines start: a line is sliced out only when it scrolls into view.
  const gcode = useSimStore((s) => s.gcode)
  const lineStarts = useSimStore((s) => s.lineStarts)
  const lineCount = lineStarts.length
  const playing = useSimStore((s) => s.playing)

  // Selector returns integer — only causes re-render when line number changes, not every frame
  const currentLineIdx = useSimStore((s) => {
    const idx = getCurrentSegIdx(s.segments, s.elapsedTimeS)
    return idx >= 0 ? (s.segments[idx]?.lineIdx ?? -1) : -1
  })

  // SEARCH: the lines holding the text, case ignored. Finding one scrolls it into view and
  // rings it; it does not move the playhead (a click on the line still does).
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hit, setHit] = useState(0)
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return [] as number[]
    const out: number[] = []
    for (let i = 0; i < lineCount; i++) if (lineAt(gcode, lineStarts, i).toLowerCase().includes(q)) out.push(i)
    return out
  }, [gcode, lineStarts, lineCount, query])
  const hitLine = matches.length > 0 ? matches[Math.min(hit, matches.length - 1)] : -1
  const post = usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId)?.name ?? '').replace(/\s*\(.*\)\s*$/, '')

  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [visibleH, setVisibleH] = useState(132)

  const [copied, setCopied] = useState(false)
  // The line a resume was asked for (1-based) — the highlighted one when the button was pressed.
  const [resumeLine, setResumeLine] = useState<number | null>(null)

  const copyToClipboard = useCallback(() => {
    // The lines as the viewer shows them, so a CRLF program copies out with \n endings.
    const text = useSimStore.getState().gcode.replace(/\r\n/g, '\n')
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }, [])

  const seekToLine = useCallback((lineIdx: number) => {
    const { segments, seekToTime } = useSimStore.getState()
    // Find the first segment at or after this line index
    const seg = segments.find((s) => s.lineIdx >= lineIdx)
    if (seg) seekToTime(seg.startTimeS)
  }, [])

  // Measure actual scroll area height
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setVisibleH(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Keep the current line in view. While playing it is held in the middle; otherwise the
  // view moves only when the line has left it — a seek, a restart choice in the resume
  // panel, Cancel going back to the stop line — so a line clicked in view stays put and
  // scrolling the list by hand is never fought (the line does not change then).
  useEffect(() => {
    const el = scrollRef.current
    if (!el || currentLineIdx < 0) return
    const top = currentLineIdx * ROW_H
    if (!playing && top >= el.scrollTop && top + ROW_H <= el.scrollTop + visibleH) return
    el.scrollTop = Math.max(0, top - visibleH / 2)
  }, [currentLineIdx, playing, visibleH])

  // A search hit is brought into view, in the middle.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || hitLine < 0) return
    el.scrollTop = Math.max(0, hitLine * ROW_H - visibleH / 2)
  }, [hitLine, visibleH])
  const step = (d: number) => matches.length > 0 && setHit((h) => (Math.min(h, matches.length - 1) + d + matches.length) % matches.length)

  const lineNumCh = String(lineCount).length + 1

  const buffer = 6
  const visibleStart = Math.max(0, Math.floor(scrollTop / ROW_H) - buffer)
  const visibleEnd = Math.min(lineCount, Math.ceil((scrollTop + visibleH) / ROW_H) + buffer)
  const totalH = lineCount * ROW_H

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-panel">
      <div className={cx('flex items-center gap-2 h-12 pr-2 border-b border-subtle flex-shrink-0', onFold ? 'pl-2.5' : 'pl-4')}>
        {onFold && <IconButton label="Fold the G-code" size={28} onClick={onFold}><PanelLeftClose size={16} /></IconButton>}
        <span className="text-title font-semibold text-primary">G-code</span>
        <span className="flex-1 min-w-0 truncate text-label text-tertiary font-mono">
          {lineCount.toLocaleString()} lines{post ? ` · ${post}` : ''}
        </span>
        <IconButton label="Search the program" size={28} active={searchOpen}
          onClick={() => { setSearchOpen((o) => !o); if (searchOpen) setQuery('') }}>
          <Search size={16} />
        </IconButton>
        <IconButton label={copied ? 'Copied' : 'Copy the program'} size={28} onClick={copyToClipboard}>
          {copied ? <Check size={16} className="text-ok" /> : <Copy size={16} />}
        </IconButton>
      </div>
      {searchOpen && (
        <div className="flex items-center gap-1.5 px-3 py-2 border-b border-subtle flex-shrink-0">
          <input autoFocus value={query} placeholder="Find in program (e.g. M6, T2, Z-3)"
            onChange={(e) => { setQuery(e.target.value); setHit(0) }}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') step(e.shiftKey ? -1 : 1)
              else if (e.key === 'Escape') { setQuery(''); setSearchOpen(false) }
            }}
            className="flex-1 min-w-0 h-7 rounded-md bg-app border border-default px-2 font-mono text-[12px] text-primary placeholder:text-tertiary focus:outline-none focus:border-strong" />
          <span className="w-14 text-right font-mono text-label text-tertiary tabular">
            {query.trim() ? (matches.length ? `${Math.min(hit, matches.length - 1) + 1}/${matches.length}` : '0') : ''}
          </span>
          <IconButton label="Previous match (Shift+Enter)" size={24} onClick={() => step(-1)}><ChevronUp size={14} /></IconButton>
          <IconButton label="Next match (Enter)" size={24} onClick={() => step(1)}><ChevronDown size={14} /></IconButton>
        </div>
      )}

      {/* Virtual scroll area */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto selection:bg-sky-500/40 selection:text-inherit"
        onScroll={(e) => setScrollTop((e.currentTarget).scrollTop)}
        onCopy={(e) => {
          const sel = window.getSelection()
          if (!sel) return
          e.preventDefault()
          e.clipboardData.setData('text/plain', sel.toString())
        }}
      >
        {/* Full-height spacer so the scrollbar is correctly sized */}
        <div style={{ height: totalH, position: 'relative' }}>
          {/* Only the visible window is rendered */}
          <div style={{ position: 'absolute', top: visibleStart * ROW_H, width: '100%' }}>
            {Array.from({ length: Math.max(0, visibleEnd - visibleStart) }, (_, i) => {
              const lineIdx = visibleStart + i
              const line = lineAt(gcode, lineStarts, lineIdx)
              const isActive = lineIdx === currentLineIdx
              return (
                <div
                  key={lineIdx}
                  style={{ height: ROW_H }}
                  onClick={() => seekToLine(lineIdx)}
                  className={cx(
                    'flex items-center pl-3 pr-3 font-mono text-[12px] cursor-pointer overflow-hidden whitespace-nowrap border-l-2',
                    isActive ? 'bg-tint-select-bg border-tint-select-fg' : 'border-transparent hover:bg-hover',
                    lineIdx === hitLine && 'outline outline-1 -outline-offset-1 outline-warn',
                  )}
                >
                  <span className={cx('shrink-0 text-right select-none mr-3 tabular', isActive ? 'text-tint-select-fg' : 'text-tertiary')} style={{ minWidth: `${lineNumCh}ch` }}>
                    {lineIdx + 1}
                  </span>
                  <span className={isActive ? 'text-primary' : 'text-secondary'}>
                    {/* Axis words in the axes' own colours, as the canvas draws them. */}
                    {axisPieces(line).map((p, k) => p.axis
                      ? <span key={k} style={{ color: AXIS_COLORS[p.axis] }}>{p.text}</span>
                      : p.text)}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {/* Where the playhead is, and restarting a job from there. Not while playing: the
          line would be gone by the time the button was pressed. */}
      <div className="flex items-center gap-2 h-9 px-4 border-t border-subtle flex-shrink-0 text-label text-tertiary">
        <span className="flex-1 truncate">{playing ? 'Following the playhead' : 'Synced to playhead'}</span>
        {!playing && currentLineIdx >= 0 && (
          <button onClick={() => setResumeLine(currentLineIdx + 1)}
            className="flex items-center gap-1 text-secondary hover:text-primary"
            title="Restart the job: carry on from the highlighted line, redo its pass or part, or skip to the next part">
            <ListStart size={14} />Resume here
          </button>
        )}
        <span className="font-mono tabular">Ln {currentLineIdx >= 0 ? (currentLineIdx + 1).toLocaleString() : '—'}</span>
      </div>
      {resumeLine !== null && <ResumeDialog key={resumeLine} gcode={gcode} line={resumeLine} onClose={() => setResumeLine(null)} />}
    </div>
  )
}
