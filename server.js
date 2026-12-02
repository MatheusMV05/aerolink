import http from 'node:http'
import sea from 'node:sea'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { Resolver } from 'node:dns/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocketServer } from 'ws'
import { cleanUp, update } from './update.js'

const MAX_VIEWERS = 20
const key = randomBytes(12).toString('base64url')
const packaged = sea.isSea()
if (packaged && process.argv.includes('--version')) {
  writeSync(1, __VERSION__)
  process.exit()
}
const embedded = name => Buffer.from(sea.getRawAsset(name))
const read = f => packaged ? embedded(f) : readFileSync(new URL(`./public/${f}`, import.meta.url))
const frutiger = () => packaged ? embedded('frutiger.css') : readFileSync(fileURLToPath(import.meta.resolve('@frutiger.js/core/styles.css')))
if (packaged) {
  const env = join(dirname(process.execPath), '.env')
  if (existsSync(env)) process.loadEnvFile(env)
}
const files = {
  '/host.js': ['text/javascript', read('host.js')],
  '/viewer.js': ['text/javascript', read('viewer.js')],
  '/audience.js': ['text/javascript', read('audience.js')],
  '/style.css': ['text/css', read('style.css')],
  '/chat.js': ['text/javascript', read('chat.js')],
  '/frutiger.css': ['text/css', frutiger()],
  '/favicon.ico': ['image/x-icon', read('favicon.ico')],
  '/icon.png': ['image/png', read('icon.png')],
  ...(packaged && { '/licencas.txt': ['text/plain', embedded('licencas.txt')] }),
}
const hostPage = read('host.html')
const viewerPage = read('viewer.html')

// Tunnelled requests also come from 127.0.0.1, so the Host header (kept by cloudflared) tells them apart.
const isLocal = req => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') && !req.headers['cf-connecting-ip']

const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0]
  const [type, body] = path === '/' ? ['text/html', isLocal(req) ? hostPage : viewerPage] : Object.hasOwn(files, path) ? files[path] : []
  if (!body) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': 'no-store',
    // Both keep the project's first name, which installed copies rely on to find each other and their files.
    'X-App': 'screenshare',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'",
  }).end(body)
})

