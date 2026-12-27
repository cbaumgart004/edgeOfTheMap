import { describe, it, expect } from 'vitest'
import { createHeartbeat, DOWN_AFTER, SUMMARY_WAIT } from '../api/heartbeat.js'
import { createHandler } from '../api/handler.js'
import { createRequests } from '../api/requests.js'

const MIN = 60_000
const START = Date.UTC(2026, 11, 26, 3, 13) // Dec 25, 8:13 PM in Denver

function setup({ reaches = () => true } = {}) {
  const files = new Map()
  const pushes = []
  let tries = 0
  let t = START
  const hb = createHeartbeat({
    store: { read: async (k) => (files.has(k) ? JSON.parse(files.get(k)) : null), write: async (k, v) => { files.set(k, JSON.stringify(v)) } },
    token: async () => 'right-token',
    notify: async (m) => { tries++; const ok = reaches(); if (ok) pushes.push(m); return ok },
    now: () => t,
  })
  const beat = (body, token = 'right-token') => hb.beat(`Bearer ${token}`, body)
  return {
    hb, beat, pushes, files, tries: () => tries,
    wait: (ms) => { t += ms },
    // Minute by minute, as the schedule runs it.
    async minutes(n, { beating = false } = {}) {
      for (let i = 0; i < n; i++) { t += MIN; if (beating) await beat({}); await hb.check() }
    },
  }
}

describe('home network heartbeat', () => {
  it('says nothing before the first heartbeat, or while they arrive', async () => {
    const s = setup()
    await s.minutes(10)
    await s.minutes(10, { beating: true })
    expect(s.pushes).toEqual([])
  })

  it('refuses a missing or wrong token and records nothing', async () => {
    const s = setup()
    await expect(s.beat({}, 'wrong')).rejects.toMatchObject({ status: 401 })
    await expect(s.hb.beat(undefined, {})).rejects.toMatchObject({ status: 401 })
    expect(s.files.size).toBe(0)
  })

  it('tells of a lost connection once, however long it lasts', async () => {
    const s = setup()
    await s.beat({})
    await s.minutes(DOWN_AFTER / MIN)
    expect(s.pushes).toEqual([])
    await s.minutes(600)
    expect(s.pushes).toHaveLength(1)
    expect(s.pushes[0].title).toBe('Home network: contact lost')
    expect(s.pushes[0].body).toContain('Dec 25, 8:13 PM')
  })

  it('tells of the return once, with the cause the logger sent', async () => {
    const s = setup()
    await s.beat({})
    await s.minutes(60)
    await s.minutes(1, { beating: true })
    expect(s.pushes).toHaveLength(1) // waiting for the cause
    await s.beat({ summary: { part: 'Xfinity box, its LAN port or cable', minutes: 61.4 } })
    await s.minutes(10, { beating: true })
    expect(s.pushes).toHaveLength(2)
    expect(s.pushes[1]).toEqual({ title: 'Home network: back', body: 'Out for about 1 h 1 min, from Dec 25, 8:13 PM. Likely cause: Xfinity box, its LAN port or cable' })
  })

  it('tells of the return without a cause when none comes, and never reuses an old one', async () => {
    const s = setup()
    await s.beat({ summary: { part: 'An earlier fault', minutes: 5 } })
    await s.minutes(20)
    await s.minutes(SUMMARY_WAIT / MIN + 2, { beating: true })
    expect(s.pushes).toHaveLength(2)
    expect(s.pushes[1].body).toContain('no network fault')
    expect(s.pushes[1].body).not.toContain('An earlier fault')
  })

  it('treats a brief return as the same outage, and a later loss as a new one', async () => {
    const s = setup()
    await s.beat({})
    await s.minutes(10)
    await s.minutes(1, { beating: true })
    await s.minutes(20)
    expect(s.pushes).toHaveLength(1)
    await s.minutes(6, { beating: true })
    expect(s.pushes).toHaveLength(2)
    await s.minutes(10)
    expect(s.pushes.map((p) => p.title)).toEqual(['Home network: contact lost', 'Home network: back', 'Home network: contact lost'])
  })

  it('tries an undelivered alert again, less and less often', async () => {
    let ok = false
    const s = setup({ reaches: () => ok })
    await s.beat({})
    await s.minutes(120)
    expect(s.tries()).toBeGreaterThan(5)
    expect(s.tries()).toBeLessThan(15)
    ok = true
    await s.minutes(20)
    expect(s.pushes).toHaveLength(1)
  })

  it('says whether the network is answering now', async () => {
    const s = setup()
    expect(await s.hb.status()).toBeNull()
    await s.beat({})
    s.wait(DOWN_AFTER)
    expect(await s.hb.status()).toEqual({ down: false, lastHeard: START })
    s.wait(1)
    expect(await s.hb.status()).toEqual({ down: true, lastHeard: START })
  })

  it('still counts a heartbeat whose summary is no use', async () => {
    const s = setup()
    for (const summary of ['x', {}, { part: 7 }, { part: ' \n ' }]) await s.beat({ summary })
    expect([...s.files.keys()]).toEqual(['monitor/home-beat.json'])
  })
})

