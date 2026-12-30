// Colours, radii and spacing come from the design tokens (src/tokens.css, generated from the
// FigCraft file by build/gen-tokens.mjs). Each colour is an RGB triple in a CSS variable, so
// opacity modifiers keep working: `bg-panel/90`, `border-strong/50`.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  // The theme is an attribute on <html>, set by App's useTheme (and before first paint by
  // app/index.html). `dark:` variants still work for the few places that need them.
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        // Surfaces as plain colour names, so ring-, divide- and from- can use them too.
        app:     v('bg-app'),
        canvas:  v('bg-canvas'),
        panel:   v('bg-panel'),
        raised:  v('bg-raised'),
        hover:   v('bg-hover'),
        inverse: v('bg-inverse'),
        // Text, borders and icons. `text-primary`, `border-default`, `text-icon`.
        primary:   v('text-primary'),
        secondary: v('text-secondary'),
        tertiary:  v('text-tertiary'),
        'on-inverse': v('text-inverse'),
        subtle:  v('border-subtle'),
        default: v('border-default'),
        strong:  v('border-strong'),
        icon: { DEFAULT: v('icon-default'), strong: v('icon-strong') },
        // Machine and canvas meanings.
        ok:     v('status-ok'),
        warn:   v('status-warn'),
        danger: v('status-danger'),
        'danger-fill': v('status-danger-fill'), // a filled button, under text-white
        info:   v('status-info'),
        axis: { x: v('axis-x'), y: v('axis-y'), z: v('axis-z') },
        tint: {
          'select-bg': v('tint-select-bg'), 'select-fg': v('tint-select-fg'),
          'ok-bg': v('tint-ok-bg'), 'ok-text': v('tint-ok-text'),
          'warn-bg': v('tint-warn-bg'), 'warn-fg': v('tint-warn-fg'),
        },
      },
      borderColor: {
        DEFAULT: v('border-default'),
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        DEFAULT: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      // The design's type scale (00 Foundations).
      // Tailwind's own xs and sm in px like the rest: the rem is bigger under a finger (index.css).
      fontSize: {
        xs:      ['12px', { lineHeight: '16px' }],
        sm:      ['14px', { lineHeight: '20px' }],
        title:   ['15px', { lineHeight: '20px', fontWeight: '600' }],
        body:    ['13px', { lineHeight: '18px' }],
        label:   ['12px', { lineHeight: '16px' }],
        section: ['11px', { lineHeight: '14px', letterSpacing: '0.6px', fontWeight: '600' }],
      },
    },
  },
  // A finger does not hover: a tap would leave the hover look on. What hover shows, `touch:` shows
  // all the time.
  future: { hoverOnlyWhenSupported: true },
  plugins: [({ addVariant }) => addVariant('touch', '@media (pointer: coarse)')],
}
