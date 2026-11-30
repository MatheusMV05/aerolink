import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanUp, isNewer, swap, update } from '../update.js'

test('compares versions by number and ignores malformed ones', () => {
  assert.ok(isNewer('v1.10.0', '1.9.9'))
  assert.ok(isNewer('2.0.0', '1.99.99'))
  for (const v of ['1.2.3', '1.2.2', '1.1.9', '0.9.9', '1.2.4-beta', 'x', undefined]) assert.ok(!isNewer(v, '1.2.3'), v)
})

const withDir = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'update-test-'))
  const exe = join(dir, 'App.exe')
  writeFileSync(exe, 'old')
  try { await fn(dir, exe) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('swap keeps the old file until clean-up, and restores it on failure', () => withDir((dir, exe) => {
  assert.throws(() => swap(exe, join(dir, 'missing')))
  assert.deepEqual([readdirSync(dir), readFileSync(exe, 'utf8')], [['App.exe'], 'old'])
  const fresh = join(dir, 'App.exe.1.new.exe')
  writeFileSync(fresh, 'new')
  swap(exe, fresh)
  assert.equal(readFileSync(exe, 'utf8'), 'new')
  assert.equal(readdirSync(dir).length, 2)
  writeFileSync(join(dir, 'Other.exe.old'), '')
  cleanUp(exe)
  assert.deepEqual(readdirSync(dir), ['App.exe', 'Other.exe.old'])
}))

test('never touches the app unless the release is newer, intact and able to start', () => withDir(async (dir, exe) => {
  const sha = s => `sha256:${createHash('sha256').update(s).digest('hex')}`
  let tag, digest, status
  const server = http.createServer((req, res) => {
    if (req.url === '/file') return res.end('not a program')
    const url = `http://127.0.0.1:${server.address().port}/file`
    res.writeHead(status).end(JSON.stringify({ tag_name: tag, assets: [{ name: 'CompartilharTela.exe', digest, browser_download_url: url }] }))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const go = (t, d, s = 200) => {
    [tag, digest, status] = [t, d, s]
    return update({ feed: `http://127.0.0.1:${server.address().port}/`, version: '1.0.0', exe })
  }
  try {
    assert.equal(await go('v1.0.0', sha('not a program')), null)
    assert.equal(await go('v0.9.0', sha('not a program')), null)
    assert.equal(await go('v9.0.0', '', 404), null)
    await assert.rejects(go('v9.0.0', '', 403), /403/)
    await assert.rejects(go('v1.1.0', null), /verificável/)
    await assert.rejects(go('v1.1.0', sha('something else')), /corrompido/)
    await assert.rejects(go('v1.1.0', sha('not a program')))
    assert.deepEqual([readdirSync(dir), readFileSync(exe, 'utf8')], [['App.exe'], 'old'])
  } finally { server.close() }
}))
