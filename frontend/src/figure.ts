// A plot as a figure for a paper or thesis: the same data drawn again off screen in one house style (white, black
// axes with inside ticks, Arial 8 pt, no grid, no title, one journal column: 8.5 cm wide) and saved as SVG (vector:
// for the journal or Word) or PNG at 600 dpi. Used by every plot's toolbar (the two last buttons).
const CM = 96 / 2.54                                           // CSS pixels per cm

export interface FigureOptions { format: 'svg' | 'png'; widthCm?: number; heightCm?: number; name?: string }

function slug(s: string) {
  return (s || 'figure').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'figure'
}

export async function exportFigure(gd: any, opts: FigureOptions) {
  const Plotly = await import('plotly.js-dist-min').then(m => m.default ?? m) as any
  const w = Math.round((opts.widthCm ?? 8.5) * CM), h = Math.round((opts.heightCm ?? 6.4) * CM)
  const black = '#000000'
  const axis = (a: any = {}) => ({
    ...a, showline: true, mirror: 'ticks', linecolor: black, linewidth: 0.75, ticks: 'inside', ticklen: 3, tickwidth: 0.75,
    tickcolor: black, showgrid: false, zeroline: false, automargin: true, tickfont: { size: 10.7, color: black },
    title: { ...(a.title || {}), font: { size: 10.7, color: black }, standoff: 4 },
  })
  const src = gd.layout || {}
  const data = (gd.data || []).map((src: any) => {
    const t: any = {}
    for (const [k, v] of Object.entries(src)) if (v !== undefined && !k.startsWith('_')) t[k] = v
    if (t.type === 'scattergl') t.type = 'scatter'                                     // vector output needs SVG traces
    if (t.line) t.line = { ...t.line, width: Math.max(1, Math.min(t.line.width ?? 1.5, 1.5)) }
    if (t.marker) t.marker = { ...t.marker, size: Math.min(t.marker.size ?? 6, 5) }
    return t
  })
  const layout: any = {
    width: w, height: h, margin: { l: 42, r: 8, t: 8, b: 34 }, paper_bgcolor: '#ffffff', plot_bgcolor: '#ffffff',
    font: { family: 'Arial, Helvetica, sans-serif', size: 10.7, color: black },
    showlegend: data.filter((t: any) => t.showlegend !== false && t.name).length > 1,
    legend: { font: { size: 9.3, color: black }, bgcolor: 'rgba(255,255,255,0)', borderwidth: 0, x: 1, xanchor: 'right', y: 1, yanchor: 'top' },
    xaxis: axis(src.xaxis), yaxis: axis(src.yaxis), shapes: (src.shapes || []).map((s: any) => ({ ...s, line: { ...(s.line || {}), color: '#888888', width: 0.75 } })),
    annotations: (src.annotations || []).map((a: any) => ({ ...a, font: { ...(a.font || {}), size: 8, color: black } })),
  }
  if (src.yaxis2) layout.yaxis2 = { ...axis(src.yaxis2), mirror: false }
  // keep the zoom the user chose
  for (const k of ['xaxis', 'yaxis']) if (src[k]?.range && !src[k]?.autorange) layout[k].range = src[k].range
  if (src.xaxis?.autorange === 'reversed') {                       // an NMR spectrum: δ to the right, no intensity axis
    layout.xaxis.autorange = 'reversed'
    layout.yaxis = { ...layout.yaxis, visible: false }
    layout.xaxis.mirror = false
    layout.margin = { ...layout.margin, l: 10, r: 10, t: 22 }
  }
  const div = document.createElement('div')
  div.style.position = 'fixed'; div.style.left = '-10000px'
  document.body.appendChild(div)
  try {
    await Plotly.newPlot(div, data, layout, { staticPlot: true })
    const url: string = await Plotly.toImage(div, { format: opts.format, width: w, height: h, scale: opts.format === 'png' ? 600 / 96 : 1 })
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug(opts.name || src.title?.text || '')}.${opts.format}`
    a.click()
  } finally {
    Plotly.purge(div)
    div.remove()
  }
}

/** The two toolbar buttons, for Plotly's config.modeBarButtonsToAdd. */
export function figureButtons(name?: () => string) {
  const icon = (path: string) => ({ width: 1000, height: 1000, path })
  const doc = 'M200 50h420l180 180v720h-600z M600 60v190h190 M300 450h400 M300 600h400 M300 750h250'
  return [
    { name: 'Figure for a paper (SVG, 8.5 cm)', icon: icon(doc), click: (gd: any) => exportFigure(gd, { format: 'svg', name: name?.() }) },
    { name: 'Figure for a paper (PNG, 600 dpi, 8.5 cm)', icon: icon('M100 150h800v700h-800z M180 750l220-300 160 200 120-140 140 240z M700 330a60 60 0 1 0 1 0'),
      click: (gd: any) => exportFigure(gd, { format: 'png', name: name?.() }) },
  ]
}
