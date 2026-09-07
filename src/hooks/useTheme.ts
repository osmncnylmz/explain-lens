import { useCallback, useEffect, useState } from 'react'
import type { ThemeMode } from '../analysis/heat'

export type ThemePreference = 'light' | 'dark' | 'system'

const STORAGE_KEY = 'explain-lens:theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

function readStoredPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    // Private browsing modes can throw on access rather than return null.
    return 'system'
  }
}

function readSystemMode(): ThemeMode {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches
    ? 'dark'
    : 'light'
}

export interface ThemeState {
  preference: ThemePreference
  /** What is actually on screen once `system` is resolved. */
  mode: ThemeMode
  setPreference: (preference: ThemePreference) => void
}

/**
 * Follows `prefers-color-scheme` until the user picks a side, then remembers
 * that choice. `index.html` applies the same logic inline before first paint,
 * so this hook never causes a flash - it only keeps the attribute in sync.
 */
export function useTheme(): ThemeState {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference)
  const [systemMode, setSystemMode] = useState<ThemeMode>(readSystemMode)

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(DARK_QUERY)
    const onChange = (event: MediaQueryListEvent): void => {
      setSystemMode(event.matches ? 'dark' : 'light')
    }
    media.addEventListener('change', onChange)
    return () => {
      media.removeEventListener('change', onChange)
    }
  }, [])

  const mode: ThemeMode = preference === 'system' ? systemMode : preference

  useEffect(() => {
    document.documentElement.dataset.theme = mode
  }, [mode])

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next)
    try {
      if (next === 'system') localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Persisting is a convenience; the session still works without it.
    }
  }, [])

  return { preference, mode, setPreference }
}
