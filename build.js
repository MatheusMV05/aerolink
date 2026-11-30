// Builds dist/CompartilharTela.exe: Node, the app and the tunnel in one file (Node SEA).
import { build } from 'esbuild'
import { inject } from 'postject'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Rode em um Windows 64 bits.')

const { version, feed } = JSON.parse(readFileSync('package.json', 'utf8'))
const tmp = mkdtempSync(join(tmpdir(), 'screenshare-'))
const out = process.env.BUILD_OUT ?? 'dist/CompartilharTela.exe'
try {
  await build({
    entryPoints: ['server.js'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: join(tmp, 'app.cjs'),
    external: ['bufferutil', 'utf-8-validate'],
    // import.meta is only used when running from source.
    define: {
      __VERSION__: JSON.stringify(process.env.BUILD_VERSION ?? version),
      // Fixed at build time: a setting next to the executable must not redirect updates.
      __FEED__: JSON.stringify(process.env.BUILD_FEED ?? feed),
    },
    logOverride: { 'empty-import-meta': 'silent' },
  })

  // The licenses require their text to travel with the copies.
  const licenses = [
    ['AeroLink (código-fonte: https://github.com/MatheusMV05/aerolink)', 'LICENSE'],
    ['Node.js', `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`],
    ['cloudflared', 'https://raw.githubusercontent.com/cloudflare/cloudflared/master/LICENSE'],
    ['cloudflared (npm)', 'node_modules/cloudflared/LICENSE'],
    ['ws', 'node_modules/ws/LICENSE'],
    ['Frutiger.js', 'node_modules/@frutiger.js/core/LICENSE'],
  ]
  const texts = await Promise.all(licenses.map(async ([name, from]) => {
    if (!from.startsWith('https')) return `${name}\n\n${readFileSync(from, 'utf8')}`
    const r = await fetch(from)
    if (!r.ok) throw new Error(`${from}: HTTP ${r.status}`)
    return `${name}\n\n${await r.text()}`
  }))
  writeFileSync(join(tmp, 'licencas.txt'), texts.join('\n\n========\n\n'))

  const assets = Object.fromEntries(readdirSync('public').map(f => [f, join('public', f)]))
  writeFileSync(join(tmp, 'sea.json'), JSON.stringify({
    main: join(tmp, 'app.cjs'),
    output: join(tmp, 'app.blob'),
    disableExperimentalSEAWarning: true,
    assets: {
      ...assets,
      'frutiger.css': 'node_modules/@frutiger.js/core/dist/styles.css',
      'cloudflared.exe': 'node_modules/cloudflared/bin/cloudflared.exe',
      'licencas.txt': join(tmp, 'licencas.txt'),
    },
  }))
  execFileSync(process.execPath, ['--experimental-sea-config', join(tmp, 'sea.json')], { stdio: 'inherit' })

  // Finish outside dist, so a failed build never leaves a broken executable to be shared.
  const exe = join(tmp, 'app.exe')
  copyFileSync(process.execPath, exe)
  await inject(exe, 'NODE_SEA_BLOB', readFileSync(join(tmp, 'app.blob')), {
    sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  })
  mkdirSync('dist', { recursive: true })
  copyFileSync(exe, out)
  console.log(`Pronto: ${out}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
