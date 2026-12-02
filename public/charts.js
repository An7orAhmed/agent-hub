import { esc, fmt, tip } from './core.js'

export function legend(series) {
  if (series.length < 2) return ''
  return `<div class="legend">${series.map(s => `<span><i style="background:var(${s.color})"></i>${esc(s.label)}</span>`).join('')}</div>`
}

export function stackedBars(rows, series, { height = 220, label = r => r.date, width = 1000 } = {}) {
  if (!rows.length) return ''
  const id = `c${Math.random().toString(36).slice(2, 8)}`
  const pad = { l: 44, r: 6, t: 8, b: 24 }
  const totals = rows.map(r => series.reduce((s, x) => s + (r[x.key] || 0), 0))
  const max = Math.max(...totals, 1)
  const ticks = niceTicks(max)
  const top = ticks.at(-1)
  const plotW = width - pad.l - pad.r
  const plotH = height - pad.t - pad.b
  const step = plotW / rows.length
  const barW = Math.max(2, Math.min(28, step - 2))
  const y = v => pad.t + plotH - (v / top) * plotH
  const labelEvery = Math.ceil(rows.length / 8)
  let marks = ''
  rows.forEach((r, i) => {
    const x = pad.l + i * step + (step - barW) / 2
    let base = 0
    const parts = series.filter(s => r[s.key] > 0)
    parts.forEach((s, k) => {
      const v = r[s.key]
      const y0 = y(base)
      const y1 = y(base + v)
      const h = Math.max(1, y0 - y1 - (k > 0 ? 2 : 0))
      const isTop = k === parts.length - 1
      const rad = isTop ? Math.min(4, barW / 2, h) : 0
      marks += isTop
        ? `<path d="M${x},${y1 + h} V${y1 + rad} Q${x},${y1} ${x + rad},${y1} H${x + barW - rad} Q${x + barW},${y1} ${x + barW},${y1 + rad} V${y1 + h} Z" fill="var(${s.color})"/>`
        : `<rect x="${x}" y="${y1}" width="${barW}" height="${h}" fill="var(${s.color})"/>`
      base += v
    })
    marks += `<rect class="hit" data-i="${i}" x="${pad.l + i * step}" y="${pad.t}" width="${step}" height="${plotH}"/>`
  })
  const grid = ticks.map(t => `<line class="grid-line" x1="${pad.l}" x2="${width - pad.r}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join('')
  const xLabels = rows.map((r, i) => i % labelEvery === 0 ? `<text class="axis" x="${pad.l + i * step + step / 2}" y="${height - 6}" text-anchor="middle">${esc(label(r))}</text>` : '').join('')
  queueMicrotask(() => {
    const el = document.getElementById(id)
    if (!el) return
    el.addEventListener('mousemove', e => {
      const i = e.target.dataset?.i
      if (i == null) return tip(null)
      const r = rows[i]
      const lines = series.map(s => `<div class="r"><span><i style="background:var(${s.color})"></i> ${esc(s.label)}</span><b>${fmt(r[s.key] || 0)}</b></div>`).join('')
      tip(`<div style="margin-bottom:4px;font-weight:600">${esc(r.date)}</div>${lines}${series.length > 1 ? `<div class="r muted"><span>Total</span><b>${fmt(totals[i])}</b></div>` : ''}`, e)
    })
    el.addEventListener('mouseleave', () => tip(null))
  })
  return `${legend(series)}<div class="chart" id="${id}"><svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Daily tokens">${grid}${marks}${xLabels}</svg></div>`
}

function niceTicks(max) {
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw)
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}

export function hbars(rows, { label, value, title = r => label(r), limit = 8 } = {}) {
  const top = rows.slice(0, limit)
  const rest = rows.slice(limit)
  if (rest.length) top.push({ __other: true, n: rest.length, v: rest.reduce((s, r) => s + value(r), 0) })
  const max = Math.max(...top.map(r => r.__other ? r.v : value(r)), 1)
  return top.map(r => {
    const v = r.__other ? r.v : value(r)
    const name = r.__other ? `Other (${r.n})` : label(r)
    return `<div class="hbar"><span class="ellipsis" title="${esc(r.__other ? name : title(r))}">${esc(name)}</span><div class="track"><div class="fill" style="width:${(v / max) * 100}%"></div></div><span class="val">${fmt(v)}</span></div>`
  }).join('')
}
