// The console's API, one Lambda behind a function URL under
// admin.theedgeofthemap.com (StoryShaped ADR-0007). Every dependency is passed in
// (lambda.js wires the real ones), so the routing and the access rules are
// tested without AWS or Neon.
//
// Access: a request names a site. The bearer JWT is verified, the login must be
// a member of that site in the control project, and only then is the site's own
// project opened. The Origin must be one of the site's allowed origins.

import { gzipSync } from 'node:zlib'
import { createService, ServiceError } from '../core/service.js'
import { createPgRepo } from './repo-pg.js'
import { createPgMediaRepo, pgUses, pgUsage } from './media-pg.js'
import { createMedia } from '../core/media.js'
import { checkSchema, defaultData, withSeo, publishedPages, TRAINING_CRAWLERS } from '../schema/schema.js'
import { createManage } from './manage.js'
import { createRequests } from './requests.js'
import { createReads } from './reads.js'
import { createTraffic } from './traffic.js'
import { createPublished, PUBLIC_SITE_FIELDS } from './published.js'
import { createPrerender, pageMeta, pathMeta } from './prerender.js'
import { mergeCustom, checkCustom, droppedCustom } from '../schema/custom.js'

// The console shrinks every photo before it goes up (images.js: 600 KB for a
// standard photo, 2.5 MB at full quality), so anything larger did not come
// through it and is refused rather than stored and served to every visitor.
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024
const IMAGE_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/avif': 'avif' }
// Short clips for a photos field that allows video (a slideshow). They go up as
// recorded, so their limit is larger; a browser cannot shrink a video cheaply.
const MAX_VIDEO_BYTES = 200 * 1024 * 1024
const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' }

function json(status, body, headers = {}) {
  return { statusCode: status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }
}

// A Lambda answers with at most 6 MB. A site's whole Listing list passed that
// (413, RequestEntityTooLarge), so a large text answer goes gzipped when the
// browser accepts it: JSON shrinks about tenfold, base64 adds a third back.
const GZIP_OVER = 256 * 1024
function compress(event, res) {
  if (!res || res.isBase64Encoded || typeof res.body !== 'string' || res.body.length < GZIP_OVER) return res
  const h = event.headers ?? {}
  if (!/\bgzip\b/.test(h['accept-encoding'] ?? h['Accept-Encoding'] ?? '')) return res
  const vary = res.headers?.vary ? `${res.headers.vary}, Accept-Encoding` : 'Accept-Encoding'
  return { ...res, headers: { ...res.headers, 'content-encoding': 'gzip', vary }, isBase64Encoded: true, body: gzipSync(res.body).toString('base64') }
}

function cors(origin, site) {
  if (!origin || !site?.allowed_origins?.includes(origin)) return {}
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'access-control-max-age': '600',
    vary: 'Origin',
  }
}

// A site's logo as an absolute URL: the schema names it as a path on the
// site's own domain.
function logoOf(schema, origin) {
  const logo = schema?.brand?.logo
  if (!logo || !origin) return null
  try { return new URL(logo, origin).href } catch { return null }
}

function parseBody(event) {
  if (!event.body) return {}
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body
  try {
    return JSON.parse(raw)
  } catch {
    throw new ServiceError(400, 'Body must be JSON.')
  }
}

