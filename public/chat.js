const $ = id => document.getElementById(id)

// send(text) returns false when offline; isOpen() tells whether the chat is on screen; onUnread(n) updates the badge.
export function createChat({ send, isOpen, onUnread }) {
  const list = $('messages')
  let unread = 0
  const visible = () => isOpen() && !document.hidden

  function seen() {
    if (!visible()) return
    unread = 0
    onUnread(0)
  }

  function append({ name, text, at, host, mine }) {
    const li = document.createElement('li')
    li.className = mine ? 'mine' : ''
    const head = document.createElement('div')
    const who = document.createElement('b')
    who.textContent = mine ? `${name} (você)` : name
    head.append(who)
    if (host) {
      const badge = document.createElement('span')
      badge.className = 'fj-badge fj-badge--info'
      badge.textContent = 'Apresentador'
      head.append(badge)
    }
    const time = document.createElement('time')
    time.textContent = new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    head.append(time)
    const body = document.createElement('p')
    body.textContent = text
    li.append(head, body)
    list.append(li)
    while (list.children.length > 300) list.firstChild.remove()
  }

  $('say').onsubmit = e => {
    e.preventDefault()
    const text = $('text').value.trim()
    if (!text) return
    $('chat-error').textContent = ''
    if (send(text)) $('text').value = ''
    else $('chat-error').textContent = 'Sem conexão. Espere reconectar e envie de novo.'
  }
  document.addEventListener('visibilitychange', seen)

  return {
    handle(msg) {
      if (msg.type === 'history') {
        list.replaceChildren()
        msg.messages.forEach(append)
        list.scrollTop = list.scrollHeight
      }
      if (msg.type === 'chat') {
        const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 60
        append(msg)
        if (atEnd || msg.mine) list.scrollTop = list.scrollHeight
        if (!visible() && !msg.mine) onUnread(++unread)
      }
      if (msg.type === 'chat-refused') {
        // Give the text back so nothing typed is lost.
        if (!$('text').value) $('text').value = msg.text
        $('chat-error').textContent = 'Você está enviando rápido demais. Espere alguns segundos.'
      }
    },
    opened() {
      list.scrollTop = list.scrollHeight
      seen()
    },
  }
}
