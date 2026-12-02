import crypto from 'node:crypto'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_PAYLOAD = 1024 * 1024
const clients = new Set()

function encode(opcode, payload) {
  const len = payload.length
  const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
  head[0] = 0x80 | opcode
  if (len < 126) head[1] = len
  else if (len < 65536) {
    head[1] = 126
    head.writeUInt16BE(len, 2)
  } else {
    head[1] = 127
    head.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([head, payload])
}

function decode(buf) {
  if (buf.length < 2) return null
  const opcode = buf[0] & 0x0f
  const masked = buf[1] & 0x80
  let len = buf[1] & 0x7f
  let offset = 2
  if (len === 126) {
    if (buf.length < 4) return null
    len = buf.readUInt16BE(2)
    offset = 4
  } else if (len === 127) {
    if (buf.length < 10) return null
    len = Number(buf.readBigUInt64BE(2))
    offset = 10
  }
  if (len > MAX_PAYLOAD) return { opcode: 8, payload: Buffer.alloc(0), size: buf.length }
  const maskAt = offset
  if (masked) offset += 4
  if (buf.length < offset + len) return null
  const payload = Buffer.from(buf.subarray(offset, offset + len))
  if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[maskAt + (i % 4)]
  return { opcode, payload, size: offset + len }
}

function send(client, data) {
  if (client.socket.destroyed) return
  client.socket.write(encode(1, Buffer.from(JSON.stringify(data))))
}

export function broadcast(data) {
  const frame = encode(1, Buffer.from(JSON.stringify(data)))
  for (const c of clients) if (!c.socket.destroyed) c.socket.write(frame)
}

export const clientCount = () => clients.size

export function handleUpgrade(req, socket, { allowed, onConnect }) {
  const key = req.headers['sec-websocket-key']
  const origin = (req.headers.origin || '').replace(/^https?:\/\//, '')
  if (!allowed.has(req.headers.host || '') || !allowed.has(origin) || !key || req.headers.upgrade?.toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    return
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  socket.setNoDelay(true)
  const client = { socket, alive: true }
  clients.add(client)
  let buf = Buffer.alloc(0)
  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk])
    for (let frame = decode(buf); frame; frame = decode(buf)) {
      buf = buf.subarray(frame.size)
      if (frame.opcode === 8) {
        socket.end(encode(8, Buffer.alloc(0)))
        clients.delete(client)
        return
      }
      if (frame.opcode === 9) socket.write(encode(10, frame.payload))
      if (frame.opcode === 10) client.alive = true
    }
  })
  const drop = () => clients.delete(client)
  socket.on('close', drop)
  socket.on('error', drop)
  onConnect?.(data => send(client, data))
}

setInterval(() => {
  for (const c of clients) {
    if (!c.alive) {
      c.socket.destroy()
      clients.delete(c)
      continue
    }
    c.alive = false
    if (!c.socket.destroyed) c.socket.write(encode(9, Buffer.alloc(0)))
  }
}, 25000).unref()
