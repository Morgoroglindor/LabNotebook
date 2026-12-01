import { useEffect, useRef } from 'react'
import type { Plot as PlotData } from '../api'
import { figureButtons } from '../figure'

/** One plot of a dataset preview (chromatogram, spectrum, TIC, kinetics) drawn with Plotly: zoom by dragging a box,
 *  double-click to reset, hover for values. Plotly is loaded on first use. */
export default function Plot({ plot, height = 340 }: { plot: PlotData; height?: number }) {
  const el = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    let Plotly: any
    import('plotly.js-dist-min').then(mod => {
      if (!alive || !el.current) return
      Plotly = mod.default ?? mod
      const dark = document.documentElement.dataset.theme === 'dark'
      const fg = dark ? '#d6dbe4' : '#1f2937', grid = dark ? '#2d3441' : '#e5e7eb'
      const many = plot.traces.length > 8
      const data = plot.traces.map(t => ({
        x: t.x, y: t.y, name: t.name, type: 'scattergl', mode: 'lines', line: { width: many ? 1 : 1.5 },
        hovertemplate: `%{x:.4g}, %{y:.4g}<extra>${t.name}</extra>`,
      }))
      const maxY = Math.max(...plot.traces.flatMap(t => t.y.filter((v): v is number => v !== null)))
      const annotations = (plot.marks || []).map(m => ({
        x: m.x, y: maxY, yref: 'y', text: m.label, showarrow: false, yshift: 10, font: { size: 10, color: fg },
        ...(plot.xreverse ? { textangle: -90, yanchor: 'bottom', yshift: 4 } : {}),                   // NMR: labels upright over the peaks
      }))
      const shapes = (plot.marks || []).map(m => ({
        type: 'line', x0: m.x, x1: m.x, yref: 'paper', y0: 0, y1: 1, line: { color: grid, width: 1, dash: 'dot' },
      }))
      const layout = {
        height, margin: { l: 64, r: 16, t: 36, b: 48 }, title: { text: plot.title, font: { size: 14 } },
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', font: { color: fg, size: 12 },
        xaxis: { title: { text: plot.xlabel }, gridcolor: grid, zeroline: false, autorange: plot.xreverse ? 'reversed' : true },
        yaxis: { title: { text: plot.ylabel }, gridcolor: grid, zeroline: false, ...(plot.xreverse ? { showticklabels: false } : {}) },
        showlegend: plot.traces.length > 1 && plot.traces.length <= 12, legend: { orientation: 'h', y: -0.25 },
        annotations, shapes,
      }
      Plotly.react(el.current, data, layout, { responsive: true, displaylogo: false, toImageButtonOptions: { format: 'svg' }, modeBarButtonsToAdd: figureButtons(() => plot.title) })
    })
    return () => { alive = false; if (Plotly && el.current) Plotly.purge(el.current) }
  }, [plot, height])

  return (
    <figure className="plot">
      <div ref={el} style={{ height }} />
      {plot.note && <figcaption className="muted small">{plot.note}</figcaption>}
    </figure>
  )
}
