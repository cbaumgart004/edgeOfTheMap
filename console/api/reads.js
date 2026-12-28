// What each operator has read on the admin page: notifications, tickets, lines
// of the API log and monitor outages. One table of read marks (migration 014
// says what names an item of each kind); the page works out what is unread by
// comparing them with the lists it already has (src/attention.js).
//
// deps: control { query }

import { ServiceError } from '../core/service.js'

export const KINDS = ['notice', 'ticket', 'log', 'monitor']
const MAX_ITEMS = 1000

export function createReads(deps) {
  const q = (sql, params) => deps.control.query(sql, params)

  return {
    // { notice: [item, …], ticket: […], log: […], monitor: […] }
    async list(user) {
      const { rows } = await q('SELECT kind, item FROM read_marks WHERE user_id = $1', [user.id])
      const out = Object.fromEntries(KINDS.map((k) => [k, []]))
      for (const r of rows) out[r.kind]?.push(r.item)
      return out
    },

    // Marks items read, or unread again.
    async mark(user, input) {
      const { kind, items, read } = input ?? {}
      if (!KINDS.includes(kind)) throw new ServiceError(400, `Kind must be one of ${KINDS.join(', ')}.`)
      if (typeof read !== 'boolean') throw new ServiceError(400, 'Say whether the items are read.')
      if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS || items.some((i) => typeof i !== 'string' || !i || i.length > 200)) {
        throw new ServiceError(400, `Name between 1 and ${MAX_ITEMS} items.`)
      }
      if (!read) {
        await q('DELETE FROM read_marks WHERE user_id = $1 AND kind = $2 AND item = ANY($3::text[])', [user.id, kind, items])
        return
      }
      await q('INSERT INTO read_marks (user_id, kind, item) SELECT $1, $2, unnest($3::text[]) ON CONFLICT DO NOTHING', [user.id, kind, items])
      // Marks that outlived what they name: the page shows a day of log lines,
      // and notifications are kept 180 days (requests.js).
      await q(`DELETE FROM read_marks WHERE user_id = $1 AND ((kind = 'log' AND read_at < now() - interval '7 days')
               OR (kind = 'notice' AND read_at < now() - interval '181 days'))`, [user.id])
    },
  }
}
