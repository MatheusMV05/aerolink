import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { WebSocket } from 'ws'

const PORT = 38471
let proc
before(async () => {
  proc = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT, NO_TUNNEL: '1', TURN_KEY_ID: '' } })
  await once(proc.stdout, 'data')
})
after(() => proc.kill())

const tunnel = { host: 'x.trycloudflare.com', origin: 'https://x.trycloudflare.com' }
const open = (path, headers = {}) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}${path}`, { headers: { host: `localhost:${PORT}`, origin: `http://localhost:${PORT}`, ...headers } })
  const queue = [], waiters = []
  ws.on('message', d => {
    const m = JSON.parse(d)
    if (waiters.length) waiters.shift()(m)
    else queue.push(m)
  })
  ws.next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise(r => waiters.push(r))
  return ws
}
const refused = async ws => {
  const [e] = await once(ws, 'error')
  assert.match(e.message, /403/)
}

test('rejects host from the tunnel, foreign origins and wrong keys', async () => {
  await refused(open('/host', tunnel))
  await refused(open('/host', { 'cf-connecting-ip': '1.2.3.4' }))
  await refused(open('/host', { origin: 'https://evil.example' }))
  await refused(open('/view?key=wrong', tunnel))
})

test('relays signalling, stamps the sender and reports join, leave and stop', async () => {
  const host = open('/host')
  const { key } = await host.next()
  assert.equal((await host.next()).type, 'history')
  const a = open(`/view?key=${key}`, tunnel)
  assert.equal((await a.next()).type, 'ready')
  const { type, id } = await host.next()
  assert.equal(type, 'join')
  host.send(JSON.stringify({ type: 'signal', to: id, sid: 's', description: 'offer' }))
  assert.deepEqual(await a.next(), { type: 'signal', sid: 's', description: 'offer' })
  a.send('not json')
  a.send('null')
  a.send(JSON.stringify({ type: 'leave', id: 'forged' }))
  a.send(JSON.stringify({ type: 'signal', from: 'forged', sid: 's', description: 'answer' }))
  assert.deepEqual(await host.next(), { type: 'signal', from: id, sid: 's', description: 'answer' })
  a.send(JSON.stringify({ type: 'info', info: { name: ` ${'x'.repeat(60)}\u202e`, device: 7, hidden: 'yes', extra: 1 } }))
  assert.deepEqual(await host.next(), { type: 'info', id, info: { name: 'x'.repeat(40), device: '', cid: '', hidden: false } })
  assert.deepEqual(await a.next(), { type: 'history', messages: [] })
  a.send(JSON.stringify({ type: 'chat', text: ' oi <b> ', name: 'forjado', host: true }))
  const { at, ...sent } = await a.next()
  assert.deepEqual(sent, { type: 'chat', name: 'x'.repeat(40), text: 'oi <b>', host: false, mine: true })
  assert.equal((await host.next()).mine, false)
  host.send(JSON.stringify({ type: 'chat', text: 'olá' }))
  const fromHost = await a.next()
  assert.deepEqual([fromHost.name, fromHost.host, fromHost.mine], ['Apresentador', true, false])
  await host.next()
  for (let i = 0; i < 5; i++) a.send(JSON.stringify({ type: 'chat', text: `m${i}` }))
  for (let i = 0; i < 4; i++) assert.equal((await a.next()).text, `m${i}`)
  assert.deepEqual(await a.next(), { type: 'chat-refused', text: 'm4' })
  for (let i = 0; i < 4; i++) await host.next()
  const b = open(`/view?key=${key}`, tunnel)
  await b.next()
  const joined = await host.next()
  b.send(JSON.stringify({ type: 'chat', text: 'antes de se apresentar' }))
  b.send(JSON.stringify({ type: 'info', info: { name: '', cid: 'a'.repeat(32) } }))
  assert.equal((await b.next()).messages.length, 6)
  await host.next()
  b.close()
  assert.deepEqual(await host.next(), { type: 'leave', id: joined.id })
  host.close()
  assert.equal((await a.next()).type, 'stop')
  a.close()
})

test('a second copy notices the first, and a port taken by another program is not fatal', async () => {
  const run = port => spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: port, NO_TUNNEL: '1' } })
  const second = run(PORT)
  const [said] = await once(second.stdout, 'data')
  assert.match(String(said), /já está aberto/)
  second.kill()
  const other = http.createServer((_, res) => res.end()).listen(0, '127.0.0.1')
  await once(other, 'listening')
  const third = run(other.address().port)
  const [line] = await once(third.stdout, 'data')
  const port = /localhost:(\d+)/.exec(line)[1]
  assert.notEqual(Number(port), other.address().port)
  assert.equal((await fetch(`http://localhost:${port}`)).status, 200)
  third.kill()
  other.close()
})
