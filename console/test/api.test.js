import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { JSDOM } from 'jsdom'
import createDOMPurify from 'dompurify'
import { createHandler } from '../api/handler.js'
import { sanitizeRichText, sanitizeDocumentData } from '../src/richtext.js'

const schema = JSON.parse(readFileSync(new URL('./fixtures/events.json', import.meta.url), 'utf8'))
const purify = createDOMPurify(new JSDOM('').window)
const ORIGIN = 'https://spiritseedswellness.com'
const SITE = {
  id: 'site-1', slug: 'spiritseeds', name: 'Spirit Seeds', schema, console_version: '0.1.0', console_integrity: 'sha384-x',
  allowed_origins: [ORIGIN], connection_param: '/eotm/sites/spiritseeds/db', media_bucket: 'bucket', media_base_url: 'https://media.example',
}

// A fake site project that understands only the statements repo-pg.js sends.
function fakeSiteDb() {
  const rows = new Map()
  let seq = 0
  const col = (d) => ({ ...d })
  return {
    async query(sql, p) {
      if (sql.startsWith('INSERT INTO documents')) {
        const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`
        const r = { id, type: p[0], slug: p[1], status: p[2], version: p[3], data: p[4], published_data: p[5], published_at: p[6], updated_at: p[7], updated_by: p[8] }
        rows.set(id, r)
        return { rows: [col(r)] }
      }
      if (sql.startsWith('SELECT 1 FROM documents')) return { rows: [...rows.values()].filter((r) => r.type === p[0] && r.slug === p[1] && r.id !== p[2]) }
      if (sql.includes('WHERE id = $1') && sql.startsWith('SELECT')) return { rows: rows.has(p[0]) ? [col(rows.get(p[0]))] : [] }
      if (sql.includes('WHERE type = $1')) return { rows: [...rows.values()].filter((r) => r.type === p[0]).map(col) }
      if (sql.startsWith('UPDATE documents')) {
        const r = rows.get(p[0])
        if (!r || r.version !== p[1]) return { rows: [] }
        Object.assign(r, { slug: p[2], status: p[3], version: p[4], data: p[5], published_data: p[6], published_at: p[7], updated_at: p[8], updated_by: p[9] })
        return { rows: [col(r)] }
      }
      if (sql.startsWith('DELETE')) {
        const r = rows.get(p[0])
        if (!r || r.version !== p[1]) return { rowCount: 0 }
        rows.delete(p[0])
        return { rowCount: 1 }
      }
      if (sql.startsWith('INSERT INTO document_revisions')) return { rows: [] }
      throw new Error(`unexpected SQL: ${sql}`)
    },
  }
}

function setup({ member = true, operator = false, site = SITE, media, monitors, fetch } = {}) {
  const db = fakeSiteDb()
  const handle = createHandler({
    control: {
      async query(sql) {
        if (sql.includes('FROM sites')) return { rows: [site] }
        if (sql.includes('FROM site_members')) return { rows: member ? [{ role: 'owner' }] : [] }
        if (sql.includes('FROM operators')) return { rows: operator ? [{}] : [] }
        if (sql.includes('FROM traffic_hits') || sql.includes('FROM traffic_clicks')) return { rows: [] }
        throw new Error(sql)
      },
    },
    siteDb: async () => db,
    verifyToken: async (t) => { if (t !== 'good') throw new Error('bad'); return { id: 'user-1' } },
    presign: async ({ bucket, key }) => `https://${bucket}.s3.amazonaws.com/${key}?sig`,
    media,
    monitors,
    fetch,
    sanitize: (s) => (type, data) => sanitizeDocumentData(s, type, data, purify),
  })
  const call = (method, path, { body, token = 'good', origin = ORIGIN, query, headers = {} } = {}) =>
    handle({ requestContext: { http: { method } }, rawPath: path, queryStringParameters: query,
      headers: { ...(origin ? { origin } : {}), ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) })
      .then((r) => ({ ...r, json: r.body && !r.isBase64Encoded && /json/.test(r.headers?.['content-type'] ?? '') ? JSON.parse(r.body) : null }))
  return { call }
}

const base = '/api/sites/spiritseeds'
const event = { title: 'New moon circle', startsAt: '2026-10-21T18:30:00-06:00', description: '<p onclick="x()">Join <a href="javascript:bad()">us</a> <span class="text-gradient evil">here</span></p>' }

describe('console API', () => {
  it('status: each address with its monitor, and each connection set or not', async () => {
    const site = { ...SITE, allowed_origins: [ORIGIN, 'https://preview.spiritseedswellness.com'],
      schema: { ...schema, connections: [{ label: 'Teaching schedule', detail: 'Nightly' }, { label: 'Newsletter', field: 'newsletterFormId' }] } }
    const monitors = { list: async () => ({ configured: true, monitors: [{ url: `${ORIGIN}/`, status: 'up', uptimeMonth: 99.9, uptimeDay: 100 }] }) }
    const r = await setup({ site, monitors }).call('GET', `${base}/status`)
    expect(r.statusCode).toBe(200)
    expect(r.json.origins).toEqual([
      { url: ORIGIN, monitor: { status: 'up', uptimeMonth: 99.9, uptimeDay: 100 } },
      { url: 'https://preview.spiritseedswellness.com', monitor: null },
    ])
    expect(r.json.connections).toEqual([
      { label: 'Teaching schedule', help: null, connected: true, detail: 'Nightly' },
      { label: 'Newsletter', help: null, connected: false, detail: null },
    ])
    expect((await setup({ member: false }).call('GET', `${base}/status`)).statusCode).toBe(403)
  })

  it('serves boot data without a login, open to any origin', async () => {
    const r = await setup().call('GET', `${base}/boot`, { token: null })
    expect(r.statusCode).toBe(200)
    expect(r.json).toMatchObject({ site: 'spiritseeds', version: '0.1.0', url: ORIGIN, logo: `${ORIGIN}/uploads/SpiritSeedsLogo.jpg` })
    // CloudFront caches it on the path alone, so the header must suit every caller.
    expect(r.headers['access-control-allow-origin']).toBe('*')
    const other = await setup().call('GET', `${base}/boot`, { token: null, origin: 'https://elsewhere.example' })
    expect(other.statusCode).toBe(200)
    expect(other.headers['access-control-allow-origin']).toBe('*')
  })

  it('refuses an origin the site does not list for anything but the public reads', async () => {
    const r = await setup().call('GET', `${base}/documents`, { origin: 'https://evil.example', query: { type: 'event' } })
    expect(r.statusCode).toBe(403)
    const ok = await setup().call('GET', `${base}/documents`, { query: { type: 'event' } })
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN)
  })

  it('gzips a large list when the browser accepts it, under the Lambda 6 MB answer limit', async () => {
    const { call } = setup()
    const long = { ...event, description: '<p>' + 'Uranium glass glows. '.repeat(20000) + '</p>' }
    expect((await call('POST', `${base}/documents`, { body: { type: 'event', data: long } })).statusCode).toBe(201)
    const plain = await call('GET', `${base}/documents`, { query: { type: 'event' } })
    expect(plain.headers['content-encoding']).toBeUndefined()
    const zipped = await call('GET', `${base}/documents`, { query: { type: 'event' }, headers: { 'accept-encoding': 'gzip, deflate, br' } })
    expect(zipped.headers['content-encoding']).toBe('gzip')
    expect(zipped.headers.vary).toMatch(/Accept-Encoding/)
    expect(zipped.isBase64Encoded).toBe(true)
    expect(zipped.body.length).toBeLessThan(plain.body.length / 5)
    expect(JSON.parse(gunzipSync(Buffer.from(zipped.body, 'base64')).toString('utf8'))).toEqual(plain.json)
  })

  it('needs a valid login that is a member of the site', async () => {
    expect((await setup().call('GET', `${base}/documents`, { token: null, query: { type: 'event' } })).statusCode).toBe(401)
    expect((await setup().call('GET', `${base}/documents`, { token: 'forged', query: { type: 'event' } })).statusCode).toBe(401)
    expect((await setup({ member: false }).call('GET', `${base}/documents`, { query: { type: 'event' } })).statusCode).toBe(403)
  })

  it('tells a site backend who a member is, and nothing to anyone else', async () => {
    const me = await setup().call('GET', `${base}/me`, { origin: undefined })
    expect([me.statusCode, me.json]).toEqual([200, { id: 'user-1', email: null, role: 'owner' }])
    expect((await setup({ member: false }).call('GET', `${base}/me`, { origin: undefined })).statusCode).toBe(403)
    expect((await setup().call('GET', `${base}/me`, { token: 'forged', origin: undefined })).statusCode).toBe(401)
  })

  it('sanitizes rich text on create: no handlers, no javascript: links, only brand classes', async () => {
    const r = await setup().call('POST', `${base}/documents`, { body: { type: 'event', data: event } })
    expect(r.statusCode).toBe(201)
    expect(r.json.data.description).toBe('<p>Join <a>us</a> <span class="text-gradient">here</span></p>')
  })

  it('runs create, conflict, publish and the public read end to end', async () => {
    const { call } = setup()
    const created = (await call('POST', `${base}/documents`, { body: { type: 'event', data: event } })).json
    const saved = (await call('PUT', `${base}/documents/${created.id}`, { body: { baseVersion: 1, data: { ...created.data, location: 'Lafayette' } } })).json
    const stale = await call('PUT', `${base}/documents/${created.id}`, { body: { baseVersion: 1, data: created.data } })
    expect(stale.statusCode).toBe(409)
    expect(stale.json.current.data.location).toBe('Lafayette')
    expect((await call('GET', `${base}/public/event`, { token: null })).json).toEqual([])
    const live = await call('POST', `${base}/documents/${created.id}/publish`, { body: { baseVersion: saved.version } })
    expect(live.json.status).toBe('published')
    const pub = (await call('GET', `${base}/public/event`, { token: null })).json
    expect(pub).toHaveLength(1)
    expect(pub[0].data.location).toBe('Lafayette')
  })

  it('gives every page type Search and sharing, and lists what is published by path', async () => {
    const { call } = setup()
    const boot = (await call('GET', `${base}/boot`, { token: null })).json
    expect(boot.schema.types.event.fields.at(-1).name).toBe('seo')
    expect(boot.schema.types.page.fields.at(-1).name).toBe('seo')
    expect(boot.schema.types.banner.fields.some((f) => f.name === 'seo')).toBe(false) // no page of its own
    const seo = { title: 'New moon circle in Lafayette', description: '  A monthly gathering.  ', noindex: false }
    const created = (await call('POST', `${base}/documents`, { body: { type: 'event', data: { ...event, seo } } })).json
    const quiet = (await call('POST', `${base}/documents`, { body: { type: 'event', data: { ...event, title: 'Quiet' } } })).json
    await call('POST', `${base}/documents/${created.id}/publish`, { body: { baseVersion: created.version } })
    await call('POST', `${base}/documents/${quiet.id}/publish`, { body: { baseVersion: quiet.version } })
    const r = await call('GET', `${base}/seo`, { token: null, origin: 'https://anywhere.example' })
    expect(r.headers['access-control-allow-origin']).toBe('*')
    expect(r.json.pages[`/events/${created.slug}`]).toEqual({ title: 'New moon circle in Lafayette', description: 'A monthly gathering.' })
    // Without the owner's values: the page's own title with the site's name, and its first words.
    expect(r.json.pages[`/events/${quiet.slug}`]).toEqual({ title: 'Quiet | Spirit Seeds', description: 'Join us here' })
  })

  it('pre-renders a published page into the site’s own index.html, and leaves the rest as it is', async () => {
    const template = '<!doctype html><html><head><title>Spirit Seeds</title><meta name="description" content="Site words"><link rel="canonical" href="https://spiritseedswellness.com/"></head><body><div id="root"></div><script src="/assets/app.js"></script></body></html>'
    const fetched = []
    const fakeFetch = async (url, opts) => {
      fetched.push([url, opts?.headers?.['if-none-match'] ?? null])
      if (opts?.headers?.['if-none-match'] === 'v1') return new Response(null, { status: 304 })
      return new Response(template, { status: 200, headers: { etag: 'v1' } })
    }
    const { call } = setup({ fetch: fakeFetch })
    const seo = { description: 'Monthly, by the new moon.', image: { src: '/uploads/moon.webp', alt: '' } }
    const d = (await call('POST', `${base}/documents`, { body: { type: 'event', data: { ...event, seo } } })).json
    await call('POST', `${base}/documents/${d.id}/publish`, { body: { baseVersion: d.version } })
    const get = (path) => call('GET', `${base}/page${path}`, { token: null, origin: null, headers: { 'x-forwarded-host': 'spiritseedswellness.com' } })
    const page = await get(`/events/${d.slug}`)
    expect(page.statusCode).toBe(200)
    expect(page.headers['content-type']).toMatch(/text\/html/)
    expect(page.headers['cache-control']).toContain('stale-if-error')
    const html = page.body
    expect(html).toContain('<title data-eotm-orig="Spirit Seeds">New moon circle | Spirit Seeds</title>')
    expect(html).toContain('<meta name="description" content="Monthly, by the new moon." data-eotm-seo="added">')
    expect(html).not.toContain('Site words')
    expect(html).toContain(`<link rel="canonical" href="https://spiritseedswellness.com/events/${d.slug}" data-eotm-seo="added">`)
    expect(html).toContain('<meta property="og:image" content="https://spiritseedswellness.com/uploads/moon.webp"')
    expect(html).toMatch(/<noscript data-eotm-prerendered><main><h1>New moon circle<\/h1>/)
    expect(html).toContain('<script src="/assets/app.js"></script>') // the app still runs
    expect(html).not.toContain('onclick') // rich text as it was sanitised on save
    // A path with no page is the template untouched, answering 404 so search
    // engines drop it; the second fetch revalidates by ETag.
    const missing = await get('/somewhere-else')
    expect(missing.statusCode).toBe(404)
    expect(missing.body).toBe(template)
    expect(fetched.at(-1)).toEqual(['https://spiritseedswellness.com/index.html', 'v1'])
    // An uptime monitor's HEAD gets the page's answer, not a sign-in error.
    const head = await call('HEAD', `${base}/page/events/${d.slug}`, { token: null, origin: null, headers: { 'x-forwarded-host': 'spiritseedswellness.com' } })
    expect(head.statusCode).toBe(200)
    // A file sent here by mistake goes to the build's copy.
    const file = await get('/favicon.png')
    expect(file.statusCode).toBe(302)
    expect(file.headers.location).toBe('/_static/favicon.png')
  })

  it('a file on the page route is warned about only when the site has it, and once', async () => {
    const warned = []
    const spy = vi.spyOn(console, 'warn').mockImplementation((...a) => warned.push(a.at(-1)))
    const asked = []
    const fake = async (url) => {
      asked.push(url)
      if (url.endsWith('/new-logo.png')) return new Response(null, { headers: { 'content-type': 'image/png' } })
      if (url.endsWith('/app.json')) return new Response(null, { headers: { 'content-type': 'text/html' } })
      if (url.endsWith('/slow.png')) throw new Error('timed out')
      return new Response(null, { status: 404 })
    }
    const { call } = setup({ fetch: fake })
    const get = (path) => call('GET', `${base}/page${path}`, { token: null, origin: null, headers: { 'x-forwarded-host': 'spiritseedswellness.com' } })
    for (const path of ['/new-logo.png', '/new-logo.png', '/services/runtime-config.json', '/app.json', '/slow.png', '/_static/loop.png']) expect((await get(path)).statusCode).toBe(302)
    spy.mockRestore()
    expect(warned).toEqual(['/new-logo.png', '/slow.png'])
    expect(asked).toHaveLength(4)
    expect(asked[0]).toBe('https://spiritseedswellness.com/_static/new-logo.png')
  })

  it('a page the app serves without a document of its own answers 200, not 404', async () => {
    const template = '<html><head><title>Site</title></head><body><div id="root"></div></body></html>'
    const site = { ...SITE, schema: { ...schema, sitemap: { aliases: { '/home': '/' }, paths: ['/about'], exclude: ['/admin/inventory'] } } }
    const { call } = setup({ site, fetch: async () => new Response(template, { status: 200 }) })
    const get = (path) => call('GET', `${base}/page${path}`, { token: null, origin: null, headers: { 'x-forwarded-host': 'spiritseedswellness.com' } })
    for (const path of ['/about', '/admin/inventory', '/home', '/preview']) expect((await get(path)).statusCode).toBe(200)
    expect((await get('/nope')).statusCode).toBe(404)
  })

  it('visitors: a member or an operator, no one else', async () => {
    const days = { query: { days: '7' } }
    expect((await setup().call('GET', `${base}/traffic`, days)).json.days).toBe(7)
    const operator = await setup({ member: false, operator: true }).call('GET', `${base}/traffic`, days)
    expect(operator.statusCode).toBe(200)
    expect((await setup({ member: false }).call('GET', `${base}/traffic`, days)).statusCode).toBe(403)
  })

  it('serves a sitemap of published pages and a robots.txt per host, closing previews', async () => {
    const site = { ...SITE, allowed_origins: [ORIGIN, 'https://preview.spiritseedswellness.com'],
      schema: { ...schema, sitemap: { aliases: { '/home': '/' }, paths: ['/about'], exclude: ['/secret'] } } }
    const { call } = setup({ site })
    const make = async (data) => {
      const d = (await call('POST', `${base}/documents`, { body: { type: 'page', data } })).json
      await call('POST', `${base}/documents/${d.id}/publish`, { body: { baseVersion: d.version } })
    }
    await make({ title: 'Home', blocks: [] })
    await make({ title: 'Classes', blocks: [] })
    await make({ title: 'Hidden', blocks: [], seo: { noindex: true } })
    await make({ title: 'Secret', blocks: [] })
    await call('POST', `${base}/documents`, { body: { type: 'page', data: { title: 'Draft', blocks: [] } } })
    // As Amplify's rewrite sends it: no Origin, the site's host forwarded.
    const get = (path, host) => call('GET', `${base}${path}`, { token: null, origin: null, headers: { 'x-forwarded-host': host } })
    const sm = await get('/sitemap.xml', 'spiritseedswellness.com')
    expect(sm.headers['content-type']).toMatch(/xml/)
    const locs = [...sm.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    expect(locs).toEqual([`${ORIGIN}/`, `${ORIGIN}/about`, `${ORIGIN}/classes`])
    expect(sm.body).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/)
    const robots = await get('/robots.txt', 'spiritseedswellness.com')
    expect(robots.body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`)
    expect(robots.body).toContain('Disallow: /_edit/')
    expect((await get('/robots.txt', 'preview.spiritseedswellness.com')).body).toBe('User-agent: *\nDisallow: /\n')
    // A host that is not the site's own gets the first address.
    expect((await get('/robots.txt', 'evil.example')).body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`)
    // No robots.blockTraining: no crawler is named.
    expect(robots.body).not.toContain('GPTBot')
  })

  it('lists an address with no document that the schema gives a head in /seo', async () => {
    const site = { ...SITE, schema: { ...schema, seoPages: { '/connect': { title: 'Connect | SS', description: 'Join us.' } } } }
    const { call } = setup({ site })
    const r = await call('GET', `${base}/seo`, { token: null })
    expect(r.json.pages['/connect']).toEqual({ title: 'Connect | SS', description: 'Join us.' })
  })

  it('turns AI training crawlers away from a site whose schema blocks training, and keeps search ones', async () => {
    const site = { ...SITE, allowed_origins: [ORIGIN, 'https://preview.spiritseedswellness.com'],
      schema: { ...schema, robots: { blockTraining: true } } }
    const { call } = setup({ site })
    const get = (host) => call('GET', `${base}/robots.txt`, { token: null, origin: null, headers: { 'x-forwarded-host': host } })
    const body = (await get('spiritseedswellness.com')).body
    expect(body).toMatch(/User-agent: GPTBot\n[\s\S]*User-agent: ClaudeBot\n[\s\S]*Disallow: \/\n\nUser-agent: \*\nAllow: \//)
    expect(body).toContain('User-agent: Google-Extended')
    for (const searcher of ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'PerplexityBot', 'Googlebot']) expect(body).not.toContain(searcher)
    expect(body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`)
    // A preview stays closed to everyone.
    expect((await get('preview.spiritseedswellness.com')).body).toBe('User-agent: *\nDisallow: /\n')
  })

  it('signs an upload into the site bucket, under pageAssets/, and refuses other file types', async () => {
    const { call } = setup()
    const ok = await call('POST', `${base}/uploads`, { body: { contentType: 'image/webp', bytes: 20000 } })
    expect(ok.json.src).toMatch(/^https:\/\/media\.example\/pageAssets\/\d{4}-\d{2}\/[0-9a-f-]+\.webp$/)
    // Named: the bucket key reads as the file's name, with 8 characters so two never collide.
    const named = await call('POST', `${base}/uploads`, { body: { contentType: 'image/webp', bytes: 20000, name: 'Sitar Évening!' } })
    expect(named.json.src).toMatch(/^https:\/\/media\.example\/pageAssets\/\d{4}-\d{2}\/sitar-evening-[0-9a-f]{8}\.webp$/)
    expect((await call('POST', `${base}/uploads`, { body: { contentType: 'text/html', bytes: 10 } })).statusCode).toBe(415)
  })

  it('signs a video upload with its larger limit, and still caps it', async () => {
    const { call } = setup()
    const ok = await call('POST', `${base}/uploads`, { body: { contentType: 'video/mp4', bytes: 80 * 1024 * 1024 } })
    expect(ok.json.src).toMatch(/\.mp4$/)
    expect((await call('POST', `${base}/uploads`, { body: { contentType: 'video/quicktime', bytes: 201 * 1024 * 1024 } })).statusCode).toBe(413)
    expect((await call('POST', `${base}/uploads`, { body: { contentType: 'image/webp', bytes: 80 * 1024 * 1024 } })).statusCode).toBe(413)
  })

  it('puts a site without a bucket of its own in the shared bucket, under its own folder', async () => {
    const shared = { ...SITE, media_bucket: '', media_base_url: '' }
    const { call } = setup({ site: shared, media: { bucket: 'eotm-photos', baseUrl: 'https://photos.example/' } })
    const ok = (await call('POST', `${base}/uploads`, { body: { contentType: 'image/webp', bytes: 20000 } })).json
    expect(ok.uploadUrl).toMatch(/^https:\/\/eotm-photos\.s3\.amazonaws\.com\/sites\/spiritseeds\/uploads\//)
    expect(ok.src).toMatch(/^https:\/\/photos\.example\/sites\/spiritseeds\/uploads\/\d{4}-\d{2}\/[0-9a-f-]+\.webp$/)
    const none = setup({ site: shared })
    expect((await none.call('POST', `${base}/uploads`, { body: { contentType: 'image/webp', bytes: 20000 } })).statusCode).toBe(503)
  })
})

describe('rich text', () => {
  it('keeps links, inline images and brand classes', () => {
    const html = '<p><a href="https://x.example" target="_blank">x</a><img src="/uploads/a.webp" alt="a"><span class="text-outline">y</span></p>'
    expect(sanitizeRichText(html, schema, purify)).toBe(
      '<p><a href="https://x.example" target="_blank" rel="noopener noreferrer">x</a><img src="/uploads/a.webp" alt="a"><span class="text-outline">y</span></p>')
  })
})

describe('password reset lookup', () => {
  const make = (users) => {
    const sent = []
    const handle = createHandler({
      control: { async query(sql, p) { if (sql.includes('neon_auth')) return { rows: users.includes(p[0]) ? [{}] : [] }; throw new Error(sql) } },
      siteDb: async () => null, verifyToken: async () => ({}), presign: async () => '', sanitize: () => (t, d) => d,
      requestPasswordReset: async (email) => sent.push(email),
    })
    const call = (email, ip = '1.1.1.1') => handle({ requestContext: { http: { method: 'POST', sourceIp: ip } }, rawPath: '/api/password-reset', headers: {}, body: JSON.stringify({ email }) })
      .then((r) => ({ status: r.statusCode, json: JSON.parse(r.body) }))
    return { call, sent }
  }

  it('sends only for an existing login and says which', async () => {
    const { call, sent } = make(['keeper@example.com'])
    expect(await call('Keeper@Example.com')).toMatchObject({ status: 200, json: { sent: true, email: 'keeper@example.com' } })
    expect(await call('nobody@example.com')).toMatchObject({ status: 404, json: { exists: false } })
    expect(sent).toEqual(['keeper@example.com'])
  })

  it('throttles one caller to five tries in ten minutes', async () => {
    const { call } = make([])
    for (let i = 0; i < 5; i++) expect((await call(`a${i}@example.com`, '9.9.9.9')).status).toBe(404)
    expect((await call('a6@example.com', '9.9.9.9')).status).toBe(429)
    expect((await call('a6@example.com', '8.8.8.8')).status).toBe(404)
  })
})

describe('sign-in help', () => {
  it('reaches operators without a login, throttled per caller', async () => {
    const asked = []
    const handle = createHandler({
      control: {
        async query(sql, p) {
          if (sql.startsWith('INSERT INTO change_requests')) { asked.push(p); return { rows: [{ id: 'r-1' }] } }
          if (sql.includes('FROM operators')) return { rows: [] }
          if (sql.includes('push_subscriptions')) return { rows: [] }
          throw new Error(sql)
        },
      },
      siteDb: async () => null, verifyToken: async () => ({}), presign: async () => '', sanitize: () => (t, d) => d,
    })
    const call = (body) => handle({ requestContext: { http: { method: 'POST', sourceIp: '7.7.7.7' } }, rawPath: '/api/signin-help', headers: {}, body: JSON.stringify(body) })
      .then((r) => r.statusCode)
    expect(await call({ email: 'Owner@Example.com', body: 'The password is refused' })).toBe(201)
    expect(asked[0]).toEqual([null, null, 'owner@example.com', null, 'The password is refused'])
    expect(await call({ email: 'not an email' })).toBe(400)
    for (let i = 0; i < 3; i++) await call({ email: 'a@example.com' })
    expect(await call({ email: 'a@example.com' })).toBe(429)
  })
})

describe('editor handoff', () => {
  const make = ({ member = true, mustChange = [] } = {}) => {
    const handle = createHandler({
      control: {
        async query(sql, p = []) {
          if (sql.startsWith('SELECT 1 FROM password_change_required')) return { rows: mustChange.includes(p[0]) ? [{}] : [] }
          if (sql.startsWith('DELETE FROM password_change_required')) { mustChange.splice(mustChange.indexOf(p[0]) >>> 0, 1); return { rows: [] } }
          if (sql.includes('FROM sites')) return { rows: [SITE] }
          if (sql.includes('FROM site_members')) return { rows: member ? [{ role: 'owner' }] : [] }
          throw new Error(sql)
        },
      },
      siteDb: async () => fakeSiteDb(),
      // "neon" is an admin-page JWT; "editor:<site>" an editor token for that site.
      verifyToken: async (t) => t === 'neon' ? { id: 'user-1', email: 'o@x.example' }
        : t.startsWith('editor:') ? { id: 'user-1', email: 'o@x.example', site: t.slice(7) } : Promise.reject(new Error('bad')),
      signEditorToken: async ({ site }) => `editor:${site}`,
      presign: async () => '', sanitize: () => (t, d) => d,
    })
    return (method, path, { token, body, origin } = {}) => handle({ requestContext: { http: { method } }, rawPath: path, queryStringParameters: { type: 'event' },
      headers: { ...(origin ? { origin } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) })
      .then((r) => ({ status: r.statusCode, json: JSON.parse(r.body || 'null') }))
  }

  it('trades an admin sign-in for a token bound to one site the login edits', async () => {
    const call = make()
    expect(await call('POST', '/api/handoff', { token: 'neon', body: { site: 'spiritseeds' } }))
      .toMatchObject({ status: 200, json: { token: 'editor:spiritseeds', url: ORIGIN } })
    expect((await make({ member: false })('POST', '/api/handoff', { token: 'neon', body: { site: 'spiritseeds' } })).status).toBe(403)
    expect((await call('POST', '/api/handoff', { body: { site: 'spiritseeds' } })).status).toBe(401)
  })

  it('carries the name of the login into the editor token', async () => {
    let signed = null
    const handle = createHandler({
      control: { async query(sql) {
        if (sql.startsWith('SELECT 1 FROM password_change_required')) return { rows: [] }
        if (sql.includes('FROM sites')) return { rows: [SITE] }
        if (sql.includes('FROM site_members')) return { rows: [{ role: 'owner', name: 'Melissa Carey' }] }
        throw new Error(sql)
      } },
      siteDb: async () => fakeSiteDb(),
      verifyToken: async () => ({ id: 'user-1', email: 'o@x.example' }),
      signEditorToken: async (who) => { signed = who; return 'editor:spiritseeds' },
      presign: async () => '', sanitize: () => (t, d) => d,
    })
    const r = await handle({ requestContext: { http: { method: 'POST' } }, rawPath: '/api/handoff', headers: { authorization: 'Bearer neon' }, body: JSON.stringify({ site: 'spiritseeds' }) })
    expect(r.statusCode).toBe(200)
    expect(signed).toMatchObject({ id: 'user-1', name: 'Melissa Carey', site: 'spiritseeds' })
  })

  it('opens only an address the site lists', async () => {
    const call = make()
    expect((await call('POST', '/api/handoff', { token: 'neon', body: { site: 'spiritseeds', origin: 'https://evil.example' } })).json.url).toBe(ORIGIN)
  })

  it('a login made on the site itself is an editor when it is a member, else a visitor', async () => {
    const call = make()
    const path = '/api/sites/spiritseeds/handoff'
    const ok = await call('POST', path, { token: 'neon', origin: ORIGIN })
    expect(ok).toMatchObject({ status: 200, json: { token: 'editor:spiritseeds', email: 'o@x.example', role: 'owner' } })
    expect((await make({ member: false })('POST', path, { token: 'neon', origin: ORIGIN })).status).toBe(403)
    expect((await call('POST', path, { token: 'neon', origin: 'https://evil.example' })).status).toBe(403)
    expect((await call('POST', path, { token: 'editor:spiritseeds', origin: ORIGIN })).status).toBe(403)
    expect((await call('POST', path, { origin: ORIGIN })).status).toBe(401)
  })

  it('will not let an editor token mint another', async () => {
    expect((await make()('POST', '/api/handoff', { token: 'editor:spiritseeds', body: { site: 'spiritseeds' } })).status).toBe(403)
  })

  it('an editor token edits its own site and no other', async () => {
    const call = make()
    const q = '/documents'
    expect((await call('GET', `/api/sites/spiritseeds${q}`, { token: 'editor:spiritseeds', origin: ORIGIN })).status).toBe(200)
    expect((await call('GET', `/api/sites/spiritseeds${q}`, { token: 'editor:storyshaped', origin: ORIGIN })).status).toBe(403)
  })

  it('opens no editor until a temporary password is replaced, then does', async () => {
    const mustChange = ['user-1']
    const call = make({ mustChange })
    expect((await call('POST', '/api/handoff', { token: 'neon', body: { site: 'spiritseeds' } })).status).toBe(403)
    expect((await call('POST', '/api/me/password-changed', { token: 'editor:spiritseeds' })).status).toBe(403)
    expect((await call('POST', '/api/me/password-changed', { token: 'neon' })).status).toBe(200)
    expect(mustChange).toEqual([])
    expect((await call('POST', '/api/handoff', { token: 'neon', body: { site: 'spiritseeds' } })).status).toBe(200)
  })

  it('lists pending changes and pushes them all to production', async () => {
    const { call } = setup()
    const made = await call('POST', `${base}/documents`, { body: { type: 'event', data: event } })
    expect(made.statusCode).toBe(201)
    const before = await call('GET', `${base}/release`)
    expect(before.json.pending.map((d) => d.id)).toContain(made.json.id)
    const pushed = await call('POST', `${base}/release`, { body: {} })
    expect(pushed.statusCode).toBe(200)
    expect(pushed.json.published.map((d) => d.id)).toContain(made.json.id)
    expect(pushed.json.pending).toEqual([])
  })
})
