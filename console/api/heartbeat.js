// Home network alerts: homelabserv sends a heartbeat every minute while its
// internet works, and a check once a minute notices when they stop.
//
// A network that is down cannot report itself, so silence is the signal. The
// first push can only say that contact was lost and when: the internet, the
// power or the server itself may be down. The cause follows in the "back" push,
// from the summary the server's own logger (netwatch) sends once it reconnects.
//
// Nothing here touches Neon until there is something to tell: two requests a
// minute would keep its compute awake (see usage.js). The state is JSON in the
// published bucket, under monitor/:
//   home-beat.json      { at }                     written by each heartbeat
//   home-summary.json   { at, part, minutes }      written by a heartbeat that carries one
//   home-state.json     { down, since, told, ... } written only by check(), so the two never race
//
// deps: store { read(key), write(key, value) }   JSON, as usage.js
//       token() -> Promise<string>               the shared secret; throws when not set up
//       notify({ title, body }) -> Promise<boolean>   true once it reached someone
//       now() (optional)

import { createHash, timingSafeEqual } from 'node:crypto'
import { ServiceError } from '../core/service.js'

const MINUTE = 60_000
export const DOWN_AFTER = 3 * MINUTE // three missed heartbeats
export const SUMMARY_WAIT = 3 * MINUTE // the logger confirms a recovery before it sums it up
const RETRY_MAX = 15 * MINUTE
const BEAT_KEY = 'monitor/home-beat.json'
const SUMMARY_KEY = 'monitor/home-summary.json'
const STATE_KEY = 'monitor/home-state.json'

const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function lasted(minutes) {
  const m = Math.max(1, Math.round(minutes))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

// Hashed first, so the comparison takes the same time whatever was sent.
function same(a, b) {
  const digest = (s) => createHash('sha256').update(String(s)).digest()
  return timingSafeEqual(digest(a), digest(b))
}

// { part, minutes }, or null for anything else: a heartbeat still counts when
// the summary it carries is no use.
function cleanSummary(input) {
  const part = typeof input?.part === 'string' ? input.part.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 120) : ''
  if (!part) return null
  const minutes = Number(input.minutes)
  return { part, minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : null }
}

export function createHeartbeat(deps) {
  const now = deps.now ?? Date.now

  return {
    // POST /api/heartbeat, `Authorization: Bearer <token>`, body {} or { summary: { part, minutes } }.
    async beat(authorization, body) {
      const sent = /^Bearer (.+)$/.exec(authorization ?? '')?.[1]
      if (!sent || !same(sent, await deps.token())) throw new ServiceError(401, 'Not a heartbeat this console knows.')
      // The summary first: a check between the two writes must not find the
      // connection back without the cause it could have had.
      const summary = cleanSummary(body?.summary)
      if (summary) await deps.store.write(SUMMARY_KEY, { at: now(), ...summary })
      await deps.store.write(BEAT_KEY, { at: now() })
      return { ok: true }
    },

    // For the Manage page: null before the first heartbeat.
    async status() {
      const beat = await deps.store.read(BEAT_KEY)
      if (!beat) return null
      const down = now() - beat.at > DOWN_AFTER
      return { down, lastHeard: beat.at }
    },

    // EventBridge Scheduler, every minute: one push when contact is lost, one
    // when it is back. An undelivered push is tried again, less and less often.
    async check() {
      const beat = await deps.store.read(BEAT_KEY)
      if (!beat) return { state: 'waiting for the first heartbeat' }
      let prior = await deps.store.read(STATE_KEY)
      // Kept from the start: S3 logs a warning for every read of a missing key.
      if (!prior) await deps.store.write(STATE_KEY, (prior = { down: false }))
      const silent = now() - beat.at > DOWN_AFTER
      if (!prior.down && !silent) return { state: 'up' }

      const state = prior.down ? { ...prior } : { down: true, since: beat.at, told: false }
      const save = (value) => (JSON.stringify(value) === JSON.stringify(prior) ? null : deps.store.write(STATE_KEY, value))
      const tell = async (message) => {
        if (state.retryAt > now()) return false
        let reached = false
        try { reached = await deps.notify(message) } catch (err) { console.error('[heartbeat] alert failed:', err.message) }
        if (reached) { delete state.tries; delete state.retryAt } else {
          state.tries = (state.tries ?? 0) + 1
          state.retryAt = now() + Math.min(RETRY_MAX, 2 ** (state.tries - 1) * MINUTE)
        }
        return reached
      }

      if (silent) {
        delete state.backAt // it came back for a moment and went again: still the same outage
        if (!state.told) {
          state.told = await tell({
            title: 'Home network: contact lost',
            body: `Nothing heard from homelabserv since ${clock.format(state.since)}. The internet, the power or the server may be down.`,
          })
        }
        await save(state)
        return { state: 'down', since: state.since, told: state.told }
      }

      state.backAt ??= beat.at
      const summary = await deps.store.read(SUMMARY_KEY)
      const cause = summary?.at > state.since ? summary : null
      // Missing beats again already: wait to see whether it is really back.
      const faltering = now() - beat.at >= 2 * MINUTE
      if (faltering || (!cause && now() - state.backAt < SUMMARY_WAIT)) {
        await save(state)
        return { state: 'back, not yet settled' }
      }
      const minutes = cause?.minutes ?? (state.backAt - state.since) / MINUTE
      const reached = await tell({
        title: 'Home network: back',
        body: `Out for about ${lasted(minutes)}, from ${clock.format(state.since)}. ${cause ? `Likely cause: ${cause.part}` : 'The server recorded no network fault, so it may have been off.'}`,
      })
      await save(reached ? { down: false } : state)
      return { state: reached ? 'up' : 'back, not yet told' }
    },
  }
}