const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]
const { TURN_KEY_ID, TURN_KEY_API_TOKEN } = process.env
let ice = { servers: stun, until: 0 }
async function iceServers() {
  if (!TURN_KEY_ID || !TURN_KEY_API_TOKEN || Date.now() < ice.until) return ice.servers
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(TURN_KEY_ID)}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 86400 }),
      signal: AbortSignal.timeout(4000),
    })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    ice = { servers: (await r.json()).iceServers, until: Date.now() + 12 * 3600e3 }
  } catch (e) {
    console.error('TURN indisponível, usando só STUN:', e.message)
    ice = { servers: stun, until: Date.now() + 60e3 }
  }
  return ice.servers
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 })
const viewers = new Map()
let host = null
let link = null
let updated = null
const send = (ws, msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg))

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {})
  const reject = status => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`)
  let url, origin
  try {
    url = new URL(req.url, 'http://x')
    origin = new URL(req.headers.origin).host
  } catch { return reject('400 Bad Request') }
  // Without the Origin check any website could talk to the host socket on localhost.
  if (origin !== req.headers.host) return reject('403 Forbidden')
  const local = isLocal(req)
  const isHost = url.pathname === '/host'
  const allowed = isHost ? local : url.pathname === '/view' && url.searchParams.get('key') === key
  if (!allowed) return reject('403 Forbidden')
  wss.handleUpgrade(req, socket, head, ws => {
    ws.alive = true
    ws.on('pong', () => { ws.alive = true })
    ws.on('error', () => {})
    if (isHost) onHost(ws)
    else onViewer(ws)
  })
})

function onMessage(ws, fn) {
  ws.on('message', raw => {
    let msg
    try { msg = JSON.parse(raw) } catch { return }
    if (msg && typeof msg === 'object') fn(msg)
  })
}

async function onHost(ws) {
  host?.close(4001)
  host = ws
  onMessage(ws, ({ to, ...msg }) => {
    if (ws !== host) return
    if (msg.type === 'name') ws.name = text(msg.name, 40)
    else if (msg.type === 'chat') say(ws, { text: msg.text, name: ws.name || 'Apresentador', author: 'host', host: true })
    else send(viewers.get(to), msg)
  })
  ws.on('close', () => {
    if (ws !== host) return
    host = null
    for (const v of viewers.values()) send(v, { type: 'stop' })
  })
  const servers = await iceServers()
  send(ws, { type: 'ready', iceServers: servers, key, link, updated })
  send(ws, history('host'))
  for (const [id, v] of viewers) send(ws, { type: 'join', id, info: v.info })
}

const text = (v, max) => typeof v === 'string' ? v.replace(/\p{C}/gu, '').trim().slice(0, max) : ''
// Chat keeps emoji joiners, so it drops only control characters and text-direction overrides.
const chatText = v => typeof v === 'string' ? v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').trim().slice(0, 500) : ''
const messages = []
const forReader = ({ author, ...m }, reader) => ({ ...m, mine: author === reader })
const history = reader => ({ type: 'history', messages: messages.map(m => forReader(m, reader)) })
const authorOf = (ws, id) => ws.info?.cid || id

function say(ws, { text: raw, name, author, host: isHost }) {
  const text = chatText(raw)
  if (!text) return
  const now = Date.now()
  ws.recent = (ws.recent ?? []).filter(t => now - t < 5000)
  if (ws.recent.length >= 5) return send(ws, { type: 'chat-refused', text })
  ws.recent.push(now)
  const m = { author, name, text, at: now, host: isHost }
  messages.push(m)
  if (messages.length > 200) messages.shift()
  send(host, { type: 'chat', ...forReader(m, 'host') })
  for (const [id, v] of viewers) if (v.info) send(v, { type: 'chat', ...forReader(m, authorOf(v, id)) })
}

const cleanInfo = info => ({
  name: text(info?.name, 40),
  device: text(info?.device, 40),
  cid: /^[0-9a-f]{32}$/.test(info?.cid) ? info.cid : '',
  hidden: info?.hidden === true,
})

async function onViewer(ws) {
  if (viewers.size >= MAX_VIEWERS) return ws.close(4002)
  const id = randomUUID()
  viewers.set(id, ws)
  onMessage(ws, ({ type, sid, description, candidate, info, text: said }) => {
    if (type === 'chat' && ws.info) say(ws, { text: said, name: ws.info.name || 'Visitante', author: authorOf(ws, id), host: false })
    if (type === 'info') {
      const first = !ws.info
      // The cid is fixed for the connection so nobody can switch identity midway.
      ws.info = { ...cleanInfo(info), ...(!first && { cid: ws.info.cid }) }
      if (first) send(ws, history(authorOf(ws, id)))
      send(host, { type, id, info: ws.info })
    }
    if (type === 'signal') send(host, { type, from: id, sid, description, candidate })
  })
  ws.on('close', () => {
    viewers.delete(id)
    send(host, { type: 'leave', id })
  })
  const servers = await iceServers()
  send(ws, { type: 'ready', iceServers: servers })
  if (ws.readyState === 1) send(host, { type: 'join', id, info: ws.info, iceServers: servers })
}

// Also keeps the tunnel from dropping idle sockets.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue }
    ws.alive = false
    ws.ping()
  }
}, 20e3)

// Opening the link before its DNS record exists caches the failure, so ask the authoritative servers (no cache) first.
async function waitForDns(hostname) {
  const deadline = Date.now() + 40e3
  const dns = new Resolver({ timeout: 3000, tries: 1 })
  try {
    const ns = await dns.resolveNs('trycloudflare.com')
    dns.setServers((await Promise.all(ns.slice(0, 2).map(n => dns.resolve4(n)))).flat())
  } catch { return sleep(15e3) }
  while (Date.now() < deadline) {
    try { return await dns.resolve4(hostname) } catch { await sleep(1000) }
  }
}

const windows = process.platform === 'win32'

// A program cannot run from inside the executable, so the tunnel is unpacked once per version.
function unpackTunnel() {
  const data = embedded('cloudflared')
  const dir = windows ? join(process.env.LOCALAPPDATA, 'screenshare') : join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'aerolink')
  const file = join(dir, `cloudflared-${createHash('sha256').update(data).digest('hex').slice(0, 16)}${windows ? '.exe' : ''}`)
  // Compare the contents: a half-written or swapped file must not run.
  if (existsSync(file) && readFileSync(file).equals(data)) return file
  mkdirSync(dir, { recursive: true })
  const part = `${file}.${process.pid}.part`
  writeFileSync(part, data, { mode: 0o755 })
  renameSync(part, file)
  return file
}

async function startTunnel(port) {
  const { Tunnel, bin, install, use } = await import('cloudflared')
  if (packaged) use(unpackTunnel())
  else if (!existsSync(bin)) await install(bin)
  let current
  const open = () => {
    const tunnel = current = Tunnel.quick(`http://127.0.0.1:${port}`)
    let url
    current.once('url', u => { url = u })
    current.once('connected', async () => {
      await waitForDns(new URL(url).hostname)
      if (tunnel !== current || tunnel.process.exitCode !== null) return
      link = `${url}/#${key}`
      console.log('Link para enviar:', link)
      send(host, { type: 'link', link })
    })
    current.on('error', e => console.error('Túnel:', e.message))
    current.once('exit', () => {
      link = null
      send(host, { type: 'link', link })
      console.error('Túnel caiu; criando um novo link em 5s...')
      setTimeout(open, 5000)
    })
  }
  process.on('exit', () => current?.stop())
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit())
  open()
}

