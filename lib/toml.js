function splitKey(raw) {
  const parts = []
  let current = ''
  let quote = null
  for (const ch of raw.trim()) {
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '.') {
      parts.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  parts.push(current.trim())
  return parts
}

function parseValue(src, i) {
  while (/\s/.test(src[i])) i++
  const ch = src[i]
  if (src.startsWith('"""', i) || src.startsWith("'''", i)) {
    const q = src.slice(i, i + 3)
    const end = src.indexOf(q, i + 3)
    return [src.slice(i + 3, end).replace(/^\n/, ''), end + 3]
  }
  if (ch === '"') {
    let out = ''
    i++
    while (src[i] !== '"') {
      if (src[i] === '\\') {
        const next = src[i + 1]
        out += { n: '\n', t: '\t', '"': '"', '\\': '\\' }[next] ?? next
        i += 2
      } else {
        out += src[i++]
      }
    }
    return [out, i + 1]
  }
  if (ch === "'") {
    const end = src.indexOf("'", i + 1)
    return [src.slice(i + 1, end), end + 1]
  }
  if (ch === '[') {
    const arr = []
    i++
    while (true) {
      while (/[\s,]/.test(src[i]) || src[i] === '#') {
        if (src[i] === '#') i = src.indexOf('\n', i)
        else i++
      }
      if (src[i] === ']') return [arr, i + 1]
      const [value, next] = parseValue(src, i)
      arr.push(value)
      i = next
    }
  }
  if (ch === '{') {
    const obj = {}
    i++
    while (true) {
      while (/[\s,]/.test(src[i])) i++
      if (src[i] === '}') return [obj, i + 1]
      const eq = src.indexOf('=', i)
      const keys = splitKey(src.slice(i, eq))
      const [value, next] = parseValue(src, eq + 1)
      setPath(obj, keys, value)
      i = next
    }
  }
  const match = /^[^\s,\]}#]+/.exec(src.slice(i))
  const token = match ? match[0] : ''
  const end = i + token.length
  if (token === 'true') return [true, end]
  if (token === 'false') return [false, end]
  const num = Number(token.replace(/_/g, ''))
  return [Number.isNaN(num) ? token : num, end]
}

function setPath(obj, keys, value) {
  let target = obj
  for (const k of keys.slice(0, -1)) target = target[k] ??= {}
  target[keys.at(-1)] = value
}

export function parseToml(src) {
  const root = {}
  let table = root
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (ch === '#') {
      i = src.indexOf('\n', i)
      if (i < 0) break
      continue
    }
    if (ch === '[') {
      const isArray = src[i + 1] === '['
      const end = src.indexOf(isArray ? ']]' : ']', i)
      const keys = splitKey(src.slice(i + (isArray ? 2 : 1), end))
      if (isArray) {
        let parent = root
        for (const k of keys.slice(0, -1)) parent = parent[k] ??= {}
        const list = parent[keys.at(-1)] ??= []
        table = {}
        list.push(table)
      } else {
        table = root
        for (const k of keys) table = table[k] ??= {}
      }
      i = end + (isArray ? 2 : 1)
      continue
    }
    const eq = src.indexOf('=', i)
    if (eq < 0) break
    const keys = splitKey(src.slice(i, eq))
    const [value, next] = parseValue(src, eq + 1)
    setPath(table, keys, value)
    i = next
  }
  return root
}

const quoteKey = k => /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)

function formatValue(v) {
  if (Array.isArray(v)) return `[${v.map(formatValue).join(', ')}]`
  if (v && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${quoteKey(k)} = ${formatValue(x)}`).join(', ')} }`
  if (typeof v === 'string') return JSON.stringify(v)
  return String(v)
}

export function tomlTable(header, obj) {
  const lines = [`[${header.map(quoteKey).join('.')}]`]
  for (const [k, v] of Object.entries(obj)) lines.push(`${quoteKey(k)} = ${formatValue(v)}`)
  return lines.join('\n')
}

export function removeTomlTable(src, header) {
  const lines = src.split('\n')
  const out = []
  let skipping = false
  for (const line of lines) {
    const m = /^\s*\[\[?([^\]]+)\]\]?\s*(#.*)?$/.exec(line)
    if (m) {
      const keys = splitKey(m[1])
      skipping = header.every((h, idx) => keys[idx] === h)
    }
    if (!skipping) out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n')
}
