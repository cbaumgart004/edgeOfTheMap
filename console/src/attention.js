// What the admin page's dashboard says, worked out from the lists the page has
// loaded: what is unread, and what needs attention now. No DOM here, so it can
// be tested; dashboard.js draws it.
//
// Read marks (api/reads.js) name one item each: a notification by its id, a log
// line by CloudWatch's event id, and the two below.

const DAY = 86_400_000
// A monitor's older outages are history, not news.
export const OUTAGE_NEWS = 30 * DAY

// A ticket is read up to its latest comment by someone else, so a reply makes
// it unread again.
export function ticketKey(ticket, me) {
  const last = (ticket.comments ?? []).filter((c) => !me || c.email !== me).at(-1)
  return `${ticket.id}/${last?.id ?? 'new'}`
}
export const eventKey = (monitor, event) => `${monitor.id}:${event.at}`

// Open means still to be worked. Resolved and closed tickets show only under
// their own tabs.
export const isOpen = (t) => t.status === 'new' || t.status === 'active'
export const TICKET_VIEWS = {
  open: isOpen,
  mine: (t, me) => isOpen(t) && Boolean(me) && t.assigned_email === me,
  resolved: (t) => t.status === 'resolved',
  closed: (t) => t.status === 'closed',
}
export const viewOf = (t) => (isOpen(t) ? 'open' : t.status)

export const isDown = (m) => m.status === 'down' || m.status === 'seems down'
export function outages(m, now = Date.now()) {
  const down = (m.events ?? []).filter((e) => e.type === 'down')
  // The one it is in now counts however old it is, so it can be marked read.
  const current = isDown(m) ? Math.max(...down.map((e) => e.at)) : null
  return down.filter((e) => now - e.at < OUTAGE_NEWS || e.at === current)
}
// Informational log lines are routine and never count as unread.
export const isProblem = (line) => line.level === 'ERROR' || line.level === 'WARN' || line.level === 'FATAL'

// The log with lines that say the same thing put together, in the order each was
// last logged: { key, ids, level, text, times }, newest time first. The process
// number Node puts before its own warnings is not part of what is said. A group
// goes by its latest line's id, so when it happens again it is unread again.
export function groupLog(lines) {
  const groups = new Map()
  for (const l of lines) {
    const said = `${l.level} ${l.text.replace(/^\(node:\d+\)/, '(node)')}`
    if (!groups.has(said)) groups.set(said, { key: l.id, said, ids: [], level: l.level, text: l.text, times: [] })
    const g = groups.get(said)
    if (l.id) g.ids.push(l.id)
    g.times.push(l.at)
  }
  return [...groups.values()]
}

