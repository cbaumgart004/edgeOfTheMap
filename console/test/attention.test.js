import { describe, it, expect } from 'vitest'
import { attention, eventKey, groupLog, ticketKey, TICKET_VIEWS, unread, viewOf } from '../src/attention.js'

const NOW = Date.parse('2026-12-28T06:00:00Z')
const HOUR = 3_600_000
const ME = 'op@example.com'
const marks = (over = {}) => ({ notice: new Set(), ticket: new Set(), log: new Set(), monitor: new Set(), ...over })
const ticket = (over) => ({ id: 't1', status: 'new', body: 'Bigger footer', site_name: 'Shop', created_at: '2026-12-28T01:00:00Z', comments: [], ...over })
const monitor = (status, ...hoursAgo) => ({ id: 1, name: 'Shop', status, events: hoursAgo.map((h) => ({ type: 'down', at: NOW - h * HOUR })) })
const see = (state) => attention({ marks: marks(), me: ME, now: NOW, ...state })

describe('unread', () => {
  it('a reply by someone else makes a read ticket unread again; your own does not', () => {
    const t = ticket()
    const read = marks({ ticket: new Set([ticketKey(t, ME)]) })
    const left = (comments) => unread({ marks: read, tickets: [{ ...t, comments }], me: ME }).ticket.length
    expect(left([])).toBe(0)
    expect(left([{ id: 'c1', email: ME }])).toBe(0)
    expect(left([{ id: 'c1', email: ME }, { id: 'c2', email: 'w@example.com' }])).toBe(1)
  })

  it('counts log errors and warnings, not routine lines', () => {
    expect(unread({ marks: marks(), log: [{ id: 'a', level: 'INFO', text: 'x' }, { id: 'b', level: 'WARN', text: 'y' }, { id: 'c', level: 'ERROR', text: 'z' }] }).log).toEqual(['b', 'c'])
  })

  it('puts identical log lines in one group, unread until every line is read', () => {
    const log = [{ id: 'c', at: 3, level: 'ERROR', text: '(node:9) Warning: ssl' }, { id: 'b', at: 2, level: 'WARN', text: 'other' }, { id: 'a', at: 1, level: 'ERROR', text: '(node:2) Warning: ssl' }]
    expect(groupLog(log)).toEqual([expect.objectContaining({ key: 'c', ids: ['c', 'a'], times: [3, 1] }), expect.objectContaining({ key: 'b', times: [2] })])
    const left = (...read) => unread({ marks: marks({ log: new Set(read) }), log }).log
    expect(left()).toEqual(['c', 'b'])
    expect(left('a')).toEqual(['c', 'b']) // read before it happened again
    expect(left('a', 'c')).toEqual(['b'])
    expect(see({ log }).at(-1)).toMatchObject({ title: '2 unread API errors and warnings', marks: { items: ['c', 'a', 'b'] } })
  })

  it('leaves out old outages, except the one a monitor is still in', () => {
    const old = 60 * 24
    expect(unread({ marks: marks(), monitors: [monitor('up', old)], now: NOW }).monitor).toEqual([])
    expect(unread({ marks: marks(), monitors: [monitor('down', old, old + 9)], now: NOW }).monitor).toEqual([eventKey({ id: 1 }, { at: NOW - old * HOUR })])
  })

  it('calls nothing unread when the marks could not be read', () => {
    expect(unread({ marks: null, notices: [{ id: 'n' }] }).notice).toEqual([])
  })
})

describe('ticket tabs', () => {
  it('shows resolved and closed tickets only under their own tabs', () => {
    for (const status of ['new', 'active', 'resolved', 'closed']) {
      const t = ticket({ status, assigned_email: ME })
      const shown = Object.keys(TICKET_VIEWS).filter((v) => TICKET_VIEWS[v](t, ME))
      expect(shown).toEqual(status === 'new' || status === 'active' ? ['open', 'mine'] : [status])
      expect(shown).toContain(viewOf(t))
    }
  })
})

describe('what needs attention', () => {
  it('is nothing when all is well', () => {
    expect(see({ home: { down: false, lastHeard: NOW }, monitors: [monitor('up')], check: { at: NOW, breaches: [] } })).toEqual([])
  })

  it('puts what is broken now first, and keeps the home network until it is back', () => {
    const items = see({ home: { down: true, lastHeard: NOW - HOUR }, tickets: [ticket()] })
    expect(items.map((i) => [i.level, i.go])).toEqual([['critical', 'notifications'], ['warning', 'ticket-t1']])
    expect(items[0].marks).toBeNull()
  })

  it('drops a known outage from the list, and brings a new one back', () => {
    const m = monitor('down', 60 * 24)
    expect(see({ monitors: [m] })).toHaveLength(1)
    const read = marks({ monitor: new Set([eventKey(m, m.events[0])]) })
    expect(see({ monitors: [m], marks: read })).toEqual([])
    const again = { ...m, events: [{ type: 'down', at: NOW - HOUR }, ...m.events] }
    expect(see({ monitors: [again], marks: read })).toHaveLength(1)
  })

  it('names a list that did not load rather than leaving it out', () => {
    expect(see({ failed: { Tickets: 'timed out' } })).toEqual([expect.objectContaining({ title: 'Tickets could not load', detail: 'timed out' })])
  })

  it('lists a ticket once, not again for its notification', () => {
    const items = see({ tickets: [ticket()], notices: [{ id: 'n1', kind: 'ticket', title: 'New ticket', body: '', created_at: '2026-12-28T01:00:00Z' }] })
    expect(items).toHaveLength(1)
  })
})
