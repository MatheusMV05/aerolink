import { Audience, watchedMs, duration, quality } from './audience.js'
import { createChat } from './chat.js'

const $ = id => document.getElementById(id)
const PRESETS = {
  detail: { fps: 30, bitrate: 8e6, degradation: 'maintain-resolution', codec: 'video/VP9' },
  motion: { fps: 60, bitrate: 12e6, degradation: 'maintain-framerate-and-resolution', codec: 'video/H264' },
}
const peers = new Map()
const audience = new Audience()
const viewers = audience.online
let ws, iceServers, stream, preset, startedAt

$('send').hidden = !navigator.share

const panes = [...document.querySelectorAll('[data-pane]')]
const chat = createChat({
  send: text => {
    if (!online()) return false
    send({ type: 'chat', text })
    return true
  },
  isOpen: () => !$('chat').hidden,
  onUnread: n => setText(panes[1], n ? `Chat (${n})` : 'Chat'),
})
for (const b of panes) b.onclick = () => {
  for (const o of panes) {
    o.setAttribute('aria-pressed', String(o === b))
    $(o.dataset.pane).hidden = o !== b
  }
  if (b.dataset.pane === 'chat') chat.opened()
}

try { $('name').value = localStorage.getItem('hostName') ?? '' } catch {}
const sendName = () => send({ type: 'name', name: $('name').value })
$('name').onchange = () => {
  try { localStorage.setItem('hostName', $('name').value) } catch {}
  sendName()
}

function connect() {
  ws = new WebSocket(`ws://${location.host}/host`)
  ws.onmessage = e => handle(JSON.parse(e.data))
  ws.onclose = e => {
    for (const id of [...viewers.keys()]) audience.leave(id, Date.now())
    closePeers()
    if (e.code === 4001) stop()
    $('share').disabled = !stream
    setLink(null)
    render()
    if (e.code === 4001) {
      $('status').textContent = 'Aberto em outra aba. Recarregue para usar aqui.'
      return
    }
    $('status').textContent = 'O app foi fechado. Tentando reconectar…'
    setTimeout(connect, 1000)
  }
}

const online = () => ws.readyState === WebSocket.OPEN
const send = msg => online() && ws.send(JSON.stringify(msg))

function setLink(link) {
  $('link').value = link ?? 'Criando link, leva uns 10 segundos'
  for (const id of ['copy', 'whats', 'send']) $(id).disabled = !link
}

function handle(msg) {
  if (msg.iceServers) iceServers = msg.iceServers
  chat.handle(msg)
  if (msg.updated) {
    $('update').hidden = false
    $('update').textContent = `Versão ${msg.updated} instalada. Para usá-la, feche e abra o app. O link vai mudar.`
  }
  if (msg.type === 'ready') { sendName(); $('share').disabled = false; setLink(msg.link) }
  if (msg.type === 'link') setLink(msg.link)
  if (msg.type === 'join') { audience.join(msg.id, msg.info, Date.now()); if (stream) callViewer(msg.id) }
  if (msg.type === 'info') audience.info(msg.id, msg.info)
  if (msg.type === 'leave') { closePeer(msg.id); audience.leave(msg.id, Date.now()) }
  if (msg.type === 'signal') onSignal(msg)
  render()
}

async function onSignal({ from, sid, description, candidate }) {
  const peer = peers.get(from)
  if (!peer || peer.sid !== sid) return
  try {
    if (description) await peer.pc.setRemoteDescription(description)
    else if (candidate) await peer.pc.addIceCandidate(candidate)
  } catch (e) { console.warn(e) }
}

