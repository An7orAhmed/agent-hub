import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const fields = Object.fromEntries(fs.readFileSync(0, 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))

const token = user => {
  try {
    return execFileSync('gh', ['auth', 'token', '-h', fields.host, ...(user ? ['-u', user] : [])], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim()
  } catch {
    return ''
  }
}

if (process.argv[2] === 'get' && fields.host === 'github.com') {
  const owner = (fields.path || '').split('/')[0]
  const own = owner && token(owner)
  const secret = own || token()
  if (secret) process.stdout.write(`username=${own ? owner : 'x-access-token'}\npassword=${secret}\n`)
}
