import { describe, it, expect } from 'vitest'
import { createReads } from '../api/reads.js'

function setup() {
  let rows = []
  const control = {
    async query(sql, [user, kind, items] = []) {
      if (sql.startsWith('SELECT')) return { rows: rows.filter((r) => r.user === user) }
      if (sql.startsWith('INSERT')) { rows = [...rows.filter((r) => !(r.user === user && r.kind === kind && items.includes(r.item))), ...items.map((item) => ({ user, kind, item }))]; return { rows: [] } }
      if (sql.includes('ANY($3')) { rows = rows.filter((r) => !(r.user === user && r.kind === kind && items.includes(r.item))); return { rows: [] } }
      if (sql.includes('interval')) return { rows: [] }
      throw new Error(`unexpected SQL: ${sql}`)
    },
  }
  return createReads({ control })
}
const ME = { id: 'op-1' }

describe('read marks', () => {
  it('marks many read and some unread again, for that operator only', async () => {
    const reads = setup()
    await reads.mark(ME, { kind: 'log', items: ['a', 'b', 'c'], read: true })
    await reads.mark(ME, { kind: 'log', items: ['b'], read: false })
    expect(await reads.list(ME)).toEqual({ notice: [], ticket: [], log: ['a', 'c'], monitor: [] })
    expect((await reads.list({ id: 'op-2' })).log).toEqual([])
  })

  it('refuses what it cannot keep', async () => {
    const reads = setup()
    for (const bad of [{ kind: 'x', items: ['a'], read: true }, { kind: 'log', items: [], read: true }, { kind: 'log', items: [1], read: true },
      { kind: 'log', items: ['a'] }, { kind: 'log', items: ['a'.repeat(201)], read: true }, undefined]) {
      await expect(reads.mark(ME, bad)).rejects.toMatchObject({ status: 400 })
    }
  })
})
