// Who is in the room, how long they watched and who left. No DOM here so it can be tested in Node.
export class Audience {
  online = new Map()
  gone = []

  join(id, info, now) {
    if (!this.online.has(id)) {
      this.online.set(id, { id, joined: now, watched: 0, since: null, info: {} })
    }
    if (info) this.info(id, info)
  }

  // A page reload is a new connection with the same cid: carry the earlier time over instead of listing a departure.
  info(id, info) {
    const p = this.online.get(id)
    if (!p) return
    p.info = info
    const i = this.gone.findIndex(g => info.cid && g.info.cid === info.cid)
    if (i >= 0) absorb(p, this.gone.splice(i, 1)[0])
  }

  leave(id, now) {
    const p = this.online.get(id)
    if (!p) return
    this.watching(id, false, now)
    this.online.delete(id)
    const again = [...this.online.values()].find(o => p.info.cid && o.info.cid === p.info.cid)
    if (again) return absorb(again, p)
    this.gone.unshift({ ...p, left: now })
    this.gone.length = Math.min(this.gone.length, 100)
  }

  watching(id, on, now) {
    const p = this.online.get(id)
    if (!p) return
    if (on) p.since ??= now
    else if (p.since !== null) {
      p.watched += now - p.since
      p.since = null
    }
  }
}

function absorb(to, from) {
  to.watched += from.watched
  to.joined = Math.min(to.joined, from.joined)
}

export const watchedMs = (p, now) => p.watched + (p.since === null ? 0 : now - p.since)

export function duration(ms) {
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

export function quality({ rtt = 0, loss = 0 }) {
  if (loss > 0.05 || rtt > 0.3) return 'bad'
  return loss > 0.02 || rtt > 0.15 ? 'fair' : 'good'
}
