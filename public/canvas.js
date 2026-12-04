const MIN = 0.25
const MAX = 2.5

export function createCanvas(viewport, world, { onMove, onDrag, onDragEnd, onTap } = {}) {
  const view = { x: 0, y: 0, k: 1 }
  const pointers = new Map()
  let pan = null
  let drag = null
  let pinch = null

  const apply = () => {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`
    const size = 24 * view.k
    viewport.style.backgroundSize = `${size}px ${size}px`
    viewport.style.backgroundPosition = `${view.x}px ${view.y}px`
    onMove?.(view)
  }

  const toWorld = (cx, cy) => {
    const r = viewport.getBoundingClientRect()
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k }
  }

  function zoomAt(cx, cy, factor) {
    const r = viewport.getBoundingClientRect()
    const k = Math.min(MAX, Math.max(MIN, view.k * factor))
    const px = cx - r.left
    const py = cy - r.top
    view.x = px - ((px - view.x) * k) / view.k
    view.y = py - ((py - view.y) * k) / view.k
    view.k = k
    apply()
  }

  viewport.addEventListener('wheel', e => {
    e.preventDefault()
    const pinch = e.ctrlKey || e.metaKey
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY
    zoomAt(e.clientX, e.clientY, Math.exp(-Math.max(-120, Math.min(120, delta)) * (pinch ? 0.01 : 0.002)))
  }, { passive: false })

  viewport.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (e.target.closest('button, a, input, textarea, select, [data-nodrag]')) return
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    viewport.setPointerCapture(e.pointerId)
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: view.k }
      pan = null
      drag = null
      return
    }
    const node = e.target.closest('[data-node]')
    if (node && node.dataset.draggable !== 'false') {
      const p = toWorld(e.clientX, e.clientY)
      drag = { id: node.dataset.node, el: node, sx: e.clientX, sy: e.clientY, ox: p.x - Number(node.dataset.x), oy: p.y - Number(node.dataset.y), moved: false }
      return
    }
    pan = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false, node: node?.dataset.node || null }
  })

  viewport.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, (pinch.k * (dist / pinch.dist)) / view.k)
      return
    }
    if (drag) {
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return
      drag.moved = true
      drag.el.classList.add('dragging')
      const p = toWorld(e.clientX, e.clientY)
      onDrag?.(drag.id, p.x - drag.ox, p.y - drag.oy)
      return
    }
    if (pan) {
      if (!pan.moved && Math.hypot(e.clientX - pan.sx, e.clientY - pan.sy) < 4) return
      pan.moved = true
      viewport.classList.add('panning')
      view.x = pan.vx + e.clientX - pan.sx
      view.y = pan.vy + e.clientY - pan.sy
      apply()
    }
  })

  const end = e => {
    if (!pointers.has(e.pointerId)) return
    pointers.delete(e.pointerId)
    if (pointers.size < 2) pinch = null
    viewport.classList.remove('panning')
    if (drag) {
      const done = drag
      drag = null
      done.el.classList.remove('dragging')
      if (done.moved) onDragEnd?.(done.id)
      else onTap?.(done.id, e)
    }
    if (pan) {
      if (!pan.moved) onTap?.(pan.node, e)
      pan = null
    }
  }
  viewport.addEventListener('pointerup', end)
  viewport.addEventListener('pointercancel', end)

  function fit(box, pad = 80) {
    const r = viewport.getBoundingClientRect()
    if (!box || !r.width) return
    const k = Math.min(MAX, Math.max(MIN, Math.min((r.width - pad * 2) / Math.max(1, box.w), (r.height - pad * 2) / Math.max(1, box.h))))
    view.k = Math.min(k, 1.1)
    view.x = r.width / 2 - (box.x + box.w / 2) * view.k
    view.y = r.height / 2 - (box.y + box.h / 2) * view.k
    apply()
  }

  function focus(x, y, k = Math.max(view.k, 0.9), at = 0.5) {
    const r = viewport.getBoundingClientRect()
    view.k = k
    view.x = r.width / 2 - x * k
    view.y = r.height * at - y * k
    world.classList.add('animate')
    apply()
    setTimeout(() => world.classList.remove('animate'), 350)
  }

  const zoomBy = factor => {
    const r = viewport.getBoundingClientRect()
    world.classList.add('animate')
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor)
    setTimeout(() => world.classList.remove('animate'), 250)
  }

  let lastWidth = viewport.clientWidth
  let settle = 0
  new ResizeObserver(() => {
    const width = viewport.clientWidth
    const shift = (width - lastWidth) / 2
    lastWidth = width
    if (!width || !shift) return
    const smooth = Math.abs(shift) > 60
    if (smooth) {
      world.classList.add('animate')
      clearTimeout(settle)
      settle = setTimeout(() => world.classList.remove('animate'), 350)
    }
    view.x += shift
    apply()
  }).observe(viewport)

  apply()
  return { view, fit, focus, zoomBy, apply, isDragging: () => Boolean(drag?.moved) }
}