function callViewer(id) {
  const retries = peers.has(id) ? peers.get(id).retries + 1 : 0
  closePeer(id)
  const pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' })
  const sid = crypto.randomUUID()
  peers.set(id, { pc, sid, retries })
  const signal = data => peers.get(id)?.pc === pc && send({ type: 'signal', to: id, sid, ...data })
  pc.onicecandidate = e => e.candidate && signal({ candidate: e.candidate })
  pc.onnegotiationneeded = async () => {
    try {
      await pc.setLocalDescription()
      signal({ description: pc.localDescription })
    } catch (e) { console.warn(e) }
  }
  pc.onconnectionstatechange = () => {
    // A rebuilt connection also covers a viewer whose network changed.
    if (pc.connectionState === 'failed' && peers.get(id)?.pc === pc) callViewer(id)
    else if (peers.get(id)?.pc === pc) audience.watching(id, pc.connectionState === 'connected', Date.now())
    render()
  }
  for (const track of stream.getTracks()) {
    if (track.kind === 'audio') {
      pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] })
      continue
    }
    const t = pc.addTransceiver(track, {
      direction: 'sendonly',
      streams: [stream],
      sendEncodings: [{ maxBitrate: preset.bitrate, maxFramerate: preset.fps }],
    })
    const codecs = RTCRtpReceiver.getCapabilities('video').codecs
    const first = c => Number(c.mimeType === preset.codec)
    t.setCodecPreferences(codecs.sort((a, b) => first(b) - first(a)))
    const params = t.sender.getParameters()
    params.degradationPreference = preset.degradation
    t.sender.setParameters(params).catch(console.warn)
  }
}

function closePeer(id) {
  peers.get(id)?.pc.close()
  peers.delete(id)
  audience.watching(id, false, Date.now())
}

function closePeers() {
  for (const id of [...peers.keys()]) closePeer(id)
}

async function start() {
  $('error').textContent = ''
  const mode = document.querySelector('[name=mode]:checked').value
  preset = PRESETS[mode]
  $('share').disabled = true
  // Copy now: once the picker closes the page may no longer have focus.
  if (!$('copy').disabled) copyLink()
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: preset.fps, max: preset.fps } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
      surfaceSwitching: 'include',
    })
  } catch (e) {
    if (e.name !== 'NotAllowedError') $('error').textContent = `Não foi possível capturar a tela: ${e.message}`
    return
  } finally {
    $('share').disabled = !stream && !online()
  }
  const [video] = stream.getVideoTracks()
  video.contentHint = mode
  video.onended = stop
  $('preview').srcObject = stream
  startedAt = Date.now()
  for (const id of viewers.keys()) callViewer(id)
  render()
}

function stop() {
  stream?.getTracks().forEach(t => t.stop())
  stream = null
  closePeers()
  for (const to of viewers.keys()) send({ type: 'stop', to })
  $('preview').srcObject = null
  $('share').disabled = !online()
  render()
}

const people = n => n === 1 ? '1 pessoa' : `${n} pessoas`
const nameOf = p => p.info.name || p.info.device || 'Visitante'
const clock = t => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const initials = name => name.replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase()

function describe(p) {
  const peer = peers.get(p.id)
  if (!stream) return ['in', 'Esperando']
  if (peer?.pc.connectionState === 'disconnected') return ['bad', 'Conexão caiu, reconectando']
  if (peer?.pc.connectionState !== 'connected') return ['in', peer?.retries ? 'A rede bloqueia a conexão, tentando de novo' : 'Conectando']
  const q = peer.stats ? quality(peer.stats) : 'good'
  if (q === 'bad') return ['bad', 'Assistindo com conexão ruim']
  if (p.info.hidden) return ['in', 'Com a aba em segundo plano']
  return ['watching', q === 'fair' ? 'Assistindo com conexão instável' : 'Assistindo']
}

function details(p, now) {
  const parts = []
  const s = peers.get(p.id)?.stats
  if (p.info.name && p.info.device) parts.push(p.info.device)
  if (watchedMs(p, now) >= 1000) parts.push(`há ${duration(watchedMs(p, now))}`)
  if (s) {
    if (s.rtt !== undefined) parts.push(`${Math.round(s.rtt * 1000)} ms`)
    if (s.height) parts.push(`${s.height}p`)
    if (s.loss > 0.005) parts.push(`${Math.round(s.loss * 100)}% de perda`)
    if (s.relay) parts.push('via relay')
  }
  return parts.join(', ')
}

function row(title, state, small, className = '') {
  const li = document.createElement('li')
  li.className = className
  if (className) {
    const avatar = document.createElement('span')
    avatar.className = 'fj-avatar fj-avatar--md'
    avatar.ariaHidden = 'true'
    avatar.textContent = initials(title)
    li.append(avatar)
  }
  for (const [tag, cls, value] of [['b', '', title], ['div', 'state', state], ['small', '', small]]) {
    if (!value) continue
    const el = document.createElement(tag)
    el.className = cls
    el.textContent = value
    li.append(el)
  }
  return li
}

