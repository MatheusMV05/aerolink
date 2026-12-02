import { createHash } from 'node:crypto'
import { chmodSync, createWriteStream, existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'

// Installed versions look for these exact file names, so they must not change.
export const ASSET = { win32: 'CompartilharTela.exe', linux: 'CompartilharTela-linux' }[process.platform]
const run = promisify(execFile)

export function isNewer(candidate, current) {
  const parse = v => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number)
  const a = parse(candidate), b = parse(current)
  if (!a || !b) return false
  const i = a.findIndex((n, k) => n !== b[k])
  return i >= 0 && a[i] > b[i]
}

// Removes what earlier updates left behind. The previous version can only be deleted once it stopped running.
export function cleanUp(exe) {
  const name = basename(exe)
  for (const f of readdirSync(dirname(exe))) {
    if (!f.startsWith(`${name}.`) || !/\.(old|new(\.exe)?)$/.test(f)) continue
    try { rmSync(join(dirname(exe), f)) } catch {}
  }
}

// Installs the latest release over exe, which may be running. Returns the installed version, or null if up to date.
export async function update({ feed, version, exe }) {
  const r = await fetch(feed, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'screenshare' }, signal: AbortSignal.timeout(15e3) })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const release = await r.json()
  if (!isNewer(release.tag_name, version)) return null
  const next = release.tag_name.replace(/^v/, '')
  const asset = release.assets?.find(a => a.name === ASSET)
  const expected = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest)?.[1]
  if (!expected) throw new Error('a versão nova não tem um arquivo verificável')

  const fresh = `${exe}.${process.pid}.new${process.platform === 'win32' ? '.exe' : ''}`
  try {
    const download = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'screenshare' }, signal: AbortSignal.timeout(30 * 60e3) })
    if (!download.ok) throw new Error(`HTTP ${download.status}`)
    const hash = createHash('sha256')
    const tee = new Transform({ transform(chunk, _, done) { hash.update(chunk); done(null, chunk) } })
    await pipeline(Readable.fromWeb(download.body), tee, createWriteStream(fresh))
    if (hash.digest('hex') !== expected) throw new Error('o arquivo baixado está corrompido')
    chmodSync(fresh, 0o755)

    // A release that cannot start must never replace one that can.
    const { stdout } = await run(fresh, ['--version'], { timeout: 60e3, windowsHide: true })
    if (stdout.trim() !== next) throw new Error('a versão nova não abriu corretamente')
    swap(exe, fresh)
    return next
  } finally {
    if (existsSync(fresh)) rmSync(fresh, { force: true })
  }
}

// Windows lets a running executable be renamed, but not overwritten. On Linux the running copy keeps working too.
export function swap(exe, fresh) {
  const old = `${exe}.${Date.now()}.old`
  renameSync(exe, old)
  try {
    renameSync(fresh, exe)
  } catch (e) {
    renameSync(old, exe)
    throw e
  }
}
