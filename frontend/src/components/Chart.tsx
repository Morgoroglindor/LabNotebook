import { useEffect, useRef } from 'react'
import { figColors, useDark } from '../theme'
import { figureButtons } from '../figure'

/** A Plotly chart drawn like the desktop programs' matplotlib plots: a full frame, ticks inside, no zero lines,
 *  the theme's figure colours. onClickX gets the x of a click (to move a cursor); wheel zoom, box zoom by dragging,
 *  double-click resets, as in LC viewer and Xpectra. */
export interface ChartProps {
  data: any[]
  layout?: Record<string, any>
  height?: number
  onClickX?: (x: number) => void
  grid?: boolean
  className?: string
}

let plotlyPromise: Promise<any> | null = null
export const loadPlotly = () => (plotlyPromise ??= import('plotly.js-dist-min').then(m => m.default ?? m))

export function axisStyle(dark: boolean, grid = false) {
  const c = figColors(dark)
  return {
    showline: true, mirror: 'ticks', linecolor: c.fg, linewidth: 1, ticks: 'inside', ticklen: 5, tickcolor: c.fg,
    zeroline: false, showgrid: grid, gridcolor: c.grid, automargin: true, title: { standoff: 6 },
    tickfont: { size: 11.5 }, exponentformat: 'SI' as const,
  }
}

export default function Chart({ data, layout = {}, height = 320, onClickX, grid = false, className }: ChartProps) {
  const el = useRef<HTMLDivElement>(null)
  const dark = useDark()
  const clickRef = useRef(onClickX)
  clickRef.current = onClickX

  useEffect(() => {
    let alive = true
    loadPlotly().then(Plotly => {
      if (!alive || !el.current) return
      const c = figColors(dark)
      const ax = axisStyle(dark, grid)
      const merge = (base: any, extra: any) => ({ ...base, ...(extra || {}), title: { ...base.title, ...(extra?.title || {}) } })
      const full = {
        height, margin: { l: 58, r: 18, t: 30, b: 44 }, paper_bgcolor: c.bg, plot_bgcolor: c.bg,
        font: { family: 'Segoe UI, Arial, sans-serif', color: c.fg, size: 12 }, showlegend: false,
        hovermode: 'x', hoverlabel: { font: { size: 11 } }, dragmode: 'zoom',
        ...layout,
        title: layout.title ? { x: 0.01, xanchor: 'left', font: { size: 13 }, ...layout.title } : undefined,
        xaxis: merge(ax, layout.xaxis), yaxis: merge(ax, layout.yaxis),
        ...(layout.yaxis2 ? { yaxis2: merge({ ...ax, mirror: false }, layout.yaxis2) } : {}),
      }
      Plotly.react(el.current, data, full, {
        responsive: true, displaylogo: false, scrollZoom: true,
        modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'], toImageButtonOptions: { format: 'svg', scale: 1 },
        modeBarButtonsToAdd: figureButtons(() => String(layout.title?.text || '')),
      })
      const gd = el.current as any
      if (!gd.__clickBound) {
        gd.__clickBound = true
        gd.on('plotly_click', (ev: any) => {
          const p = ev?.points?.[0]
          if (p && typeof p.x === 'number') clickRef.current?.(p.x)
        })
      }
    })
    return () => { alive = false }
  }, [data, layout, height, dark, grid])

  useEffect(() => () => { const gd = el.current; if (gd) loadPlotly().then(P => P.purge(gd)) }, [])

  return <div ref={el} className={className} style={{ height, cursor: onClickX ? 'crosshair' : undefined }} />
}

/** tab10, matplotlib's default cycle (LC viewer colours its peaks with it). */
export const TAB10 = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf']

export function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
