// Light / dark / follow-system, as the ◐ button of LC viewer and Xpectra. The choice is kept in this browser.
import { useEffect, useState } from 'react'
import { applyPalette } from './palettes'

export type ThemeChoice = 'light' | 'dark' | 'system'
const KEY = 'labnotebook.theme'
const EVENT = 'labnotebook-theme'

export function themeChoice(): ThemeChoice {
  const v = localStorage.getItem(KEY)
  return v === 'light' || v === 'dark' ? v : 'system'
}

export function isDark(choice = themeChoice()) {
  return choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
}

export function applyTheme(choice = themeChoice()) {
  document.documentElement.dataset.theme = isDark(choice) ? 'dark' : 'light'
  applyPalette()                                       // the chosen palette, in its light or dark version
  window.dispatchEvent(new Event(EVENT))
}

export function setTheme(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice)
  applyTheme(choice)
}

export function cycleTheme() {
  const order: ThemeChoice[] = ['system', 'light', 'dark']
  setTheme(order[(order.indexOf(themeChoice()) + 1) % order.length])
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme())

/** Re-renders when the theme changes; returns whether it is dark now. */
export function useDark() {
  const [dark, setDark] = useState(isDark())
  useEffect(() => {
    const on = () => setDark(document.documentElement.dataset.theme === 'dark')
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  return dark
}

export function useThemeChoice() {
  const [choice, setChoice] = useState(themeChoice())
  useEffect(() => {
    const on = () => setChoice(themeChoice())
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  return choice
}

/** The plot colours of the desktop programs (theme.py: fig_bg, fig_fg, fig_grid, ink), per theme. */
export function figColors(dark: boolean) {
  return dark
    ? { bg: '#1B1C21', fg: '#E6E6EA', grid: '#3f4046', ink: '#F2F2F4', muted: '#A0A6B1' }
    : { bg: '#FFFFFF', fg: '#000000', grid: '#e0e0e0', ink: '#222222', muted: '#6B6F78' }
}
