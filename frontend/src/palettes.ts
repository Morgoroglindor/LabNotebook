// Colour palettes: 20 choices for the notebook's own colours (the main colour of buttons and headings, the highlight of
// section rules and timers, links), each with a light and a dark version, laid over the light / dark theme. The pale
// tints are mixed from them. LC viewer and Xpectra pages keep their programs' colours. Kept in this browser.
import { useEffect, useState } from 'react'

interface Tones { accent: string; accent2: string; link: string }
export interface Palette { id: string; name: string; light: Tones; dark: Tones }

export const PALETTES: Palette[] = [
  { id: 'graphite', name: 'Graphite', light: { accent: '#3A3F47', accent2: '#F06A2A', link: '#C2410C' }, dark: { accent: '#C5CAD3', accent2: '#F38A4F', link: '#FF9B5E' } },
  { id: 'ocean', name: 'Ocean', light: { accent: '#1D4E89', accent2: '#00A6A6', link: '#1565C0' }, dark: { accent: '#8DB8EC', accent2: '#4FD1C5', link: '#90CAF9' } },
  { id: 'forest', name: 'Forest', light: { accent: '#2F5D3A', accent2: '#C08A1E', link: '#2E7D32' }, dark: { accent: '#9CCBA6', accent2: '#E6B450', link: '#A5D6A7' } },
  { id: 'plum', name: 'Plum', light: { accent: '#5B2A6E', accent2: '#E0597B', link: '#7B1FA2' }, dark: { accent: '#CFA6E0', accent2: '#F48FB1', link: '#CE93D8' } },
  { id: 'crimson', name: 'Crimson', light: { accent: '#8B1E2D', accent2: '#D98E04', link: '#B71C1C' }, dark: { accent: '#F2A0A8', accent2: '#FFC045', link: '#FF8A80' } },
  { id: 'teal', name: 'Teal', light: { accent: '#0F5E63', accent2: '#F2994A', link: '#00796B' }, dark: { accent: '#7FD1CC', accent2: '#F6B26B', link: '#80CBC4' } },
  { id: 'indigo', name: 'Indigo', light: { accent: '#303F9F', accent2: '#FF7043', link: '#3949AB' }, dark: { accent: '#A9B4F5', accent2: '#FF9E7A', link: '#9FA8DA' } },
  { id: 'amber', name: 'Amber', light: { accent: '#6D4C1A', accent2: '#F2A900', link: '#A0522D' }, dark: { accent: '#E8C48A', accent2: '#FFCC4D', link: '#FFB74D' } },
  { id: 'slate', name: 'Slate blue', light: { accent: '#3D4E66', accent2: '#5FA8D3', link: '#2C6FB0' }, dark: { accent: '#B4C3D8', accent2: '#8CC8EA', link: '#90BFEA' } },
  { id: 'rose', name: 'Rose', light: { accent: '#7A2E4A', accent2: '#E8A0A8', link: '#AD1457' }, dark: { accent: '#EBA9C2', accent2: '#F7C4CA', link: '#F48FB1' } },
  { id: 'olive', name: 'Olive', light: { accent: '#4B5320', accent2: '#B5651D', link: '#6B7A1E' }, dark: { accent: '#C6CF8F', accent2: '#E39B5B', link: '#D4E157' } },
  { id: 'copper', name: 'Copper', light: { accent: '#7C3E1D', accent2: '#2A9D8F', link: '#A84B1F' }, dark: { accent: '#EDB38F', accent2: '#5CCFC0', link: '#FFAB76' } },
  { id: 'lagoon', name: 'Lagoon', light: { accent: '#00566E', accent2: '#8BC34A', link: '#00838F' }, dark: { accent: '#7ACBE0', accent2: '#AED581', link: '#80DEEA' } },
  { id: 'grape', name: 'Grape', light: { accent: '#4A2C82', accent2: '#00B4A0', link: '#5E35B1' }, dark: { accent: '#B9A3EA', accent2: '#4DD8C6', link: '#B39DDB' } },
  { id: 'sage', name: 'Sage', light: { accent: '#4E6151', accent2: '#C97B63', link: '#557A5C' }, dark: { accent: '#B8CCBB', accent2: '#E3A28C', link: '#A9CDB0' } },
  { id: 'midnight', name: 'Midnight', light: { accent: '#1F2A44', accent2: '#E6B800', link: '#2F4A8A' }, dark: { accent: '#AFBCE0', accent2: '#FFD84D', link: '#9DB4F0' } },
  { id: 'coral', name: 'Coral', light: { accent: '#9C3D2E', accent2: '#3FA7A0', link: '#C0442E' }, dark: { accent: '#F5A897', accent2: '#6FD1CA', link: '#FF8F7A' } },
  { id: 'mint', name: 'Mint', light: { accent: '#1E6B52', accent2: '#7E57C2', link: '#1B8A63' }, dark: { accent: '#8EDCC0', accent2: '#B39DDB', link: '#7FE0BD' } },
  { id: 'sand', name: 'Sand', light: { accent: '#6B5B3E', accent2: '#3E7CB1', link: '#8C6D2F' }, dark: { accent: '#DCCAA5', accent2: '#7DB3E0', link: '#E5C788' } },
  { id: 'berry', name: 'Berry', light: { accent: '#6A1B4D', accent2: '#2196A6', link: '#8E2468' }, dark: { accent: '#E59AC6', accent2: '#5CC5D3', link: '#F28CC4' } },
]

const KEY = 'labnotebook.palette'
const EVENT = 'labnotebook-palette'

export function paletteId() { return localStorage.getItem(KEY) || 'graphite' }

/** Sets the chosen palette's colours for the current light / dark theme (on <html>, over the stylesheet's). */
export function applyPalette(id = paletteId()) {
  const p = PALETTES.find(x => x.id === id) || PALETTES[0]
  const root = document.documentElement
  const dark = root.dataset.theme === 'dark'
  const t = dark ? p.dark : p.light
  const set = (k: string, v: string) => root.style.setProperty(k, v)
  set('--accent', t.accent)
  set('--accent-fg', t.accent)
  set('--accent2', t.accent2)
  set('--link', t.link)
  set('--accent-soft', `color-mix(in srgb, ${t.accent} ${dark ? 22 : 12}%, ${dark ? '#1A1D21' : '#FFFFFF'})`)
  set('--on-accent', dark ? '#15171A' : '#FFFFFF')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#121417' : p.light.accent)
}

export function setPalette(id: string) {
  localStorage.setItem(KEY, id)
  applyPalette(id)
  window.dispatchEvent(new Event(EVENT))
}

export function usePalette() {
  const [id, setId] = useState(paletteId())
  useEffect(() => {
    const on = () => setId(paletteId())
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  return id
}
