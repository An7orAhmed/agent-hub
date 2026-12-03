import { icon } from './icons.js'
import { esc, api, toast } from './core.js'

let seq = 0

const readBase64 = file => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] || '')
  r.onerror = () => reject(new Error('Could not read file'))
  r.readAsDataURL(file)
})

export const attachButton = () => `<button type="button" class="btn sm icon attach-btn" title="Attach files or paste an image">${icon('clip')}</button>`
export const attachList = () => '<div class="attach-list" hidden></div>'

export function bindAttach({ button, list, field, items = [] }) {
  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true })

  const render = () => {
    list.hidden = !items.length
    list.innerHTML = items.map(i => `<span class="att ${i.busy ? 'busy' : ''}" data-att="${i.id}" title="${esc(i.name)}">
      ${i.url ? `<img src="${i.url}" alt="">` : icon('file')}<span class="ellipsis">${esc(i.name)}</span>
      <button type="button" class="att-x" data-rm="${i.id}" title="Remove">${icon('x')}</button></span>`).join('')
  }

  async function upload(item, file) {
    try {
      const out = await api('/api/attachments', { method: 'POST', body: { name: item.name, type: file.type, data: await readBase64(file) } })
      item.path = out.path
    } catch (e) {
      toast(e.message, 'bad')
      items.splice(items.indexOf(item), 1)
    }
    item.busy = false
    render()
  }

  function add(files) {
    for (const file of files) {
      const image = file.type.startsWith('image/')
      const ext = (file.type.split('/')[1] || 'bin').replace('jpeg', 'jpg')
      const item = { id: ++seq, name: file.name || `pasted.${ext}`, url: image ? URL.createObjectURL(file) : null, busy: true }
      items.push(item)
      upload(item, file)
    }
    render()
  }

  button.addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    add([...input.files])
    input.value = ''
  })
  field.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])]
    if (!files.length) return
    e.preventDefault()
    add(files)
  })
  field.addEventListener('dragover', e => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
  })
  field.addEventListener('drop', e => {
    const files = [...(e.dataTransfer?.files || [])]
    if (!files.length) return
    e.preventDefault()
    add(files)
  })
  list.addEventListener('click', e => {
    const id = Number(e.target.closest('[data-rm]')?.dataset.rm)
    if (!id) return
    const i = items.findIndex(x => x.id === id)
    if (i < 0) return
    if (items[i].url) URL.revokeObjectURL(items[i].url)
    items.splice(i, 1)
    render()
  })
  render()

  return {
    paths: () => items.filter(i => i.path).map(i => i.path),
    busy: () => items.some(i => i.busy),
    count: () => items.length,
    clear: () => {
      for (const i of items) if (i.url) URL.revokeObjectURL(i.url)
      items.length = 0
      render()
    }
  }
}

export const filesHtml = files => files?.length ? `<div class="att-row">${files.map(f => f.image
  ? `<a href="/api/attachments/raw?path=${encodeURIComponent(f.path)}" target="_blank" rel="noopener" class="att-img" title="${esc(f.name)}"><img src="/api/attachments/raw?path=${encodeURIComponent(f.path)}" alt="${esc(f.name)}" loading="lazy"></a>`
  : `<span class="att">${icon('file')}<span class="ellipsis">${esc(f.name)}</span></span>`).join('')}</div>` : ''