// The unread keys of each kind; for the log, of each group with an unread line. marks: { notice: Set, … }, or null when they
// could not be read, and then nothing is called unread.
export function unread({ marks, notices, tickets, monitors, log, me, now = Date.now() }) {
  const left = (kind, keys) => (marks ? keys.filter((k) => !marks[kind].has(k)) : [])
  return {
    notice: left('notice', (notices ?? []).map((n) => n.id)),
    ticket: left('ticket', (tickets ?? []).map((t) => ticketKey(t, me))),
    monitor: left('monitor', (monitors ?? []).flatMap((m) => outages(m, now).map((e) => eventKey(m, e)))),
    log: marks ? groupLog((log ?? []).filter(isProblem)).filter((g) => g.ids.some((id) => !marks.log.has(id))).map((g) => g.key) : [],
  }
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const TICKETS_LISTED = 3

// What needs attention, worst first. Each: { level: 'critical' | 'warning',
// title, detail, at, before: what
// precedes the time, go: where it opens, marks: { kind, items } | null }.
// Something still wrong stays until it is right, except a monitor's outage that
// was marked read: that one is known, and stays only in the monitors' figures.
// failed: { part: message } for lists that did not load, so a gap is never
// taken for good news.
export function attention({ home, notices = [], tickets = [], monitors = [], log = [], check = null, failed = {}, marks, me, title, now = Date.now() }) {
  const un = unread({ marks, notices, tickets, monitors, log, me, now })
  const has = Object.fromEntries(Object.entries(un).map(([k, keys]) => [k, new Set(keys)]))
  const out = []

  if (home?.down) out.push({ level: 'critical', title: 'Home network is not answering', detail: 'The internet, the power or the server may be down.', before: 'Silent since', at: home.lastHeard, go: 'notifications', marks: null })

  for (const m of monitors) {
    const down = outages(m, now)
    const news = down.filter((e) => has.monitor.has(eventKey(m, e)))
    const items = news.map((e) => eventKey(m, e))
    const latest = down.reduce((a, e) => (!a || e.at > a.at ? e : a), null)
    if (isDown(m)) {
      const known = latest && marks?.monitor.has(eventKey(m, latest))
      if (!known) out.push({ level: 'critical', title: `${m.name} is ${m.status}`, detail: latest?.reason ?? '', before: 'Since', at: latest?.at ?? null, go: 'monitors', marks: items.length ? { kind: 'monitor', items } : null })
    } else if (news.length) {
      out.push({ level: 'warning', title: `${m.name} went down${news.length > 1 ? ` ${news.length} times` : ''}, now ${m.status}`, detail: '', before: news.length > 1 ? 'Last' : '', at: Math.max(...news.map((e) => e.at)), go: 'monitors', marks: { kind: 'monitor', items } })
    }
  }

  for (const text of check?.breaches ?? []) out.push({ level: 'warning', title: text, detail: '', before: 'Checked', at: check.at, go: 'usage', marks: null })

  // Ticket notifications are left to the tickets themselves, below.
  const told = notices.filter((n) => n.kind !== 'ticket' && has.notice.has(n.id))
  if (told.length) out.push({ level: 'warning', title: told[0].title, detail: `${told[0].body}${told.length > 1 ? ` (and ${plural(told.length - 1, 'earlier unread notification')})` : ''}`, at: Date.parse(told[0].created_at), go: 'notifications', marks: { kind: 'notice', items: told.map((n) => n.id) } })

  const waiting = tickets.filter((t) => has.ticket.has(ticketKey(t, me)))
  for (const t of waiting.slice(0, TICKETS_LISTED)) {
    const reply = !ticketKey(t, me).endsWith('/new')
    out.push({ level: 'warning', title: `${reply ? 'New reply' : 'New ticket'}: ${title ? title(t) : t.body}`, detail: t.site_name, at: Date.parse(reply ? t.comments.filter((c) => c.email !== me).at(-1).created_at : t.created_at), go: `ticket-${t.id}`, marks: { kind: 'ticket', items: [ticketKey(t, me)] } })
  }
  if (waiting.length > TICKETS_LISTED) {
    const rest = waiting.slice(TICKETS_LISTED)
    out.push({ level: 'warning', title: plural(rest.length, 'more unread ticket'), detail: '', at: null, go: 'tickets', marks: { kind: 'ticket', items: rest.map((t) => ticketKey(t, me)) } })
  }

  const errors = groupLog(log.filter(isProblem)).filter((g) => has.log.has(g.key))
  if (errors.length) out.push({ level: 'warning', title: plural(errors.length, 'unread API error or warning', 'unread API errors and warnings'), detail: `${errors[0].text.slice(0, 160)}${errors[0].times.length > 1 ? ` (${errors[0].times.length} times)` : ''}`, before: errors[0].times.length > 1 ? 'Last' : '', at: errors[0].times[0], go: 'api-log', marks: { kind: 'log', items: errors.flatMap((g) => g.ids) } })

  for (const [part, message] of Object.entries(failed)) out.push({ level: 'warning', title: `${part} could not load`, detail: message, at: null, go: null, marks: null })

  return out.sort((a, b) => (a.level === 'critical' ? 0 : 1) - (b.level === 'critical' ? 0 : 1))
}