// deps: {
//   control: { query(sql, params) }                   Edge of the Map's project
//   siteDb(site): Promise<{ query }>                  that customer's project
//   verifyToken(jwt): Promise<{ id, email, site? }>   throws when invalid; `site`
//                                                     is set on an editor token
//   signEditorToken({ id, email, name, site }): Promise<string>
//   releases(): Promise<[{ version, integrity }]>      released console versions
//   createLogin({ email, password, name }): Promise<{ id }>   a new Neon Auth login
//   presign({ bucket, key, contentType, bytes }): Promise<string>
//   removeObject({ bucket, key }): Promise   optional: deletes a file the library let go
//   media: { bucket, baseUrl }                        the shared photo bucket; each site
//                                                     writes under sites/<slug>/. A site's own
//                                                     media_bucket, where set, overrides it.
//   sanitize(schema): (type, data) => data
//   sendEmail({ to, subject, text }), sendPush(sub, payload, vapid), generateVapid()   see requests.js
//   monitors: { list, connect, disconnect }, see monitors.js
//   heartbeat: { beat(authorization, body), status() }         optional: see heartbeat.js
//   published: { read(slug), write(slug, snapshot) }   optional: where published.js keeps
//                                                     each site's snapshot (lambda.js: S3).
//                                                     Without it, public reads query Neon.
// }
export function createHandler(deps) {
  const siteCache = new Map()
  const resetTries = new Map() // ip -> timestamps, per warm container
  const helpTries = new Map()
  const requests = createRequests(deps)
  const traffic = createTraffic({ control: deps.control })
  const prerender = createPrerender({ fetch: deps.fetch })
  const manage = createManage({ ...deps, requests, reads: createReads(deps) }, { onSiteChange: (slug) => { siteCache.delete(slug); changed.add(slug) } })
  // Sites whose published snapshot is rebuilt once the request that changed
  // them has answered (handle, below).
  const changed = new Set()

  function allow(tries, ip, now = Date.now()) {
    const recent = (tries.get(ip) ?? []).filter((t) => now - t < 10 * 60_000)
    if (recent.length >= 5) return false
    recent.push(now)
    tries.set(ip, recent)
    return true
  }

  async function loadSite(slug) {
    const hit = siteCache.get(slug)
    if (hit && hit.at > Date.now() - 60_000) return hit.site
    const { rows } = await deps.control.query('SELECT * FROM sites WHERE slug = $1', [slug])
    const site = rows[0] ?? null
    if (site) {
      // The owner's own types over the shipped schema (schema/custom.js).
      site.base_schema = site.schema
      site.schema = withSeo(mergeCustom(site.schema, site.custom_schema))
      const problems = checkSchema(site.schema)
      if (problems.length) throw new ServiceError(500, `Site schema is invalid: ${problems[0]}`)
    }
    siteCache.set(slug, { site, at: Date.now() })
    return site
  }

  // The published snapshot (published.js): built from both databases, read by
  // every public route so that visitors and monitors never wake Neon.
  const published = deps.published && createPublished({
    read: deps.published.read,
    write: deps.published.write,
    async build(slug) {
      siteCache.delete(slug)
      const site = await loadSite(slug)
      if (!site) return null
      const svc = await serviceFor(site)
      const docs = {}
      for (const type of Object.keys(site.schema.types ?? {})) {
        const list = await svc.listPublished(type)
        if (list.length) docs[type] = list
      }
      return { site: Object.fromEntries(PUBLIC_SITE_FIELDS.map((k) => [k, site[k]])), docs, builtAt: new Date().toISOString() }
    },
  })
  // What a public route reads a site's published documents with. Without a
  // snapshot (none configured, or it cannot be built while a database is
  // down) the site's project is asked, as before snapshots.
  const fromDb = (site) => async (t) => (await serviceFor(site)).listPublished(t)
  const publishedOf = (site) => (published
    ? (t) => published.list(site.slug, t).catch((err) => { console.warn('[console-api] snapshot unavailable, reading Neon', site.slug, err?.message); return fromDb(site)(t) })
    : fromDb(site))
  async function publicSite(slug) {
    try { return await published.site(slug) } catch (err) {
      console.warn('[console-api] snapshot unavailable, reading the control project', slug, err?.message)
      return null
    }
  }

  async function verified(event) {
    const header = event.headers?.authorization ?? event.headers?.Authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null
    if (!token) throw new ServiceError(401, 'Sign in to edit.')
    try {
      return await deps.verifyToken(token)
    } catch {
      throw new ServiceError(401, 'Your sign-in has expired.')
    }
  }

  // Still on an operator's temporary password (control migration 008). Before
  // that migration runs the table is missing (42P01), which means no one is.
  async function passwordChangeRequired(userId) {
    try {
      return (await deps.control.query('SELECT 1 FROM password_change_required WHERE user_id = $1', [userId])).rows.length > 0
    } catch (err) {
      if (err?.code === '42P01') return false
      throw err
    }
  }

  async function authorize(event, site) {
    const user = await verified(event)
    // The login's name comes along so the site can greet its editor by it.
    const { rows } = await deps.control.query(
      `SELECT m.role, u.name FROM site_members m LEFT JOIN neon_auth."user" u ON u.id::text = m.user_id
       WHERE m.site_id = $1 AND m.user_id = $2`, [site.id, user.id])
    if (!rows.length) throw new ServiceError(403, 'This login cannot edit this site.')
    // An editor token opens one site only.
    if (user.site && user.site !== site.slug) throw new ServiceError(403, 'This sign-in is for another site.')
    return { ...user, name: rows[0].name ?? user.name ?? null, role: rows[0].role }
  }

  // The site's sitemap and structured data settings (schema.js, checkSchema):
  // the saved schema's, else the ones shipped with this deploy, so a new or
  // changed `sitemap` or `structuredData` works before the site is saved on
  // the Manage page.
  async function withSitemap(site) {
    const missing = ['sitemap', 'structuredData', 'robots', 'seoPages'].filter((k) => !site.schema[k])
    if (!missing.length || !deps.siteSchema) return site.schema
    const shipped = await deps.siteSchema(site.slug).catch(() => null)
    const add = Object.fromEntries(missing.filter((k) => shipped?.[k]).map((k) => [k, shipped[k]]))
    return Object.keys(add).length ? { ...site.schema, ...add } : site.schema
  }

  // A file on the page route needs a rule on the site's Amplify app, but only if
  // the site has it: scanners ask every site for files it never had, and those
  // are not worth a warning. Each address is looked for once per container.
  const looked = new Set()
  async function warnUnruled(site, base, path) {
    const key = `${site.slug} ${path}`
    // /_static/ here is this very look, come back round by the app's rules.
    if (path.startsWith('/_static/') || looked.has(key) || looked.size >= 500) return
    looked.add(key)
    try {
      const res = await (deps.fetch ?? globalThis.fetch)(`${base}/_static${encodeURI(path)}`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(2000) })
      // An app answers an unknown address with its own page, so HTML is not the file.
      if (!res.ok || /^text\/html/i.test(res.headers.get('content-type') ?? '')) return
    } catch { /* could not look: say so below rather than miss a real one */ }
    console.warn('[console-api] a file reached the page route; add a rule for it on the Amplify app', site.slug, path)
  }

  // The address a public request came in on (Amplify's X-Forwarded-Host) when
  // it is one of the site's own, else its first; a preview address is kept
  // from search engines.
  function askingHost(event, site) {
    const fwd = String(event.headers?.['x-forwarded-host'] ?? '').split(',')[0].trim().toLowerCase()
    const own = site.allowed_origins.find((o) => o.toLowerCase() === `https://${fwd}`)
    const base = own ?? site.allowed_origins[0]
    return { base, preview: /^https:\/\/(preview\.|[^/]*\.amplifyapp\.com$)/i.test(base) }
  }

  async function serviceFor(site) {
    const db = await deps.siteDb(site)
    return createService({ schema: site.schema, repo: createPgRepo(db), sanitize: deps.sanitize(site.schema) })
  }

  async function route(event) {
    // HEAD is answered as GET (the function URL drops the body): uptime
    // monitors check pages with HEAD, and the pre-rendered pages are pages.
    const asked = event.requestContext?.http?.method ?? event.httpMethod
    const method = asked === 'HEAD' ? 'GET' : asked
    const path = (event.rawPath ?? event.path ?? '').replace(/\/+$/, '')
    const origin = event.headers?.origin ?? event.headers?.Origin
    const query = event.queryStringParameters ?? {}
    let headers = {}

    try {
      // homelabserv's heartbeat (heartbeat.js): its own token, never a login,
      // and answered without touching a database.
      if (method === 'POST' && path === '/api/heartbeat' && deps.heartbeat) {
        const sent = event.headers?.authorization ?? event.headers?.Authorization
        return json(200, await deps.heartbeat.beat(sent, parseBody(event)), { 'cache-control': 'no-store' })
      }

      // The admin home page asks for a password link. Neon Auth answers the same
      // whether or not the email has a login (to stop address probing); the owner
      // asked to be told which, so look it up first, throttled per caller.
      if (method === 'POST' && path === '/api/password-reset') {
        const ip = event.requestContext?.http?.sourceIp ?? 'unknown'
        if (!allow(resetTries, ip)) return json(429, { error: 'Too many tries. Wait ten minutes and try again.' }, { 'cache-control': 'no-store' })
        const email = String(parseBody(event).email ?? '').trim().toLowerCase()
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(400, { error: 'Enter an email address.' }, { 'cache-control': 'no-store' })
        const { rows } = await deps.control.query('SELECT 1 FROM neon_auth."user" WHERE lower(email) = $1 LIMIT 1', [email])
        if (!rows.length) return json(404, { exists: false, email }, { 'cache-control': 'no-store' })
        await deps.requestPasswordReset(email)
        return json(200, { exists: true, sent: true, email }, { 'cache-control': 'no-store' })
      }

      // "Can't sign in?" on the admin page, before any login: goes to operators
      // like a change request, throttled per caller like the reset link.
      if (method === 'POST' && path === '/api/signin-help') {
        const ip = event.requestContext?.http?.sourceIp ?? 'unknown'
        if (!allow(helpTries, ip)) return json(429, { error: 'Too many tries. Wait ten minutes and try again.' }, { 'cache-control': 'no-store' })
        return json(201, await requests.signinHelp(parseBody(event)), { 'cache-control': 'no-store' })
      }

      // Single sign-on to a site's editor. The admin page holds the Neon Auth
      // session (first-party there), and a site's own domain cannot read it, so
      // the admin page trades its Neon JWT for an editor token bound to one site
      // and hands it to that site in the URL fragment. Only a Neon JWT may ask:
      // an editor token cannot mint another.
      // The user has changed the temporary password an operator gave them
      // (the admin page calls this once auth.changePassword succeeds).
      if (method === 'POST' && path === '/api/me/password-changed') {
        const user = await verified(event)
        if (user.site) throw new ServiceError(403, 'Sign in on the admin page.')
        await deps.control.query('DELETE FROM password_change_required WHERE user_id = $1', [user.id])
        return json(200, { ok: true }, { 'cache-control': 'no-store' })
      }
      if (method === 'POST' && path === '/api/handoff') {
        const user = await verified(event)
        if (user.site) throw new ServiceError(403, 'Sign in on the admin page.')
        if (await passwordChangeRequired(user.id)) throw new ServiceError(403, 'Choose your own password first, on the admin page.')
        const slug = String(parseBody(event).site ?? '')
        const site = /^[a-z0-9-]+$/.test(slug) ? await loadSite(slug) : null
        if (!site) return json(404, { error: 'No such site.' }, { 'cache-control': 'no-store' })
        const member = await authorize(event, site)
        const token = await deps.signEditorToken({ id: member.id, email: member.email, name: member.name, site: site.slug })
        // Which of the site's addresses to open (production or a preview);
        // only one the site lists, so this cannot send a token elsewhere.
        const asked = parseBody(event).origin
        const url = site.allowed_origins.includes(asked) ? asked : site.allowed_origins[0]
        return json(200, { token, url }, { 'cache-control': 'private, no-store' })
      }

      // "Request a change" from the admin page (same origin, so no CORS): a
      // member of the named site, signed in there.
      if (method === 'POST' && path === '/api/requests') {
        const body = parseBody(event)
        const site = /^[a-z0-9-]+$/.test(String(body.site ?? '')) ? await loadSite(body.site) : null
        if (!site) return json(404, { error: 'No such site.' }, { 'cache-control': 'no-store' })
        const member = await authorize(event, site)
        return json(201, await requests.submit(site, member, body), { 'cache-control': 'no-store' })
      }

      // The signed-in user's own tickets, with the replies to them.
      if (method === 'GET' && path === '/api/me/requests') {
        const user = await verified(event)
        return json(200, await requests.mine(user), { 'cache-control': 'private, no-store' })
      }

      // "Request update" on one of the signed-in user's own open tickets.
      const nudge = path.match(/^\/api\/me\/requests\/([\w-]+)\/nudge$/)
      if (method === 'POST' && nudge) {
        const user = await verified(event)
        return json(200, await requests.nudge(nudge[1], user), { 'cache-control': 'no-store' })
      }

      // Anyone signed in on the admin page can be told about their tickets on
      // this device; an editor token (bound to one site) cannot subscribe.
      if (path === '/api/me/push' && (method === 'POST' || method === 'DELETE')) {
        const user = await verified(event)
        if (user.site) return json(403, { error: 'Sign in on the admin page.' }, { 'cache-control': 'no-store' })
        const body = parseBody(event)
        if (method === 'POST') await requests.subscribe(user, body.subscription)
        else await requests.unsubscribe(user, body.endpoint)
        return json(200, { ok: true }, { 'cache-control': 'no-store' })
      }

      // Web Push for operators on the admin page. The public key is public.
      if (method === 'GET' && path === '/api/push/key') return json(200, { key: await requests.publicKey() })

      // The management page (same origin): operators only, see manage.js.
      const mg = path.match(/^\/api\/manage(\/.*)?$/)
      if (mg) {
        const user = await verified(event)
        const body = ['POST', 'PUT', 'DELETE'].includes(method) ? parseBody(event) : {}
        return json(200, await manage(method, mg[1] ?? '', body, user), { 'cache-control': 'private, no-store' })
      }

      // The admin home page (same origin, so no CORS): the sites this login edits.
      if (method === 'GET' && path === '/api/me/sites') {
        const user = await verified(event)
        const { rows } = await deps.control.query(
          `SELECT s.slug, s.name, s.allowed_origins, s.schema, m.role FROM site_members m JOIN sites s ON s.id = m.site_id
           WHERE m.user_id = $1 ORDER BY s.name`, [user.id])
        const operator = !user.site && (await deps.control.query('SELECT 1 FROM operators WHERE user_id = $1', [user.id])).rows.length > 0
        const mustChangePassword = await passwordChangeRequired(user.id)
        return json(200, { email: user.email, operator, mustChangePassword, sites: rows.map((r) => ({ slug: r.slug, name: r.name, role: r.role, url: r.allowed_origins[0], origins: r.allowed_origins, logo: logoOf(r.schema, r.allowed_origins[0]) })) },
          { 'cache-control': 'private, no-store' })
      }

      const m = path.match(/^\/api\/sites\/([a-z0-9-]+)(\/.*)?$/)
      if (!m) return json(404, { error: 'Not found.' })
      const rest = m[2] ?? ''
      // A public read takes the site from its published snapshot; everything
      // else (editing, the page-view beacon) from the control project.
      const publicRead = published && method === 'GET' && (['/boot', '/seo', '/sitemap.xml', '/robots.txt'].includes(rest) || rest.startsWith('/public/') || /^\/page(\/|$)/.test(rest))
      const site = (publicRead && await publicSite(m[1])) || await loadSite(m[1])
      if (!site) return json(404, { error: 'No such site.' })
      // The two public reads are open to any origin. CloudFront caches them
      // keyed on the path alone, ignoring Vary: Origin, so a per-origin
      // allow header was served to whoever asked next: a copy cached from the
      // admin page (same origin, so no header at all) stopped the site's loader
      // from opening the editor until it expired. They carry no credentials
      // and anyone can read them without a browser, so * gives nothing away.
      const isPublic = method === 'GET' && (['/boot', '/seo', '/sitemap.xml', '/robots.txt'].includes(rest) || rest.startsWith('/public/') || /^\/page(\/|$)/.test(rest))
      headers = isPublic ? { 'access-control-allow-origin': '*' } : cors(origin, site)
      // A browser request from anywhere else gets no CORS headers, so the
      // browser refuses the response; refusing here as well saves the work.
      if (origin && !headers['access-control-allow-origin']) return json(403, { error: 'Origin not allowed.' })
      if (method === 'OPTIONS') return { statusCode: 204, headers, body: '' }

      // Public: what the loader and visitors need, no login.
      if (method === 'GET' && rest === '/boot') {
        return json(200, {
          site: site.slug, name: site.name, url: site.allowed_origins[0], logo: logoOf(site.schema, site.allowed_origins[0]), version: site.console_version,
          integrity: site.console_integrity, schema: site.schema,
        }, { ...headers, 'cache-control': 'public, max-age=60' })
      }
      const pub = rest.match(/^\/public\/([a-zA-Z0-9_]+)$/)
      if (method === 'GET' && pub) {
        const docs = await publishedOf(site)(pub[1])
        return json(200, docs, { ...headers, 'cache-control': 'public, max-age=30, stale-while-revalidate=300' })
      }

      // A page view or outbound link click from the loader's beacon (api/traffic.js). Only from one of
      // the site's own addresses, which the origin check above has confirmed.
      // Never fails the page: a problem is logged and the view goes uncounted.
      if (method === 'POST' && (rest === '/hit' || rest === '/click')) {
        if (origin) {
          try {
            const h = event.headers ?? {}
            const ip = String(h['x-forwarded-for'] ?? '').split(',')[0].trim() || event.requestContext?.http?.sourceIp || 'unknown'
            const who = { ip, userAgent: h['user-agent'] ?? event.requestContext?.http?.userAgent }
            if (rest === '/click') await traffic.recordClick(site, parseBody(event), who)
            else await traffic.record(site, parseBody(event), who)
          } catch (err) {
            console.warn(`[console-api] ${rest === '/click' ? 'link click' : 'page view'} not counted`, err?.message)
          }
        }
        return { statusCode: 204, headers: { ...headers, 'cache-control': 'no-store' }, body: '' }
      }

      // Public: each published page's Search and sharing values by its path,
      // for the loader to put in the head (schema.js, SEO_FIELD). Only pages
      // with something set are listed.
      if (method === 'GET' && rest === '/seo') {
        // As the pre-rendered page has them (prerender.js, pageMeta): the owner's
        // values, else the page's own title, first words and first photo.
        const schema = await withSitemap(site)
        const { base } = askingHost({ headers: { 'x-forwarded-host': String(origin ?? '').replace(/^https:\/\//, '') } }, site)
        const pages = {}
        for (const [path, doc] of await publishedPages(schema, publishedOf(site))) {
          const m = pageMeta(schema, site.name, path, doc, base)
          const entry = Object.fromEntries(Object.entries({ title: m.title, description: m.description, image: m.image, noindex: m.noindex || undefined }).filter(([, v]) => v))
          if (Object.keys(entry).length) pages[path] = entry
        }
        // Addresses with no document that the schema gives a head (seoPages).
        for (const path of Object.keys(schema.seoPages ?? {})) {
          const m = pages[path] ? null : pathMeta(schema, site.name, path, base)
          const entry = m && Object.fromEntries(Object.entries({ title: m.title, description: m.description, image: m.image }).filter(([, v]) => v))
          if (entry && Object.keys(entry).length) pages[path] = entry
        }
        return json(200, { pages }, { ...headers, 'cache-control': 'public, max-age=60, stale-while-revalidate=300' })
      }

      // Public: the site's sitemap and robots.txt, which each site serves at its
      // own /sitemap.xml and /robots.txt through an Amplify rewrite (200) to
      // here. Addresses use the host that asked (Amplify's X-Forwarded-Host)
      // when it is one of the site's own, else its first address. A preview
      // address (preview.*, *.amplifyapp.com) is closed to crawlers entirely.
      if (method === 'GET' && (rest === '/sitemap.xml' || rest === '/robots.txt')) {
        const { base, preview } = askingHost(event, site)
        const cache = { 'cache-control': 'public, max-age=300, stale-while-revalidate=3600', vary: 'X-Forwarded-Host' }
        if (rest === '/robots.txt') {
          // A site whose schema sets robots.blockTraining turns away the crawlers
          // that gather AI training data; search and AI-search crawlers still
          // reach it through the `*` group (schema.js, TRAINING_CRAWLERS).
          const training = (await withSitemap(site)).robots?.blockTraining === true
            ? `${TRAINING_CRAWLERS.map((a) => `User-agent: ${a}`).join('\n')}\nDisallow: /\n\n` : ''
          const body = preview ? 'User-agent: *\nDisallow: /\n' : `${training}User-agent: *\nAllow: /\nDisallow: /_edit/\nDisallow: /preview\n\nSitemap: ${base}/sitemap.xml\n`
          return { statusCode: 200, headers: { ...headers, ...cache, 'content-type': 'text/plain; charset=utf-8' }, body }
        }
        const sm = (await withSitemap(site)).sitemap ?? {}
        const exclude = new Set(sm.exclude ?? [])
        const urls = new Map((sm.paths ?? []).map((p) => [p, null]))
        for (const [path, doc] of await publishedPages(await withSitemap(site), publishedOf(site))) {
          if (doc.data?.seo?.noindex !== true && !urls.get(path)) urls.set(path, doc.publishedAt ?? null)
        }
        const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        const entries = [...urls].filter(([p]) => !exclude.has(p)).sort(([a], [b]) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)))
          .map(([p, at]) => `  <url><loc>${esc(base + p)}</loc>${at ? `<lastmod>${new Date(at).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`)
        const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`
        return { statusCode: 200, headers: { ...headers, ...cache, 'content-type': 'application/xml; charset=utf-8' }, body }
      }

      // Public: a page of the site, pre-rendered (api/prerender.js). The site's
      // Amplify app rewrites its page addresses here; its files have rules of
      // their own ahead of that one, and a file that reaches here anyway is sent
      // to /_static/, which the app serves from its build.
      const pg = rest.match(/^\/page(\/.*)?$/)
      if (method === 'GET' && pg) {
        let path = '/'
        try { path = decodeURIComponent(pg[1] ?? '/').replace(/(.)\/+$/, '$1') || '/' } catch { /* as / */ }
        if (/\.[a-z0-9]+$/i.test(path)) {
          await warnUnruled(site, askingHost(event, site).base, path)
          return { statusCode: 302, headers: { location: `/_static${path}`, 'cache-control': 'public, max-age=300' }, body: '' }
        }
        const { base, preview } = askingHost(event, site)
        // Documents come from the published snapshot (the site's project
        // without one), read inside prerender's fallback, so a read that fails
        // still serves the bare page.
        const schema = await withSitemap(site)
        const { html, found, failed } = await prerender({
          schema, siteName: site.name, base, path, preview,
          listPublished: publishedOf(site),
        })
        // An address with no page answers 404, so search engines drop it rather
        // than index the app's own "not found" as a page. The body is still the
        // app, which renders as before. Addresses the app serves without a page
        // of their own (the schema's sitemap paths, exclusions and aliases, the
        // editor's /preview) answer 200, as does any page when the database failed.
        const sm = schema.sitemap ?? {}
        const known = found || failed || path === '/preview' || path.startsWith('/_edit/')
          || [...(sm.paths ?? []), ...(sm.exclude ?? []), ...Object.keys(sm.aliases ?? {})].includes(path)
        return { statusCode: known ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8', vary: 'X-Forwarded-Host',
          'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400, stale-if-error=86400' }, body: html }
      }

      // Everything else edits, so it needs a member's login.
      // Never cacheable: CloudFront sits in front of this API and keys on the path,
      // so a cached draft list would be served to the next caller.
      headers = { ...headers, 'cache-control': 'private, no-store' }
      // The site's own sign-in (its account button): a login made on the site
      // trades its Neon Auth token for an editor token when it is a member, as
      // the admin page's handoff does. A visitor's login answers 403 here.
      if (method === 'POST' && rest === '/handoff') {
        const user = await verified(event)
        if (user.site) throw new ServiceError(403, 'Sign in again.')
        if (await passwordChangeRequired(user.id)) throw new ServiceError(403, 'Choose your own password first, on the admin page.')
        const member = await authorize(event, site)
        const token = await deps.signEditorToken({ id: member.id, email: member.email, name: member.name, site: site.slug })
        return json(200, { token, email: member.email ?? null, name: member.name ?? null, role: member.role }, headers)
      }
      // Visitors over the last 30 days (or ?days=): the site's members on the
      // admin page's Visitors fold, and operators for any site on the Manage page.
      if (method === 'GET' && rest === '/traffic') {
        const user = await verified(event)
        const operator = !user.site && (await deps.control.query('SELECT 1 FROM operators WHERE user_id = $1', [user.id])).rows.length > 0
        if (!operator) await authorize(event, site)
        return json(200, await traffic.report(site, query.days ?? 30), headers)
      }
      const user = await authorize(event, site)
      // Who this sign-in is, for a site's own backend guarding its admin routes
      // (StoryShaped's inventory): a 200 means a member of this site.
      if (method === 'GET' && rest === '/me') return json(200, { id: user.id, email: user.email ?? null, role: user.role }, headers)
      // The owner's own section and collection types (schema/custom.js). Owners
      // only; a type still used by a document cannot be dropped.
      if (method === 'PUT' && rest === '/custom-schema') {
        if (user.role !== 'owner') throw new ServiceError(403, 'Only the site owner can change its types.')
        const custom = parseBody(event).custom ?? {}
        const problems = checkCustom(site.base_schema ?? site.schema, custom)
        if (problems.length) throw new ServiceError(400, `Those types cannot be saved: ${problems[0]}`, { errors: problems })
        const gone = droppedCustom(site.custom_schema, custom)
        if (gone.types.length || gone.blocks.length) {
          const db = await deps.siteDb(site)
          for (const t of gone.types) {
            if ((await db.query('SELECT 1 FROM documents WHERE type = $1 LIMIT 1', [t])).rows.length) {
              throw new ServiceError(409, `"${site.custom_schema.types[t].label}" still has entries. Delete them first.`)
            }
          }
          for (const b of gone.blocks) {
            if ((await db.query(`SELECT 1 FROM documents WHERE data::text LIKE $1 OR published_data::text LIKE $1 LIMIT 1`, [`%"_type": "${b}"%`])).rows.length) {
              throw new ServiceError(409, `"${site.custom_schema.blocks[b].label}" is still on a page. Remove those sections first.`)
            }
          }
        }
        await deps.control.query('UPDATE sites SET custom_schema = $2, updated_at = now() WHERE id = $1', [site.id, custom])
        siteCache.delete(site.slug)
        return json(200, { schema: mergeCustom(site.base_schema ?? site.schema, custom) }, headers)
      }
      // The owner's status page (admin page, account view): each address of
      // the site with its uptime monitor, and what the site is wired to
      // (schema `connections`), each set or not from the published settings.
      if (method === 'GET' && rest === '/status') {
        let monitors = []
        try { monitors = deps.monitors ? (await deps.monitors.list()).monitors ?? [] : [] } catch { /* shown as unknown */ }
        const hostOf = (u) => { try { return new URL(u).host } catch { return null } }
        const origins = site.allowed_origins.map((url) => {
          const m = monitors.find((x) => hostOf(x.url) === hostOf(url))
          return { url, monitor: m ? { status: m.status, uptimeMonth: m.uptimeMonth, uptimeDay: m.uptimeDay } : null }
        })
        const conns = site.schema.connections ?? []
        const svc = await serviceFor(site)
        const settingsOf = {}
        for (const type of new Set(conns.map((c) => c.type ?? 'settings'))) {
          // The schema's defaults under what is published, as the site reads them
          // (a switch on by default, an address it ships with), so a row says
          // Connected exactly when the site shows it.
          const fields = site.schema.types[type]?.fields
          const own = fields ? (await svc.listPublished(type))[0]?.data ?? {} : {}
          settingsOf[type] = { ...defaultData(fields ?? [], site.schema), ...Object.fromEntries(Object.entries(own).filter(([, v]) => v !== '' && v != null)) }
        }
        const connections = conns.map((c) => {
          const value = c.field ? settingsOf[c.type ?? 'settings']?.[c.field] : null
          const on = c.field ? (Array.isArray(value) ? value.length > 0 : Boolean(value)) &&(!c.switch || settingsOf[c.type ?? 'settings']?.[c.switch] === true) : true
          return { label: c.label, help: c.help ?? null, connected: on, detail: on ? (c.show ? String(value) : c.detail ?? null) : null }
        })
        return json(200, { origins, connections }, headers)
      }
      // "Request a change" from the editor on the site itself.
      if (method === 'POST' && rest === '/requests') return json(201, await requests.submit(site, user, parseBody(event)), headers)
      const svc = await serviceFor(site)
      const body = ['POST', 'PUT'].includes(method) ? parseBody(event) : {}

      // "To the Developer" in the editor: what is not yet live, and pushing it.
      // A `request` with the push goes to Edge of the Map as a change request,
      // only once the push has gone through.
      if (method === 'GET' && rest === '/release') return json(200, { pending: await svc.pending() }, headers)
      if (method === 'POST' && rest === '/release') {
        const result = await svc.publishAll(user)
        const note = String(body.request ?? '').trim()
        if (note) {
          const pushed = `Pushed ${result.published.length} change${result.published.length === 1 ? '' : 's'} to production${result.published.length ? `: ${result.published.map((d) => d.title).join(', ')}` : ''}.`
          result.request = await requests.submit(site, user, { body: `${note}

${pushed}`, page: body.page })
        }
        return json(200, { ...result, pending: await svc.pending() }, headers)
      }
      // Leaving with unpublished changes: put every edited document back to what is live.
      if (method === 'POST' && rest === '/release/discard') return json(200, { ...(await svc.discardAll(user)), pending: await svc.pending() }, headers)

      if (method === 'GET' && rest === '/documents') return json(200, await svc.list(query.type), headers)
      if (method === 'POST' && rest === '/documents') return json(201, await svc.create(body, user), headers)

      if (method === 'POST' && rest === '/uploads') {
        // The shared bucket, each site in its own folder (sites/<slug>/uploads/), unless the
        // site has a bucket of its own: there every file goes under pageAssets/.
        const own = Boolean(site.media_bucket)
        const bucket = own ? site.media_bucket : deps.media?.bucket
        const baseUrl = own ? site.media_base_url : deps.media?.baseUrl
        if (!bucket || !baseUrl) return json(503, { error: 'Photo storage is not set up for this site yet.' }, headers)
        const video = VIDEO_TYPES[body.contentType]
        const ext = IMAGE_TYPES[body.contentType] ?? video
        if (!ext) return json(415, { error: 'Photos must be WebP, JPEG, PNG or AVIF; videos MP4, WebM or MOV.' }, headers)
        if (!(body.bytes > 0 && body.bytes <= (video ? MAX_VIDEO_BYTES : MAX_UPLOAD_BYTES))) {
          return json(413, { error: video ? 'Video is too large (200 MB at most).' : 'Photo is too large (3 MB at most). Upload it through the editor, which shrinks it first.' }, headers)
        }
        // The file's own name, made safe for an address, then 8 random characters so two
        // uploads of "IMG_0001" never collide: pageAssets/2026-11/sitar-evening-3f9a1c2b.webp.
        const stem = String(body.name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
          .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
        const tail = globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 8)
        const key = `${own ? 'pageAssets' : `sites/${site.slug}/uploads`}/${new Date().toISOString().slice(0, 7)}/${stem ? `${stem}-${tail}` : globalThis.crypto.randomUUID()}.${ext}`
        const uploadUrl = await deps.presign({ bucket, key, contentType: body.contentType, bytes: body.bytes })
        return json(200, { uploadUrl, key, src: `${baseUrl.replace(/\/$/, '')}/${key}` }, headers)
      }

      // The media library (core/media.js): what was uploaded, named and in folders.
      if (rest === '/media' || rest.startsWith('/media/')) {
        const db = await deps.siteDb(site)
        const media = createMedia({ repo: createPgMediaRepo(db), uses: (src) => pgUses(db, src), usage: () => pgUsage(db) })
        const own = Boolean(site.media_bucket)
        const bucket = own ? site.media_bucket : deps.media?.bucket
        const baseUrl = String((own ? site.media_base_url : deps.media?.baseUrl) ?? '').replace(/\/$/, '')
        if (method === 'GET' && rest === '/media') return json(200, await media.list(), headers)
        if (method === 'POST' && rest === '/media') {
          // Only this site's own uploads: an address elsewhere is not its file to keep or delete.
          // An own bucket keeps them under pageAssets/ (uploads/ before 1.29).
          const prefixes = own ? [`${baseUrl}/pageAssets/`, `${baseUrl}/uploads/`] : [`${baseUrl}/sites/${site.slug}/uploads/`]
          if (!baseUrl || !prefixes.some((p) => String(body.src ?? '').startsWith(p))) throw new ServiceError(400, 'Only files uploaded to this site go in its library.')
          const key = String(body.src).slice(baseUrl.length + 1)
          return json(201, await media.add({ ...body, key }, user), headers)
        }
        if (method === 'POST' && rest === '/media/folders') return json(201, { path: await media.addFolder(body.path) }, headers)
        if (method === 'PUT' && rest === '/media/folders') return json(200, { path: await media.renameFolder(body.from, body.to) }, headers)
        if (method === 'DELETE' && rest === '/media/folders') return json(200, { path: await media.removeFolder(query.path) }, headers)
        const one = rest.match(/^\/media\/([0-9a-f-]{36})$/i)
        if (one && method === 'PUT') return json(200, await media.update(one[1], body), headers)
        if (one && method === 'DELETE') {
          const item = await media.remove(one[1])
          // The record is gone either way; a file left in the bucket is only
          // cost, so it is listed for an operator to remove (Manage, Usage).
          if (item.key && bucket) {
            try {
              if (!deps.removeObject) throw new Error('this API cannot delete files')
              await deps.removeObject({ bucket, key: item.key })
            } catch (err) {
              console.warn(`[media] ${item.key} not deleted from ${bucket}: ${err.message}`)
              await deps.control.query(`INSERT INTO orphan_files (bucket, key, site_id, error) VALUES ($1, $2, $3, $4)
                ON CONFLICT (bucket, key) DO UPDATE SET error = $4, failed_at = now()`, [bucket, item.key, site.id, err.message])
                .catch((e) => console.warn(`[media] ${item.key} not listed as left in storage: ${e.message}`))
            }
          }
          return json(200, { ok: true }, headers)
        }
        return json(404, { error: 'Not found' }, headers)
      }

      const doc = rest.match(/^\/documents\/([0-9a-f-]{36})(\/(duplicate|publish|unpublish|discard))?$/i)
      if (doc) {
        const [, id, , action] = doc
        if (method === 'GET' && !action) return json(200, await svc.get(id), headers)
        if (method === 'PUT' && !action) return json(200, await svc.save(id, body, user), headers)
        if (method === 'DELETE' && !action) return json(200, await svc.remove(id, { baseVersion: Number(query.baseVersion) }), headers)
        if (method === 'POST' && action === 'duplicate') return json(201, await svc.duplicate(id, user), headers)
        if (method === 'POST' && action === 'publish') return json(200, await svc.publish(id, body, user), headers)
        if (method === 'POST' && action === 'unpublish') return json(200, await svc.unpublish(id, body, user), headers)
        if (method === 'POST' && action === 'discard') return json(200, await svc.discard(id, body, user), headers)
      }
      return json(404, { error: 'Not found.' }, headers)
    } catch (err) {
      if (err instanceof ServiceError) {
        return json(err.status, { error: err.message, errors: err.errors, current: err.current }, headers)
      }
      console.error('[console-api]', err)
      // The management page is operator-only (checked before any other query),
      // and its logs are not to hand, so it shows the cause.
      const detail = path.startsWith('/api/manage') ? ` (${err.message})` : ''
      return json(500, { error: `Something went wrong on our side.${detail}` }, headers)
    }
  }

  // A change to what visitors see rebuilds that site's snapshot before the
  // owner's request answers, so the next visitor gets it. A failed rebuild is
  // logged; the old snapshot keeps serving until the next change.
  const PUBLISHES = /^\/(custom-schema|release(\/discard)?|documents\/[^/]+\/(publish|unpublish|discard))$/
  return async function handle(event) {
    const res = compress(event, await route(event))
    if (!published) return res
    const method = event.requestContext?.http?.method ?? event.httpMethod
    const m = (event.rawPath ?? event.path ?? '').replace(/\/+$/, '').match(/^\/api\/sites\/([a-z0-9-]+)(\/.*)?$/)
    if (m && res.statusCode < 300 && method !== 'GET' && (PUBLISHES.test(m[2] ?? '') || (method === 'DELETE' && /^\/documents\/[^/]+$/.test(m[2] ?? '')))) changed.add(m[1])
    for (const slug of [...changed]) {
      changed.delete(slug)
      try { await published.refresh(slug) } catch (err) { console.warn('[console-api] published snapshot not rebuilt', slug, err?.message) }
    }
    return res
  }
}
