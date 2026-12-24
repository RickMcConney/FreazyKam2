// What the folding sections share — the tool boxes of the CAM forms (ToolSection in
// machine/shared) and the Stock, Job and machine profile sections. One idea: a closed section lists the values
// inside it, so folding a panel up tidies it without hiding anything.
import { useFormDefaultsStore } from '../store/formDefaultsStore'

export interface SectionValue {
  label: string
  value: string
  /** Not the default: drawn in blue, so a setting left from the last job shows. `to` is the
   *  default as this list would show it, and `reset` puts it back. */
  changed?: false | { to: string; reset: () => void }
  /** Too long for half the width. */
  wide?: boolean
  /** How a one-line summary words it. Left out: only named there when it is not the default. */
  short?: string
}

type OpenSections = Record<string, unknown> | null | undefined
/** Is it open? Of sections that open ONE AT A TIME (`oneOf`, in order), the first left open:
 *  what is remembered may be from when they opened together. */
export function sectionOpen(open: OpenSections, id: string, defaultOpen: boolean, oneOf?: readonly string[]): boolean {
  const is = (s: string) => (open?.[s] as boolean | undefined) ?? defaultOpen
  return is(id) && !oneOf?.slice(0, oneOf.indexOf(id)).some(is)
}
/** What to remember once it is opened or closed: opening one closes the others of its set. */
export function sectionsAfter(open: OpenSections, id: string, nowOpen: boolean, oneOf?: readonly string[]): Record<string, unknown> {
  return { ...open, ...(nowOpen ? Object.fromEntries((oneOf ?? []).map((s) => [s, false])) : {}), [id]: nowOpen }
}

/** A closed section in a line or two: the settings that say what the cut is (`short`), and every
 *  other one that is NOT its default, by name — so nothing left from the last job is hidden. */
export function summaryOf(values: SectionValue[]): { label: string; text: string; to?: string }[] {
  return values.flatMap(({ label, value, short, changed }) =>
    (short || changed ? [{ label, text: short ?? `${label} ${value}`, ...(changed ? { to: changed.to } : {}) }] : []))
}

/** Open or closed, remembered per section id. */
export function useOpenSection(id: string, defaultOpen = false, oneOf?: readonly string[]): [boolean, () => void] {
  const open = useFormDefaultsStore((s) => sectionOpen(s.defaults.openSections, id, defaultOpen, oneOf))
  const toggle = () => {
    const { load, save } = useFormDefaultsStore.getState()
    save('openSections', sectionsAfter(load('openSections'), id, !open, oneOf))
  }
  return [open, toggle]
}

const SECTION_TITLE_CLS = 'text-section uppercase text-tertiary'

/**
 * A section's title with the arrow that says it opens, as a folder in a tree has it: in front of
 * the title and in proportion to it, so the two are read together. A solid triangle, not a
 * chevron, which at this size looks like the dropdowns' own arrows just below. `open` left out:
 * nothing to open, and the arrow's space is kept so every title lines up. The row it sits in
 * must be a `group`: the arrow lights up with the whole line, which is what is clickable.
 */
export function SectionTitle({ title, open }: { title: string; open?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <svg width={13} height={13} viewBox="0 0 10 10" aria-hidden
        className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''} ${open === undefined ? 'invisible' : ''} fill-icon group-hover:fill-icon-strong`}>
        <path d="M2 0.8 L9 5 L2 9.2 Z" />
      </svg>
      <span className={SECTION_TITLE_CLS}>{title}</span>
    </span>
  )
}

/** A closed section as `summaryOf` words it, blue where it is not the default. */
export function ValueSummary({ values }: { values: SectionValue[] }) {
  return (
    <span className="block text-body leading-snug text-secondary">
      {summaryOf(values).map((v, i) => (
        <span key={v.label}>
          {i > 0 && <span className="text-tertiary"> · </span>}
          <span title={v.to === undefined ? v.label : `${v.label}. Default: ${v.to}`}
            className={`whitespace-nowrap ${v.to === undefined ? '' : 'text-tint-select-fg'}`}>{v.text}</span>
        </span>
      ))}
    </span>
  )
}

/** A closed section's values, two to a row where there is room and one where there is not (the
 *  narrow panel beside the tool list), so no label is cut short. The value is the larger: it is
 *  what gets read, and a label at its size does not fit beside it ("Step Down 4.50 mm"). */
export function ValueList({ values }: { values: SectionValue[] }) {
  return (
    <span className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-2.5 gap-y-0.5 min-w-0">
      {values.map((v) => (
        <span key={v.label} className={`flex items-baseline justify-between gap-1 min-w-0 ${v.wide ? 'col-span-full' : ''}`} title={v.changed ? `Default: ${v.changed.to}` : undefined}>
          <span className="text-label text-secondary truncate">{v.label}</span>
          <span className={`text-body whitespace-nowrap ${v.changed ? 'text-tint-select-fg' : 'text-primary'}`}>{v.value}</span>
        </span>
      ))}
    </span>
  )
}
