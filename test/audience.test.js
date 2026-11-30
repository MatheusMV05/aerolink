import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Audience, watchedMs, duration, quality } from '../public/audience.js'

test('counts watched time only while connected', () => {
  const a = new Audience()
  a.join('1', { cid: 'x' }, 0)
  a.join('2', { cid: 'y' }, 0)
  a.watching('1', true, 1000)
  a.watching('1', true, 2000)
  a.watching('1', false, 4000)
  a.watching('1', true, 10000)
  assert.equal(watchedMs(a.online.get('1'), 11000), 4000)
  a.leave('1', 11000)
  assert.equal(a.gone[0].watched, 4000)
})

test('a reload keeps the history whichever event arrives first', () => {
  for (const leaveFirst of [true, false]) {
    const a = new Audience()
    a.join('1', { cid: 'x' }, 0)
    a.watching('1', true, 0)
    if (leaveFirst) a.leave('1', 5000)
    a.join('2', null, 5000)
    a.info('2', { cid: 'x' })
    a.leave('1', 5000)
    assert.equal(a.online.get('2').watched, 5000)
    assert.equal(a.gone.length, 0)
  }
})

test('people without a cid are never merged', () => {
  const a = new Audience()
  a.join('1', null, 0)
  a.leave('1', 1)
  a.join('2', { cid: '' }, 2)
  assert.equal(a.gone.length, 1)
})

test('formats time and grades quality', () => {
  assert.equal(duration(59999), '59 s')
  assert.equal(duration(60000), '1 min')
  assert.equal(duration(3720000), '1 h 2 min')
  assert.equal(quality({ rtt: 0.05, loss: 0 }), 'good')
  assert.equal(quality({ rtt: 0.2, loss: 0 }), 'fair')
  assert.equal(quality({ rtt: 0.02, loss: 0.1 }), 'bad')
})
