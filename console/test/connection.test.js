import { describe, it, expect } from 'vitest'
import pg from 'pg'
import { strictSsl } from '../api/connection.js'

describe('database address', () => {
  it('spells out verify-full, and touches nothing else', () => {
    expect(strictSsl('postgresql://u:p%40ss@h.neon.tech/db?sslmode=require&channel_binding=require')).toBe('postgresql://u:p%40ss@h.neon.tech/db?sslmode=verify-full&channel_binding=require')
    for (const same of ['postgresql://u:p@h/db', 'postgresql://u:p@h/db?sslmode=disable', 'postgresql://u:p@h/db?sslmode=verify-full', 'postgresql://u:p@h/db?uselibpqcompat=true&sslmode=require']) expect(strictSsl(same)).toBe(same)
  })

  it('no longer sets off the warning, with the same SSL settings', async () => {
    const warned = []
    const hear = (w) => warned.push(w.message)
    process.on('warning', hear)
    const ssl = (address) => new pg.Client({ connectionString: address }).connectionParameters.ssl
    const strict = ssl(strictSsl('postgresql://u:p@h/db?sslmode=require'))
    await new Promise(setImmediate)
    expect(warned).toEqual([])
    expect(ssl('postgresql://u:p@h/db?sslmode=require')).toEqual(strict)
    await new Promise(setImmediate)
    process.off('warning', hear)
    expect(warned.join()).toContain('SSL modes')
  })
})
