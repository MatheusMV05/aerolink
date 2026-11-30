import { createChat } from './chat.js'

const $ = id => document.getElementById(id)
const video = $('video')
let ws, iceServers, pc, sid

// Storage can throw when blocked; the page must work without it.
const load = (kind, key) => { try { return window[kind].getItem(key) ?? '' } catch { return '' } }
const store = (kind, key, value) => { try { window[kind].setItem(key, value) } catch {} }
let name = load('localStorage', 'name')
let entered = load('sessionStorage', 'entered') === '1'
$('name').value = name
const cid = load('sessionStorage', 'cid') || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
store('sessionStorage', 'cid', cid)

const ua = navigator.userAgent
const pick = list => list.find(([re]) => re.test(ua))?.[1]
const browser = pick([[/Edg/, 'Edge'], [/OPR/, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) ?? 'Navegador'
const system = pick([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac/, 'Mac'], [/Linux/, 'Linux']])
const device = system ? `${browser} no ${system}` : browser

function send(msg) {
  if (ws?.readyState !== WebSocket.OPEN) return false
  ws.send(JSON.stringify(msg))
  return true
}
const sendInfo = () => send({ type: 'info', info: { name, device, cid, hidden: document.hidden } })
document.addEventListener('visibilitychange', sendInfo)

const chat = createChat({
  send: text => send({ type: 'chat', text }),
  isOpen: () => !$('chat').hidden,
  onUnread: n => {
    $('toggle').textContent = n ? `Chat (${n})` : 'Chat'
    document.title = n ? `(${n}) Assistir tela` : 'Assistir tela'
  },
})

function showChat(on) {
  $('chat').hidden = !on
  $('toggle').setAttribute('aria-expanded', String(on))
  if (on) chat.opened()
}

const playing = () => pc?.connectionState === 'connected'

function showPanel(withForm) {
  $('who').hidden = !withForm
  $('status').hidden = playing() || !entered
  $('panel').hidden = $('who').hidden && $('status').hidden
}

function waiting(text) {
  pc?.close()
  pc = sid = null
  video.srcObject = null
  document.body.classList.remove('playing')
  $('sound').hidden = $('full').hidden = true
  $('status').textContent = text
  // Keep the form only if the person is typing in it.
  showPanel(document.activeElement === $('name'))
}

function connect() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  ws = new WebSocket(`${scheme}://${location.host}/view?key=${encodeURIComponent(location.hash.slice(1))}`)
  ws.onmessage = e => handle(JSON.parse(e.data))
  ws.onclose = e => {
    if (e.code === 4002) return waiting('A sala está cheia. Tente de novo mais tarde.')
    waiting('Sem conexão com a transmissão. Confira o link. Tentando de novo…')
    setTimeout(connect, 2000)
  }
}

async function handle(msg) {
  chat.handle(msg)
  if (msg.type === 'ready') { iceServers = msg.iceServers; sendInfo(); waiting('Esperando a transmissão começar…') }
  if (msg.type === 'stop') waiting('A transmissão parou. Esperando recomeçar…')
  if (msg.type !== 'signal') return
  if (msg.description && msg.sid !== sid) newPeer(msg.sid)
  if (!pc || msg.sid !== sid) return
  const current = pc
  try {
    if (msg.candidate) return await current.addIceCandidate(msg.candidate)
    await current.setRemoteDescription(msg.description)
    await current.setLocalDescription()
    send({ type: 'signal', sid: msg.sid, description: current.localDescription })
  } catch (e) { console.warn(e) }
}

function newPeer(id) {
  waiting('Conectando…')
  let hasAudio = false
  sid = id
  const me = pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' })
  me.onicecandidate = e => {
    if (e.candidate) send({ type: 'signal', sid: id, candidate: e.candidate })
  }
  me.ontrack = ({ track, receiver, streams }) => {
    // Ask the browser for the smallest playback buffer.
    if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0
    if (track.kind === 'audio') hasAudio = true
    video.srcObject = streams[0]
    video.play().catch(() => {})
  }
  me.onconnectionstatechange = () => {
    if (me !== pc) return
    if (me.connectionState === 'disconnected') $('status').textContent = 'Conexão instável…'
    if (me.connectionState === 'failed') $('status').textContent = 'Não foi possível conectar direto por esta rede. Tentando de novo…'
    document.body.classList.toggle('playing', playing())
    $('full').hidden = !playing()
    $('sound').hidden = !playing() || !hasAudio
    showPanel(!$('who').hidden)
  }
}

function enter() {
  entered = true
  store('sessionStorage', 'entered', '1')
  $('name-label').textContent = 'Seu nome'
  $('save').textContent = 'Salvar nome'
  $('controls').hidden = false
  $('status').textContent = 'Conectando…'
  $('name').blur()
  showPanel(false)
  showChat(matchMedia('(min-width: 801px)').matches)
  connect()
}

$('who').onsubmit = e => {
  e.preventDefault()
  name = $('name').value.trim()
  store('localStorage', 'name', name)
  if (!entered) return enter()
  sendInfo()
  $('name').blur()
  showPanel(false)
}
$('rename').onclick = () => {
  const show = $('who').hidden
  showPanel(show)
  if (show) $('name').focus()
}
$('sound').onclick = () => {
  video.muted = !video.muted
  $('sound').textContent = video.muted ? 'Ativar som' : 'Desativar som'
}
$('full').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen()
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen()
  else video.webkitEnterFullscreen?.()
}
$('toggle').onclick = () => {
  showChat($('chat').hidden)
  if (!$('chat').hidden) $('text').focus()
}
$('close').onclick = () => { showChat(false); $('toggle').focus() }

let idle
function wake() {
  document.body.classList.remove('idle')
  clearTimeout(idle)
  idle = setTimeout(() => { if (playing() && $('panel').hidden) document.body.classList.add('idle') }, 2500)
}
for (const type of ['pointermove', 'pointerdown', 'keydown']) addEventListener(type, wake)
wake()
addEventListener('hashchange', () => location.reload())

// Reloading the tab should not ask for the name again.
if (entered) enter()
else $('name').focus()