async function keepUpdated() {
  while (!updated) {
    try {
      updated = await update({ feed: __FEED__, version: __VERSION__, exe: process.execPath })
    } catch (e) { console.error('Não foi possível atualizar:', e.message) }
    if (!updated) await sleep(6 * 3600e3)
  }
  console.log(`Versão ${updated} instalada. Ela será usada na próxima vez que você abrir o app.`)
  send(host, { type: 'update', updated })
}

// An absolute path, because Windows would first look for explorer.exe next to this executable.
const openBrowser = url => windows
  ? execFile(join(process.env.SystemRoot, 'explorer.exe'), [url], () => {})
  : execFile('xdg-open', [url], () => {})
const shouldOpen = packaged ? !process.argv.includes('--no-open') : process.argv.includes('--open')
const wanted = Number(process.env.PORT ?? 3000)

server.on('error', async e => {
  if (e.code === 'EADDRINUSE') {
    const local = `http://localhost:${wanted}`
    const r = await fetch(local, { signal: AbortSignal.timeout(2000) }).catch(() => null)
    if (r?.headers.get('x-app') !== 'screenshare') return server.listen(0, '127.0.0.1')
    console.log('O app já está aberto. Use a janela do navegador.')
    if (shouldOpen) openBrowser(local)
  } else console.error(e.message)
  // Leave the message readable before the console window closes.
  setTimeout(() => process.exit(1), packaged ? 5000 : 500)
})
server.once('listening', () => {
  const { port } = server.address()
  const local = `http://localhost:${port}`
  console.log(`Abra ${local} para compartilhar`)
  if (packaged) {
    cleanUp(process.execPath)
    keepUpdated()
    console.log(`AeroLink ${__VERSION__}`)
  }
  if (packaged) console.log('Deixe esta janela aberta. Feche-a para encerrar.')
  if (shouldOpen) openBrowser(local)
  if (!process.env.NO_TUNNEL) startTunnel(port).catch(e => console.error('Não foi possível criar o link público:', e.message))
})
server.listen(wanted, '127.0.0.1')