describe('the heartbeat route', () => {
  const call = (handler, headers) => handler({ rawPath: '/api/heartbeat', requestContext: { http: { method: 'POST' } }, headers, body: '{}' })

  it('answers without a database', async () => {
    const s = setup()
    const handler = createHandler({ heartbeat: s.hb, control: { query: async () => { throw new Error('touched the database') } } })
    expect((await call(handler, { authorization: 'Bearer right-token' })).statusCode).toBe(200)
    expect((await call(handler, { authorization: 'Bearer wrong' })).statusCode).toBe(401)
    expect((await call(handler, {})).statusCode).toBe(401)
  })
})

describe('alertOperator', () => {
  function control(subs, kept = []) {
    return { query: async (sql, p) => {
      if (sql.includes('FROM operators o JOIN')) return { rows: p[0] === 'chris@example.com' ? [{ user_id: 'op-1' }] : [] }
      if (sql.startsWith('SELECT endpoint, keys FROM push_subscriptions WHERE user_id =')) return { rows: subs.filter((x) => x.user_id === p[0]) }
      if (sql.startsWith('INSERT INTO notifications')) { kept.push([p[0], p[1], p[2]]); return {} }
      if (sql.startsWith('SELECT value')) return { rows: [{ value: { publicKey: 'p', privateKey: 'k' } }] }
      if (sql.startsWith('DELETE')) return { rowCount: 1 }
      throw new Error(`unexpected SQL: ${sql}`)
    } }
  }
  const message = { title: 'T', body: 'B' }

  it('pushes to that operator only, as urgent', async () => {
    const sent = []
    const kept = []
    const r = createRequests({ control: control([{ endpoint: 'mine', user_id: 'op-1' }, { endpoint: 'other', user_id: 'op-2' }], kept),
      sendPush: async (sub, payload, vapid, options) => { sent.push([sub.endpoint, options]) }, sendEmail: async () => { throw new Error('no email needed') } })
    expect(await r.alertOperator('Chris@example.com ', message)).toBe(true)
    expect(sent).toEqual([['mine', { urgency: 'high' }]])
    expect(kept).toEqual([[['op-1'], 'home', 'T']])
  })

  it('keeps nothing when nobody was reached, so a retry is not listed twice', async () => {
    const kept = []
    const r = createRequests({ control: control([], kept) })
    expect(await r.alertOperator('chris@example.com', message)).toBe(false)
    expect(kept).toEqual([])
  })

  it('emails when no browser takes the push, and refuses an address that is no operator', async () => {
    const mail = []
    const r = createRequests({ control: control([{ endpoint: 'gone', user_id: 'op-1' }]),
      sendPush: async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }) }, sendEmail: async (m) => { mail.push(m) } })
    expect(await r.alertOperator('chris@example.com', message)).toBe(true)
    expect(mail).toEqual([{ to: 'chris@example.com', subject: 'T', text: 'B' }])
    await expect(r.alertOperator('someone@example.com', message)).rejects.toThrow('not an operator')
  })
})
