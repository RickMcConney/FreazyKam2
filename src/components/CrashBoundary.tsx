import { Component, type ErrorInfo, type ReactNode } from 'react'
import { RotateCcw, Play } from 'lucide-react'
import { recordCrash, type CrashEntry } from '../util/crashLog'

// Without this, an error thrown while rendering (or in an effect) unmounts the whole
// app and leaves a white page that only a reload gets out of — losing whatever the
// autosave had not caught. The document lives in the zustand stores, outside React,
// so it survives the unmount: CONTINUE mounts the app again over the same drawing.
// The error is shown, and kept (util/crashLog), so the cause can be found.

interface State {
  /** Wrapped, since anything can be thrown, null included. */
  thrown: { error: unknown } | null
  entry: CrashEntry | null
}

export class CrashBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { thrown: null, entry: null }

  // What is drawn NEXT is decided here, before componentDidCatch runs. Left out, the same tree
  // was drawn again, and an error that repeats (most do: the document that broke it is still
  // there) then went past this boundary and unmounted the app: the white page this is here to
  // prevent. The log entry comes a moment later, with the component stack.
  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { thrown: { error } }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({ entry: recordCrash('render', error, info.componentStack ?? undefined) })
  }

  render() {
    const { thrown, entry } = this.state
    if (!thrown) return this.props.children
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-raised text-primary p-6">
        <div className="max-w-2xl w-full space-y-3">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="text-body">
            The app hit an error it could not draw past. Your drawing is still in memory —
            Continue puts the app back over it. If that fails, Reload offers the last autosave.
          </p>
          <div className="flex gap-2">
            <button onClick={() => this.setState({ thrown: null, entry: null })}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-inverse text-on-inverse hover:bg-inverse">
              <Play size={14} /> Continue
            </button>
            <button onClick={() => location.reload()}
              className="flex items-center gap-1.5 px-3 py-1 rounded border border-default hover:bg-hover">
              <RotateCcw size={14} /> Reload
            </button>
          </div>
          <pre className="text-xs whitespace-pre-wrap break-words max-h-[50vh] overflow-auto rounded border border-default p-2 bg-panel select-text">
            {entry?.message ?? String(thrown.error)}
            {entry && entry.hiddenForS !== null ? `\n\nPage had been hidden ${entry.hiddenForS} s, visible again ${entry.sinceVisibleS} s before this.` : ''}
            {entry?.stack ? `\n\n${entry.stack}` : ''}
            {entry?.componentStack ? `\n\nComponents:${entry.componentStack}` : ''}
          </pre>
        </div>
      </div>
    )
  }
}
