/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { execSync } from 'child_process'
import { VitePWA } from 'vite-plugin-pwa'
import { docsPlugin } from './build/docsPlugin'
import { subpathPlugin } from './build/subpathPlugin'

// Where the site is served from: '/' at the root of a domain, or a subfolder such as a
// GitHub project page (BASE_PATH=/FreazyKamNewUI/, set by the deploy workflow).
const BASE = `/${(process.env.BASE_PATH ?? '/').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/')
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The date shown in the status bar ("FreazyKam MM/DD/YYYY") is the date of the commit
// being built. It is read at build time rather than written into a source file: the
// old repo stamped src/version.ts from a local pre-commit hook, and hooks are not
// cloned, so the date froze the day the project moved. `git log` works in the Pages
// workflow's shallow checkout too (HEAD is always fetched). Outside a git checkout
// it falls back to today.
function commitDate(): string {
  try {
    return execSync('git log -1 --format=%cd --date=format:%m/%d/%Y', { encoding: 'utf-8' }).trim()
  } catch {
    const d = new Date()
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`
  }
}

// jspoly.js has require() calls guarded by DISABLE_REQUIRE=true (dead code).
// Rolldown resolves them statically at the native level before JS transforms run,
// so we intercept at the load hook and strip them before rolldown parses the file.
// Must be in both plugins[] and worker.plugins() since the worker bundle is separate.
const jspolyPlugin = {
  name: 'stub-jspoly-dead-requires',
  enforce: 'pre' as const,
  load(id: string) {
    if (!id.includes('jspoly.js') || id.includes('?')) return null
    const code = readFileSync(id, 'utf-8')
    return { code: code.replace(/require\(['"][^'"]+['"]\)/g, '({})') }
  },
}

// The CAM pipeline runs in a Web Worker (src/workers/worker.ts), which Vite bundles
// as a separate module graph. HMR on the main thread never reaches it, so editing
// src/cam/* would leave the worker running stale code until a manual full reload.
// Force a full reload whenever a worker-graph file changes so the worker restarts.
const reloadWorkerGraph = {
  name: 'full-reload-worker-graph',
  handleHotUpdate({ file, server }: { file: string; server: { ws: { send: (p: unknown) => void } } }) {
    if (/\/src\/(cam|workers)\//.test(file)) {
      server.ws.send({ type: 'full-reload' })
      return []
    }
  },
}

// The site is four things at one origin (freazykam.com):
//   /       the landing page   — index.html, plain HTML, no React
//   /app/   the CAM app        — app/index.html, the Vite/React entry
//   /docs/  the user guide     — rendered from docs/*.md by docsPlugin at build time
//   /help/  the help pages     — rendered from help/**/*.md by the same plugin
// `base` is '/' because a custom domain serves from the root; it was '/FreazyKam2/'
// while the only home was the project page at rickmcconney.github.io.
export default defineConfig({
  base: BASE,
  define: {
    __BUILD_DATE__: JSON.stringify(commitDate()),
  },
  plugins: [
    react(), jspolyPlugin, reloadWorkerGraph, docsPlugin(), subpathPlugin(BASE),
    // Only the worker and the manifest come from here. Registering it and the update
    // prompt are src/pwa, on purpose: see the header of src/pwa/updater.ts.
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      // The app only. The landing page, /help/ and /docs/ stay plain web pages. The CAM
      // worker sits outside this scope in /assets/ but is one self-contained file that the
      // page loads, so it comes from the cache all the same; an offline test proves that.
      scope: `${BASE}app/`,
      manifest: {
        id: `${BASE}app/`,
        name: 'FreazyKam',
        short_name: 'FreazyKam',
        description: 'CNC CAM for makers and woodworkers: draw, generate and simulate toolpaths, and export G-code.',
        start_url: `${BASE}app/`,
        scope: `${BASE}app/`,
        display: 'standalone',
        background_color: '#171717',
        theme_color: '#171717',
        icons: [
          { src: `${BASE}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${BASE}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${BASE}icons/maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // assets/*.woff2 are the interface fonts (@fontsource, imported by main.tsx).
        // Fonts because a Text shape cannot be drawn without one; textures because the 3D
        // view needs them. Both load on demand, so nothing else would ever cache them
        // before the first time they are wanted with no internet.
        globPatterns: ['app/index.html', 'assets/*.{js,css,woff2}', 'fonts/*', 'textures/**/*.jpg', 'icons/*', 'favicon.*', 'logo-*.png'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: `${BASE}app/index.html`,
        navigateFallbackAllowlist: [new RegExp(`^${esc(BASE)}app/`)],
        // Waits for src/pwa to send SKIP_WAITING: a new version never takes over by itself.
        skipWaiting: false,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // 'verbose' names every test as it passes; the default reporter collapses a
    // passing file to one line, which says nothing about what was checked.
    reporters: ['verbose'],
    coverage: {
      provider: 'v8',
      // text = table in the terminal, html = browsable report in coverage/.
      reporter: ['text', 'html'],
      // .tsx is deliberately out: tests are logic-only in a node environment
      // (no jsdom), so React/Konva components can never be covered and would
      // only drag the percentage down. Same for the worker entry and the
      // vendored jspoly.
      include: ['src/**/*.ts'],
      // A .tsx that a test happens to IMPORT is reported even though `include`
      // never picked it up, so it has to be excluded outright — otherwise the
      // 13 machine forms sit in the table at 0% and flatten the headline number.
      exclude: ['src/**/*.test.ts', 'src/**/*.d.ts', 'src/vite-env.d.ts', 'src/**/jspoly.js', 'src/**/*.tsx'],
    },
  },
  worker: {
    plugins: () => [jspolyPlugin],
  },
  build: {
    // Vite's own list, but Safari from 15.4 and not 16.4: iPads that stop at iPadOS 15 are still in
    // use. It rewrites syntax only; oldBrowsers.test.ts keeps out what it cannot rewrite.
    target: ['chrome111', 'edge111', 'firefox114', 'safari15.4'],
    rollupOptions: {
      // Two HTML entries. The landing page is listed first so it is the site root.
      input: {
        landing: resolve(__dirname, 'index.html'),
        app: resolve(__dirname, 'app/index.html'),
      },
      output: {
        manualChunks(id: string) {
          if (id.includes('/react/') || id.includes('/react-dom/')) return 'react'
          if (id.includes('/konva/') || id.includes('/react-konva/')) return 'konva'
          if (id.includes('/three/')) return 'three'
        },
      },
    },
  },
})
