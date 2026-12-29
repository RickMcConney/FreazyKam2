import { useCallback, useSyncExternalStore } from 'react'

/** Does the window match this media query, kept up to date as it is resized or turned. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const m = window.matchMedia(query)
    m.addEventListener('change', changed)
    return () => m.removeEventListener('change', changed)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}
