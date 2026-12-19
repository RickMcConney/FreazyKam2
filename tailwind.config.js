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
        icon: { DEFAULT: v('icon-default'), strong: v('icon-strong'), inverse: v('icon-inverse') },
        // Machine and canvas meanings.
        ok:     v('status-ok'),
        warn:   v('status-warn'),
        danger: v('status-danger'),
        info:   v('status-info'),
        axis: { x: v('axis-x'), y: v('axis-y'), z: v('axis-z') },
        op: {
          profile: v('op-profile'), pocket: v('op-pocket'), drill: v('op-drill'),
          vcarve: v('op-vcarve'), surface: v('op-surface'), inlay: v('op-inlay'),
          tabs: v('op-tabs'), path: v('op-path'),
        },
        tint: {
          'select-bg': v('tint-select-bg'), 'select-fg': v('tint-select-fg'),
          'ok-bg': v('tint-ok-bg'), 'ok-fg': v('tint-ok-fg'), 'ok-text': v('tint-ok-text'),
          'warn-bg': v('tint-warn-bg'), 'warn-fg': v('tint-warn-fg'),
          'vcarve-bg': v('tint-vcarve-bg'), 'vcarve-fg': v('tint-vcarve-fg'),
          'profile-bg': v('tint-profile-bg'),
        },
        rapid: v('canvas-rapid'),
        stock: { fill: v('material-stock-fill'), edge: v('material-stock-edge'), label: v('material-stock-label') },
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
      fontSize: {
        title:   ['15px', { lineHeight: '20px', fontWeight: '600' }],
        body:    ['13px', { lineHeight: '18px' }],
        label:   ['12px', { lineHeight: '16px' }],
        section: ['11px', { lineHeight: '14px', letterSpacing: '0.6px', fontWeight: '600' }],
        readout: ['12px', { lineHeight: '16px' }],
        dro:     ['34px', { lineHeight: '40px' }],
      },
    },
  },
  plugins: [],
}