function setText(el, value) {
  if (el.textContent !== value) el.textContent = value
}

function render() {
  const now = Date.now()
  document.body.classList.toggle('live', !!stream)
  $('preview').hidden = !stream
  $('setup').hidden = !!stream
  $('live').hidden = !stream
  $('share').classList.toggle('fj-button--danger', !!stream)
  $('share').classList.toggle('fj-button--primary', !stream)
  setText($('share'), stream ? 'Parar de compartilhar' : 'Compartilhar tela')

  const list = [...viewers.values()]
  $('people').replaceChildren(...list.map(p => {
    const [cls, state] = describe(p)
    return row(nameOf(p), state, details(p, now), cls)
  }))
  setText(panes[0], list.length ? `Público (${list.length})` : 'Público')
  $('empty').hidden = list.length > 0 || audience.gone.length > 0
  $('left').hidden = !audience.gone.length
  setText($('left').querySelector('summary'), audience.gone.length === 1 ? '1 pessoa saiu' : `${audience.gone.length} pessoas saíram`)
  $('gone').replaceChildren(...audience.gone.map(p =>
    row(nameOf(p), '', `Saiu às ${clock(p.left)}, ${p.watched >= 1000 ? `assistiu ${duration(p.watched)}` : 'não chegou a assistir'}`)))

  const connected = [...peers.values()].filter(p => p.pc.connectionState === 'connected')
  const up = connected.reduce((sum, p) => sum + (p.stats?.mbps ?? 0), 0)
  setText($('meta'), stream ? `No ar há ${duration(now - startedAt)}${up ? `, enviando ${up.toFixed(1).replace('.', ',')} Mbps` : ''}` : '')
  document.title = stream ? `(${connected.length}) Ao vivo` : list.length ? `(${list.length}) Compartilhar tela` : 'Compartilhar tela'
  if (!online()) return
  if (stream) setText($('status'), connected.length ? `${people(connected.length)} assistindo` : 'Ao vivo, ninguém assistindo ainda')
  else setText($('status'), list.length ? `${people(list.length)} na sala, esperando você` : 'Pronto para compartilhar')
}

async function measure(peer) {
  if (peer.pc.connectionState !== 'connected') return
  const all = await peer.pc.getStats()
  const s = [...all.values()]
  const out = s.find(x => x.type === 'outbound-rtp' && x.kind === 'video')
  const remote = s.find(x => x.type === 'remote-inbound-rtp' && x.kind === 'video')
  const pair = all.get(s.find(x => x.type === 'transport')?.selectedCandidatePairId)
  if (!pair) return
  const last = peer.sent
  peer.sent = { bytes: pair.bytesSent, at: pair.timestamp }
  peer.stats = {
    rtt: remote?.roundTripTime ?? pair.currentRoundTripTime,
    loss: remote?.fractionLost ?? 0,
    height: out?.frameHeight,
    relay: [pair.localCandidateId, pair.remoteCandidateId].some(id => all.get(id)?.candidateType === 'relay'),
    mbps: last && pair.timestamp > last.at ? (pair.bytesSent - last.bytes) * 8 / 1000 / (pair.timestamp - last.at) : 0,
  }
}

setInterval(async () => {
  await Promise.allSettled([...peers.values()].map(measure))
  if (viewers.size || stream) render()
}, 2000)

async function copyLink() {
  try { await navigator.clipboard.writeText($('link').value) } catch { $('link').select(); return }
  $('copy').textContent = 'Link copiado'
  setTimeout(() => { $('copy').textContent = 'Copiar link' }, 2500)
}

$('share').onclick = () => stream ? stop() : start()
$('copy').onclick = copyLink
$('whats').onclick = () => open(`https://wa.me/?text=${encodeURIComponent(`Assista à minha tela ao vivo: ${$('link').value}`)}`, '_blank', 'noopener')
$('send').onclick = () => navigator.share({ title: 'Assista à minha tela ao vivo', url: $('link').value }).catch(() => {})
connect()
