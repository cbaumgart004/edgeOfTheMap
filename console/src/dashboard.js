// admin.theedgeofthemap.com: sign in, then the sites this login edits, each
// opening on its own live page with the editor. Also where a password is set
// or reset. A site link signs the owner into that site's editor too (handoff).
// Same sign-in code as the console (auth.js), reached through this
// host's /_edit/auth rewrite.

import { neonAuth } from './auth.js'
import { mountRunes, mountSigils } from './runes.js'
import { attention, eventKey, groupLog, isDown, isOpen, isProblem, outages, ticketKey, TICKET_VIEWS, unread, viewOf } from './attention.js'

const auth = neonAuth({ base: '/_edit/auth' })
const $ = (sel) => document.querySelector(sel)
// A login's one name (neon_auth "user".name, "First Last" from sign-up) as its
// first name and the rest, for the First and Last columns.
const splitName = (name) => {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ')
  const i = n.indexOf(' ')
  return i < 0 ? [n, ''] : [n.slice(0, i), n.slice(i + 1)]
}
const nameCells = (name) => splitName(name).map((p, i) => `<span class="m-${i ? 'last' : 'first'}">${esc(p || (i ? '' : '—'))}</span>`).join('')
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// Straight to the management page: take its wide layout before the first paint,
// so the side scenes are sized and painted once, not again when it loads.
if (new URLSearchParams(location.search).has('manage')) document.querySelector('main').classList.add('is-wide')

function show(id) {
  for (const el of document.querySelectorAll('[data-view]')) el.hidden = el.dataset.view !== id
  document.querySelector('main').classList.toggle('is-wide', id === 'manage')
}

async function api(method, path, body) {
  const token = await auth.getToken()
  if (!token) { show('signin'); throw new Error('Sign in again.') }
  const res = await fetch(path, {
    method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
  return data
}
// A toast pinned to the bottom of the screen, so it is seen however far down
// the page the owner is. Confirmations fade; errors stay until the next message.
let sayTimer = null
function say(msg, isError = false) {
  const el = $('#msg')
  clearTimeout(sayTimer)
  el.textContent = msg ?? ''
  el.className = isError ? 'msg is-error' : 'msg'
  if (msg && !isError && !/…$/.test(msg)) sayTimer = setTimeout(() => { el.textContent = '' }, 4000)
}

// Trades this page's sign-in for an editor token for one site and goes there
// with it in the URL fragment, which is never sent to a server. `back` is a path
// on that site; the site's address itself comes from the API, so this cannot be
// pointed at another domain.
// The site this login last opened, for defaults such as the request form's.
const LAST_SITE = 'eotm:last-site'

async function handoff(site, back = '/', origin) {
  try { localStorage.setItem(LAST_SITE, site) } catch { /* private mode */ }
  say('Opening the editor…')
  const token = await auth.getToken()
  if (!token) return show('signin')
  const res = await fetch('/api/handoff', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ site, origin }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) return say(data.error ?? 'Could not open the editor.', true)
  let url = new URL(back, data.url)
  if (url.origin !== new URL(data.url).origin) url = new URL('/', data.url)
  if (!url.searchParams.has('edit')) url.searchParams.set('edit', '')
  location.assign(`${url.href.replace(/edit=(&|$)/, 'edit$1')}#eotm-token=${data.token}`)
}

// A site's editor sends the owner here to sign in (?handoff=<site>&return=<path>).
const pending = (() => {
  const q = new URLSearchParams(location.search)
  return q.get('handoff') ? { site: q.get('handoff'), back: q.get('return') ?? '/', origin: q.get('origin') ?? undefined } : null
})()

// A site's logo, or its initial when it has none or the image fails to load.
const initial = (name) => `<span class="logo is-initial" aria-hidden="true">${esc(String(name ?? '?').trim().charAt(0).toUpperCase())}</span>`
const logo = (s) => s.logo
  ? `<img class="logo" src="${esc(s.logo)}" alt="" loading="lazy" data-initial="${esc(s.name)}" />`
  : initial(s.name)
document.addEventListener('error', (e) => {
  if (e.target.matches?.('img.logo')) e.target.outerHTML = initial(e.target.dataset.initial)
}, true)

// Signing in for one site: say which, with its logo. The boot answer is public.
async function showForSite() {
  if (!pending || !/^[a-z0-9-]+$/.test(pending.site)) return
  try {
    const res = await fetch(`/api/sites/${pending.site}/boot`)
    if (!res.ok) return
    const s = await res.json()
    const box = $('#for-site')
    box.innerHTML = `${logo(s)}<span>Sign in to edit <strong>${esc(s.name)}</strong></span>`
    box.hidden = false
  } catch { /* the plain sign-in still works */ }
}

let myEmail = null
async function loadSites() {
  const token = await auth.getToken()
  if (!token) return show('signin')
  // ?manage: ask for the management page's three parts alongside, not after.
  if (new URLSearchParams(location.search).has('manage')) prefetch ??= fetchManage()
  const res = await fetch('/api/me/sites', { headers: { authorization: `Bearer ${token}` } })
  if (res.status === 401) return show('signin')
  const data = await res.json()
  // A login made with an operator's temporary password: nothing else until it is replaced.
  if (data.mustChangePassword) {
    $('#who-first').textContent = data.email ?? ''
    return show('first')
  }
  if (pending) return handoff(pending.site, pending.back, pending.origin)
  $('#who').textContent = data.email ?? ''
  myEmail = data.email ?? null
  $('#manage-open').hidden = !data.operator
  // Only an operator's browser keeps the management page.
  if (!data.operator) forgetManage()
  // An operator lands on the dashboard; ?sites (its "Your sites" link) and the
  // editor's ?site=<slug> open the list of sites.
  if (data.operator && (new URLSearchParams(location.search).has('manage') || !location.search)) return loadManage()
  $('#sites').innerHTML = data.sites.length
    ? data.sites.map((s) => `<li><a class="site" data-site="${esc(s.slug)}" href="${esc(s.url)}/?edit">${logo(s)}<div><strong>${esc(s.name)}</strong><span>${esc(s.url.replace(/^https:\/\//, ''))} · ${esc(s.role)}</span></div></a>${
      // A site with a preview (or a second domain): open that one instead.
      (s.origins ?? []).length > 1 ? `<p class="meta alts">Also open: ${s.origins.slice(1).map((o) => `<button type="button" class="link" data-site="${esc(s.slug)}" data-origin="${esc(o)}">${esc(o.replace(/^https:\/\//, ''))}</button>`).join(' · ')}</p>` : ''}<details class="status" data-status="${esc(s.slug)}"><summary>Changes and connections</summary><div class="status-body"><p class="meta">Loading…</p></div></details><details class="status traffic" data-traffic="${esc(s.slug)}"><summary>Visitors</summary><div class="status-body"><p class="meta">Loading…</p></div></details></li>`).join('')
    : '<li class="empty">No sites yet. Ask Edge of the Map to add you to one.</li>'
  // ?site=<slug> (the editor's settings button): that site's status, open.
  const asked = new URLSearchParams(location.search).get('site')
  const box = asked && [...document.querySelectorAll('#sites details.status')].find((d) => d.dataset.status === asked)
  if (box) { box.open = true; requestAnimationFrame(() => box.scrollIntoView({ block: 'start' })) }
  $('#request').hidden = !data.sites.length
  loadMine().catch(() => { $('#mine').hidden = true })
  $('#rq-site').innerHTML = data.sites.map((s) => `<option value="${esc(s.slug)}">${esc(s.name)}</option>`).join('')
  // A request is about one customer's site: preselect the one this login came
  // from or last opened, so it is not filed against the first in the list.
  const lastSite = (() => { try { return localStorage.getItem(LAST_SITE) } catch { return null } })()
  const preferred = [pending?.site, lastSite].find((s) => s && data.sites.some((x) => x.slug === s))
  if (preferred) $('#rq-site').value = preferred
  show('sites')
}

async function start() {
  // A site's editor signed out (auth.js redirect): end this session too, take
  // ?signout out of the address so a reload does not repeat it, and offer the
  // site's sign-in, which hands back to the site as usual.
  const q = new URLSearchParams(location.search)
  if (q.has('signout')) {
    forgetManage()
    await auth.signOut()
    q.delete('signout')
    history.replaceState(history.state, '', `${location.pathname}${q.size ? `?${q}` : ''}`)
    return show('signin')
  }
  const token = new URLSearchParams(location.search).get('token')
  if (token && location.pathname.startsWith('/reset')) return show('reset')
  const session = await auth.current()
  if (!session) return show('signin')
  sessionEmail = session.email ?? null
  if (sessionEmail && new URLSearchParams(location.search).has('manage')) showKeptManage(sessionEmail)
  await loadSites()
}
showForSite()

// Show or hide each password as typed, for phones especially.
for (const input of document.querySelectorAll('input[type=password]')) {
  const wrap = document.createElement('div')
  wrap.className = 'pw'
  input.replaceWith(wrap)
  const toggle = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Show' })
  toggle.setAttribute('aria-label', 'Show password')
  toggle.addEventListener('click', () => {
    const hidden = input.type === 'password'
    input.type = hidden ? 'text' : 'password'
    toggle.textContent = hidden ? 'Hide' : 'Show'
    toggle.setAttribute('aria-label', hidden ? 'Hide password' : 'Show password')
    input.focus()
  })
  wrap.append(input, toggle)
}

$('#cant').addEventListener('click', () => {
  const help = $('#help')
  help.hidden = !help.hidden
  $('#cant').setAttribute('aria-expanded', String(!help.hidden))
})

$('#help-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const email = $('#email').value.trim()
  if (!email) { $('#email').focus(); return say('Enter the email you sign in with, above.', true) }
  say('Sending…')
  try {
    const res = await fetch('/api/signin-help', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, body: $('#help-body').value }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return say(data.error ?? 'Could not send. Try again shortly.', true)
    $('#help-body').value = ''
    say(`Sent. We will reply to ${email}.`)
  } catch {
    say('Could not reach the server. Try again shortly.', true)
  }
})

$('#sites').addEventListener('click', (e) => {
  const alt = e.target.closest('button[data-origin]')
  if (alt) return handoff(alt.dataset.site, '/', alt.dataset.origin).catch((err) => say(err.message, true))
  const link = e.target.closest('a[data-site]')
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return
  e.preventDefault()
  handoff(link.dataset.site).catch((err) => say(err.message, true))
})

$('#signin-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  say('Signing in…')
  try {
    const session = await auth.signIn($('#email').value, $('#password').value)
    if (!session) throw new Error('Signed in, but no editing token came back. Tell Edge of the Map.')
    sessionEmail = session.email ?? null
    say('')
    await loadSites()
  } catch (err) {
    say(err.message, true)
  }
})

$('#forgot').addEventListener('click', async () => {
  const email = $('#email').value.trim()
  if (!email) { $('#email').focus(); return say('Enter your email above first.', true) }
  say('Checking…')
  try {
    const res = await fetch('/api/password-reset', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) say(`Sent. A link to set your password is on its way to ${data.email}. It comes from auth@mail.myneon.app; check spam if it is not there in a few minutes.`)
    else if (res.status === 404) say(`No login uses ${data.email ?? email}. Check the spelling, or ask Edge of the Map to add you.`, true)
    else say(data.error ?? 'Could not send the link. Try again shortly.', true)
  } catch {
    say('Could not reach the server. Try again shortly.', true)
  }
})

// Management page (operators): every site, its editor version, photo storage and members.
let state = null
// quiet: a refresh after a save, which must not clear the save's message.
// The page's requests at once; each is awaited where it is drawn. A
// failure is handled there, so none is left unhandled here.
let prefetch = null
// The page as last loaded, kept in this browser so the next visit draws it as
// soon as the session is confirmed, while the API (often a cold start) answers.
// Kept for the login that loaded it, and removed on sign-out.
const MANAGE_CACHE = 'eotm:manage'
let sessionEmail = null
function keptManage(email) {
  try {
    const c = JSON.parse(localStorage.getItem(MANAGE_CACHE))
    return c?.email === email && c.overview && Date.now() - c.at < 7 * 86_400_000 ? c : null
  } catch { return null }
}
function keepManage(part, value) {
  const email = myEmail ?? sessionEmail
  if (!email) return
  try {
    const c = JSON.parse(localStorage.getItem(MANAGE_CACHE))
    const next = c?.email === email ? c : { email }
    next[part] = value
    next.at = Date.now()
    localStorage.setItem(MANAGE_CACHE, JSON.stringify(next))
  } catch { /* private mode, or full: the page simply loads as before */ }
}
const forgetManage = () => { try { localStorage.removeItem(MANAGE_CACHE) } catch { /* private mode */ } }
// lists: only what the dashboard sums up, not the sites and logins.
function fetchManage({ lists = false } = {}) {
  const parts = { ...(lists ? {} : { overview: api('GET', '/api/manage') }), requests: api('GET', '/api/manage/requests'), monitors: api('GET', '/api/manage/monitors'), notices: api('GET', '/api/manage/notifications'), reads: api('GET', '/api/manage/read') }
  for (const [name, p] of Object.entries(parts)) p.then((v) => keepManage(name, v), () => {})
  parts.askedAt = Date.now()
  return parts
}
// Draws the kept page, if there is one for this login, and says it is refreshing.
function showKeptManage(email) {
  const c = keptManage(email)
  if (!c) return
  shownAt = c.at
  const settled = (v) => (v === undefined ? Promise.reject(new Error('Loading…')) : Promise.resolve(v))
  loadManage({ quiet: true, parts: { overview: settled(c.overview), requests: settled(c.requests), monitors: settled(c.monitors), notices: settled(c.notices), reads: settled(c.reads) } })
    .then(() => { if (!manageLoaded) say('Refreshing…') })
    .catch(() => {})
}
let manageLoaded = false
async function loadManage({ quiet = false, parts: given = null } = {}) {
  if (!quiet) say('Loading…')
  const parts = given ?? prefetch ?? fetchManage()
  if (!given) prefetch = null
  state = await parts.overview
  if (!quiet) say('')
  const versions = state.releases.map((r) => r.version).reverse()
  // An API older than the page sends no profileFields; show no company details rather than break.
  const profileFields = state.profileFields ?? []
  const urlFields = profileFields.filter((f) => f.kind === 'url')
  // A save re-renders the cards; keep open whichever details were open.
  const openDetails = new Set([...document.querySelectorAll('details.company[open]')].map((d) => d.closest('[data-slug]').dataset.slug))
  const openSites = new Set([...document.querySelectorAll('details.site-fold[open]')].map((d) => d.closest('[data-slug]').dataset.slug))
  // One click moves every site that is behind onto the newest editor.
  const behind = state.sites.filter((s) => s.console_version !== versions[0])
  $('#m-update-all').hidden = !behind.length
  $('#m-update-all').innerHTML = behind.length ? `<span class="meta">${behind.length} of ${state.sites.length} site${state.sites.length === 1 ? '' : 's'} behind editor ${esc(versions[0])}.</span>
    <button type="button" id="update-all" data-version="${esc(versions[0])}">Update all to ${esc(versions[0])}</button>` : ''
  // Each site folds to its name, so a long list is quick to find a way through.
  $('#m-sites').innerHTML = state.sites.map((s) => `
    <li class="card" data-slug="${esc(s.slug)}"><details class="fold site-fold">
      <summary><h3>${esc(s.name)}</h3> <span class="meta">${s.members.length} member${s.members.length === 1 ? '' : 's'} · editor ${esc(s.console_version)}${s.console_version === versions[0] ? '' : ' (behind)'}</span></summary>
      ${s.console_version === versions[0] ? '' : `<p class="behind">Editor ${esc(s.console_version)}; the newest is ${esc(versions[0])}. Choose it under Editor version and Save.</p>`}
      <p class="meta">${s.origins.map((o) => `<a href="${esc(o)}" target="_blank" rel="noopener">${esc(o.replace(/^https:\/\//, ''))}</a>`).join(' · ')}
        ${s.repo ? ` · <a href="${esc(s.repo)}" target="_blank" rel="noopener">repo</a>` : ''}${
        // Every recorded address in one line, so each piece is a click away.
        urlFields.filter((f) => s.profile?.[f.key]).map((f) => ` · <a href="${esc(s.profile[f.key])}" target="_blank" rel="noopener">${esc(f.label.replace(/ page$/, ''))}</a>`).join('')}</p>
      ${profileFields.length ? `<details class="company">
        <summary>Company details${Object.keys(s.profile ?? {}).length ? '' : ' (none recorded)'}</summary>
        <form class="grid" data-form="profile">
          ${profileFields.map((f) => f.kind === 'lines'
            ? `<div style="grid-column: 1 / -1"><label>${esc(f.label)}</label><textarea name="${esc(f.key)}" rows="3" placeholder="${esc(f.placeholder ?? '')}">${esc(s.profile?.[f.key] ?? '')}</textarea></div>`
            : `<div><label>${esc(f.label)}</label><input name="${esc(f.key)}" ${f.kind === 'url' ? 'type="url" placeholder="https://…"' : `placeholder="${esc(f.placeholder ?? '')}"`} value="${esc(s.profile?.[f.key] ?? '')}" /></div>`).join('')}
          <p class="meta" style="grid-column: 1 / -1">Names, ids and addresses only. Passwords and keys belong in a password manager.</p>
          <div><button type="submit">Save details</button></div>
        </form>
      </details>` : ''}
      <details class="status traffic" data-traffic="${esc(s.slug)}"><summary>Visitors</summary><div class="status-body"><p class="meta">Loading…</p></div></details>
      <form class="grid" data-form="site">
        <div><label>Name (ends each page's title in search results)</label><input name="name" required maxlength="80" value="${esc(s.name)}" /></div>
        <div><label>Repository</label><input name="repo" value="${esc(s.repo ?? '')}" placeholder="https://github.com/owner/repo" /></div>
        <div><label>Editor version</label><select name="consoleVersion">${versions.map((v) => `<option${v === s.console_version ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
        <div style="grid-column: 1 / -1"><label>Site addresses (one per line; sign-in returns to the first unless it came from another)</label>
          <textarea name="origins" rows="3" required>${esc(s.origins.join('\n'))}</textarea></div>
        <div><label>Own photo bucket</label><input name="mediaBucket" value="${esc(s.media_bucket)}" placeholder="blank: the shared one" /></div>
        <div><label>Own photo address</label><input name="mediaBaseUrl" value="${esc(s.media_base_url)}" placeholder="shared" /></div>
        <div style="grid-column: 1 / -1"><label>Notes (operators only; no passwords or keys)</label>
          <textarea name="notes" rows="4" placeholder="Anything Company details has no field for…">${esc(s.notes ?? '')}</textarea></div>
        <div><button type="submit">Save</button></div>
      </form>
      ${s.members.length ? `<ul class="members">
        <li class="member is-head" aria-hidden="true"><span>First name</span><span>Last name</span><span>Username (email)</span><span>Role</span><span></span></li>
        ${s.members.map((m) => `<li class="member">
          ${nameCells(m.name)}
          <span class="m-email">${esc(m.email ?? m.user_id)}</span>
          <select data-role="${esc(m.user_id)}" aria-label="Role for ${esc(m.email ?? m.user_id)}">${['owner', 'editor'].map((r) => `<option value="${r}"${r === m.role ? ' selected' : ''}>${r === 'owner' ? 'Owner' : 'Editor'}</option>`).join('')}</select>
          <button type="button" class="link" data-remove="${esc(m.user_id)}">Remove</button>
        </li>`).join('')}</ul>` : '<p class="empty">No members.</p>'}
      <p class="meta"><button type="button" class="link" data-token="${esc(s.slug)}">Copy an editor token</button>
        for scripts such as a content import: edits only this site, lasts 8 hours. Paste it straight into the command; never into a file.</p>
      <form class="grid" data-form="member">
        <div><label>Add an existing login</label><input name="email" type="email" required placeholder="email" /></div>
        <div><label>Role</label><select name="role"><option value="editor">Editor</option><option value="owner">Owner</option></select></div>
        <div><button type="submit">Add</button></div>
      </form>
    </details></li>`).join('')
  for (const slug of openSites) document.querySelector(`[data-slug="${CSS.escape(slug)}"] details.site-fold`)?.setAttribute('open', '')
  for (const slug of openDetails) document.querySelector(`[data-slug="${CSS.escape(slug)}"] details.company`)?.setAttribute('open', '')
  $('#mu-site').innerHTML = '<option value="">No site yet</option>' + state.sites.map((s) => `<option value="${esc(s.slug)}">${esc(s.name)}</option>`).join('')
  $('#m-ops').innerHTML = state.operators.map((o) => `<li>${esc(o.email ?? o.user_id)}</li>`).join('')
  $('#m-logins').innerHTML = (state.logins.length ? '<li class="member login is-head" aria-hidden="true"><span>First name</span><span>Last name</span><span>Username (email)</span></li>' : '')
    + state.logins.map((l) => `<li class="member login">${nameCells(l.name)}<span class="m-email">${esc(l.email)}</span></li>`).join('')
  show('manage')
  installHint()
  pushStatus().catch(() => {})
  if (!given) manageLoaded = true
  // The kept page draws only what was kept; the log and the hourly check are
  // asked for once the real one loads.
  loadLists(given ? parts : { ...parts, ...fetchChecks() })
  if (!new URLSearchParams(location.search).has('manage')) history.replaceState({}, '', '/?manage')
}

// Two more things the dashboard reads, neither of them from Neon.
const fetchChecks = () => ({ log: api('GET', '/api/manage/logs'), check: api('GET', '/api/manage/usage/check') })

// The lists the dashboard sums up. Each is one part of the page: one failing
// to load (say, a migration not yet run) must not hide the others.
let marks = null // what this operator has read (api/reads.js), or null: not known
let shownAt = null // when what is on the page was read
let failed = {}
let pendingParts = new Set()
const loadedParts = new Set() // drawn at least once, so a refresh keeps the figures up
let loadRound = 0
const PART_NAMES = { reads: 'Read and unread', requests: 'Tickets', monitors: 'Monitors', notices: 'Notifications', log: 'The API log', check: 'The hourly usage check' }
async function loadLists(parts) {
  const round = ++loadRound
  const kept = !parts.log
  failed = {}
  pendingParts = new Set(Object.keys(PART_NAMES))
  if (!kept) shownAt = null
  drawDashboard()
  const take = async (name, draw, onError) => {
    if (!parts[name]) return
    try {
      const value = await parts[name]
      if (round !== loadRound) return
      draw(value)
      loadedParts.add(name)
    } catch (err) {
      if (round !== loadRound) return
      if (!kept) failed[name] = err.message
      onError?.(err)
    }
    // A kept part is only what was true last time: still waiting for the real one.
    if (!kept) pendingParts.delete(name)
    paintRead()
  }
  await Promise.all([
    take('reads', (r) => { marks = Object.fromEntries(Object.entries(r).map(([k, items]) => [k, new Set(items)]))
      // An answer that set out before a mark was saved does not know of it.
      for (const [k, m] of turned) for (const [i, t] of m) if (t.savedAt >= (parts.askedAt ?? 0)) t.read ? marks[k].add(i) : marks[k].delete(i)
    }, () => { if (!kept) marks = null }),
    take('requests', renderRequests, (err) => {
      $('#m-req-count').textContent = ''
      $('#m-requests').innerHTML = `<li class="empty">Tickets could not load: ${esc(err.message)}</li>`
    }),
    take('monitors', renderMonitors, monitorsFailed),
    take('notices', drawNotices, (err) => {
      $('#n-count').textContent = ''
      $('#n-list').innerHTML = `<li class="empty">Notifications could not load: ${esc(err.message)}</li>`
    }),
    take('log', drawLog, (err) => { $('#log-lines').innerHTML = `<li class="empty">${esc(err.message)}</li>` }),
    take('check', (c) => { usageCheck = c }),
  ])
  if (round !== loadRound || kept) return
  shownAt = Date.now()
  drawDashboard()
  if (location.hash === '#notifications' && !noticesAsked) openNotices()
}
// Read again without drawing the site cards, whose forms may be half filled in.
async function refreshLists() {
  await loadLists({ ...fetchManage({ lists: true }), ...fetchChecks() })
}
// Come back to after a while (a phone keeps the installed app where it was
// left): the page would otherwise go on showing how things stood then.
const STALE = 2 * 60_000
const typing = () => Boolean(document.activeElement?.matches('textarea, select, input:not([type=checkbox])'))
function refreshIfStale() {
  if (document.visibilityState !== 'visible' || document.querySelector('[data-view=manage]').hidden) return
  if (!shownAt || Date.now() - shownAt < STALE || typing()) return
  refreshLists().catch((err) => say(err.message, true))
}
document.addEventListener('visibilitychange', refreshIfStale)
window.addEventListener('focus', refreshIfStale)

// ---------------------------------------------------------------- dashboard
let usageCheck = null
let home = null
const current = () => ({ home, notices, tickets, monitors: [...monitorData.values()], log: apiLog, check: usageCheck, marks, me: myEmail ?? sessionEmail })
// A time as short as it can be: the date only when it is not today.
const brief = (t) => (new Date(t).toDateString() === new Date().toDateString() ? clock(t)
  : new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
let attentionItems = []
function drawDashboard() {
  const now = current()
  const un = unread(now)
  const names = Object.fromEntries(Object.entries(failed).map(([k, v]) => [PART_NAMES[k], v]))
  attentionItems = attention({ ...now, failed: names, title: (t) => ticketTitle(t.body) })
  const waiting = pendingParts.size > 0
  const critical = attentionItems.filter((a) => a.level === 'critical').length
  const n = attentionItems.length
  $('#d-head').textContent = n ? `${n} ${n === 1 ? 'thing needs' : 'things need'} attention` : waiting ? 'Checking…' : 'Nothing needs attention'
  $('#d-head').className = critical ? 'is-critical' : n ? 'is-warning' : waiting ? '' : 'is-good'
  $('#d-at').textContent = waiting ? (shownAt ? `As of ${brief(shownAt)}, refreshing…` : 'Refreshing…') : `As of ${clock(shownAt ?? Date.now())}`
  $('#d-list').innerHTML = attentionItems.map((a, i) => `<li class="is-${a.level}">
    <span class="d-icon" aria-hidden="true">${a.level === 'critical' ? '▼' : '!'}</span>
    <div class="d-text"><strong>${a.level === 'critical' ? '<span class="sr">Critical: </span>' : ''}${esc(a.title)}</strong>
      <span class="meta">${esc([a.detail, a.at ? `${a.before ? `${a.before} ` : ''}${brief(a.at)}` : ''].filter(Boolean).join(' · '))}</span></div>
    <span class="d-do">${a.go ? `<button type="button" class="link" data-go="${esc(a.go)}">Open</button>` : ''}${
      a.marks && marks ? `<button type="button" class="link" data-attention="${i}">Mark read</button>` : ''}</span></li>`).join('')

  const mons = now.monitors
  const down = mons.filter(isDown).length
  const watched = mons.filter((m) => m.status !== 'paused').length
  const open = tickets.filter(isOpen)
  const problems = groupLog(apiLog.filter(isProblem)).length
  const wait = (part, tile) => (failed[part] ? { value: '—', note: 'could not load', level: 'warning' } : pendingParts.has(part) && !loadedParts.has(part) ? { value: '…', note: 'checking' } : tile)
  const tiles = [
    { name: 'Home network', go: 'notifications', ...wait('notices', home
      ? { value: home.down ? 'Down' : 'Up', note: `last heard ${brief(home.lastHeard)}`, level: home.down ? 'critical' : 'good' }
      : { value: '—', note: 'no heartbeat yet' }) },
    { name: 'Monitors', go: 'monitors', ...wait('monitors', mons.length
      ? { value: down ? `${down} down` : 'All up', note: `${mons.filter((m) => m.status === 'up').length} of ${watched} up`, level: down ? 'critical' : 'good' }
      : { value: '—', note: 'none connected' }) },
    { name: 'Open tickets', go: 'tickets', ...wait('requests', { value: String(open.length), note: `${open.filter((t) => t.status === 'new').length} new, ${un.ticket.length} unread` }) },
    { name: 'Unread notifications', go: 'notifications', ...wait('notices', { value: marks ? String(un.notice.length) : '—', note: `${notices.length} kept` }) },
    { name: 'Unread API problems', go: 'api-log', ...wait('log', { value: marks ? String(un.log.length) : '—', note: `${problems} in 24 hours`, level: un.log.length ? 'warning' : marks ? 'good' : undefined }) },
    { name: 'Usage & cost', go: 'usage', ...wait('check', usageCheck
      ? { value: usageCheck.breaches.length ? 'Over' : 'OK', note: `${usageCheck.problems.length ? 'incomplete check' : 'checked'} ${brief(usageCheck.at)}`,
        // Hourly: one much older than that has stopped running.
        level: usageCheck.breaches.length || usageCheck.problems.length || Date.now() - usageCheck.at > 3 * 3_600_000 ? 'warning' : 'good' }
      : { value: '—', note: 'no hourly check yet' }) },
  ]
  const word = { good: '✓', warning: '!', critical: '▼' }
  $('#d-tiles').innerHTML = tiles.map((t) => `<button type="button" class="tile${t.level ? ` is-${t.level}` : ''}" data-go="${t.go}">
    <span class="tile-name">${esc(t.name)}</span><strong>${t.level ? `<span class="tile-mark" aria-hidden="true">${word[t.level]}</span>` : ''}${esc(t.value)}</strong><span class="meta">${esc(t.note)}</span></button>`).join('')
}
// Opens the part of the page a tile or an attention line is about.
function go(to) {
  if (to.startsWith('ticket-')) return openTicket(to)
  const el = document.getElementById(to)
  if (el.matches('details')) el.open = true
  el.scrollIntoView({ block: 'start' })
}
$('#dash').addEventListener('click', (e) => {
  const to = e.target.closest('[data-go]')?.dataset.go
  if (to) return go(to)
  const i = e.target.closest('[data-attention]')?.dataset.attention
  if (i != null) { const { kind, items } = attentionItems[i].marks; setRead(kind, items, true, { refresh: true }) }
})
$('#d-refresh').addEventListener('click', () => refreshLists().catch((err) => say(err.message, true)))

// ---------------------------------------------------------------- read and unread
// Every row that can be read carries data-kind and data-key. Its dot is a
// button that turns it over; the bar above each list acts on the rows ticked,
// or on every unread one in view when none is.
const picked = { notice: new Set(), ticket: new Set(), log: new Set(), monitor: new Set() }
const dot = '<button type="button" class="dot-btn" data-turn></button>'
const pick = (label) => `<label class="pick"><input type="checkbox" data-pick aria-label="Select ${esc(label)}" /></label>`
// The keys the list of a kind is showing under its chosen tab, older ones included.
function inView(kind) {
  const me = myEmail ?? sessionEmail
  if (kind === 'notice') return noticesInView().map((n) => n.id)
  if (kind === 'ticket') return tickets.filter((t) => TICKET_VIEWS[ticketView](t, me)).map((t) => ticketKey(t, me))
  if (kind === 'monitor') return [...monitorData.values()].flatMap((m) => outages(m).map((e) => eventKey(m, e)))
  return groupLog(apiLog.filter(isProblem)).filter((g) => g.key).map((g) => g.key)
}
// Brings every dot, badge and bar up to date in place, so nothing half typed
// or just being opened is drawn again.
function paintRead() {
  const me = myEmail ?? sessionEmail
  const un = unread(current())
  const sets = Object.fromEntries(Object.entries(un).map(([k, keys]) => [k, new Set(keys)]))
  for (const row of document.querySelectorAll('[data-key]')) {
    const { kind, key } = row.dataset
    const isUnread = sets[kind].has(key)
    row.classList.toggle('is-unread', isUnread)
    const b = row.querySelector('[data-turn]')
    b.hidden = !marks
    b.title = isUnread ? 'Mark read' : 'Mark unread'
    b.setAttribute('aria-label', isUnread ? 'Unread. Mark read' : 'Read. Mark unread')
    const box = row.querySelector('[data-pick]')
    if (box) { box.checked = picked[kind].has(key); box.closest('.pick').hidden = !marks }
  }
  const badge = (el, n) => { el.hidden = !n; el.textContent = n; el.setAttribute('aria-label', `${n} unread`) }
  for (const el of document.querySelectorAll('[data-badge]')) badge(el, un[el.dataset.badge].length)
  for (const el of document.querySelectorAll('[data-badge-tickets]')) badge(el, tickets.filter((t) => TICKET_VIEWS[el.dataset.badgeTickets](t, me) && sets.ticket.has(ticketKey(t, me))).length)
  for (const el of document.querySelectorAll('[data-badge-notices]')) badge(el, notices.filter((n) => (el.dataset.badgeNotices === 'all' || n.kind === el.dataset.badgeNotices) && sets.notice.has(n.id)).length)
  for (const el of document.querySelectorAll('[data-badge-monitor]')) {
    const m = monitorData.get(el.dataset.badgeMonitor)
    badge(el, m ? outages(m).filter((e) => sets.monitor.has(eventKey(m, e))).length : 0)
  }
  for (const bar of document.querySelectorAll('[data-bar]')) {
    const kind = bar.dataset.bar
    const keys = inView(kind)
    const sel = keys.filter((k) => picked[kind].has(k))
    const left = keys.filter((k) => sets[kind].has(k)).length
    bar.hidden = !marks || !keys.length
    const all = bar.querySelector('[data-pick-all]')
    if (all) { all.checked = sel.length > 0 && sel.length === keys.length; all.indeterminate = sel.length > 0 && sel.length < keys.length }
    const read = bar.querySelector('[data-mark=read]')
    read.textContent = sel.length ? `Mark ${sel.length} read` : left ? `Mark ${left > 1 ? 'all ' : ''}${left} read` : 'All read'
    read.disabled = !sel.length && !left
    const un1 = bar.querySelector('[data-mark=unread]')
    if (un1) { un1.hidden = !sel.length; un1.textContent = `Mark ${sel.length} unread` }
  }
  drawDashboard()
}
// Shown at once and then saved; put back if saving fails. A ticket carries the
// notifications that announced it along with it.
// refresh: read everything again once saved, as after a press of Mark read.
const turned = new Map(['notice', 'ticket', 'log', 'monitor'].map((k) => [k, new Map()])) // item -> { read, savedAt }
let saving = Promise.resolve() // one save at a time, so the last press wins
let refreshTimer = null
async function setRead(kind, keys, read, { refresh = false } = {}) {
  if (!marks || !keys.length) return
  // A log row stands for every line that says the same.
  if (kind === 'log') {
    const lines = new Map(groupLog(apiLog).map((g) => [g.key, g.ids]))
    keys = [...new Set(keys.flatMap((k) => lines.get(k) ?? [k]))]
  }
  const jobs = [[kind, keys]]
  if (kind === 'ticket') {
    const ids = new Set(keys.map((k) => `#ticket-${k.split('/')[0]}`))
    const told = notices.filter((n) => ids.has(/#ticket-[\w-]+$/.exec(n.url ?? '')?.[0])).map((n) => n.id)
    if (read && told.length) jobs.push(['notice', told])
  }
  for (const [k, items] of jobs) {
    const changed = items.filter((i) => marks[k].has(i) !== read)
    if (!changed.length) continue
    const mine = { read, savedAt: Infinity }
    const turn = (on) => { for (const i of changed) on ? marks[k].add(i) : marks[k].delete(i) }
    for (const i of changed) turned.get(k).set(i, mine)
    turn(read)
    paintRead()
    try {
      const save = saving.then(() => api('PUT', '/api/manage/read', { kind: k, items: changed, read }))
      saving = save.catch(() => {})
      await save
      mine.savedAt = Date.now()
      keepManage('reads', Object.fromEntries(Object.entries(marks).map(([name, set]) => [name, [...set]])))
    } catch (err) {
      for (const i of changed) if (turned.get(k).get(i) === mine) turned.get(k).delete(i)
      turn(!read)
      paintRead()
      say(`Not saved as ${read ? 'read' : 'unread'}: ${err.message}`, true)
      return
    }
  }
  if (!refresh) return
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => { if (!typing()) refreshLists().catch((err) => say(err.message, true)) }, 800)
}
$('[data-view=manage]').addEventListener('click', (e) => {
  if (e.target.closest('[data-turn]')) {
    const row = e.target.closest('[data-key]')
    return setRead(row.dataset.kind, [row.dataset.key], row.classList.contains('is-unread'), { refresh: true })
  }
  const act = e.target.closest('[data-mark]')
  if (act) {
    const kind = act.closest('[data-bar]').dataset.bar
    const sel = inView(kind).filter((k) => picked[kind].has(k))
    setRead(kind, sel.length ? sel : inView(kind), act.dataset.mark === 'read', { refresh: true })
    picked[kind].clear()
    return paintRead()
  }
  // Opening a ticket reads it. The click comes before the fold opens.
  const summary = e.target.closest('details.ticket-fold > summary')
  if (summary && !summary.parentElement.open) setRead('ticket', [summary.closest('[data-key]').dataset.key], true)
})
$('[data-view=manage]').addEventListener('change', (e) => {
  if (e.target.matches('[data-pick]')) {
    const { kind, key } = e.target.closest('[data-key]').dataset
    e.target.checked ? picked[kind].add(key) : picked[kind].delete(key)
    paintRead()
  } else if (e.target.matches('[data-pick-all]')) {
    const kind = e.target.closest('[data-bar]').dataset.bar
    picked[kind] = new Set(e.target.checked ? inView(kind) : [])
    paintRead()
  }
})

// Everything this login was told by push or email (api/requests.js), and
// whether the home network is answering now (api/heartbeat.js).
const NOTICES_SHOWN = 10
let notices = []
let noticeView = 'all'
let noticesAll = false
function drawNotices(r) {
  notices = r.notifications
  home = r.home
  const state = home && (home.down
    ? `<span class="is-down">home network silent since ${esc(when(home.lastHeard))}</span>`
    : `home network answering, last heard ${esc(when(home.lastHeard))}`)
  $('#n-count').innerHTML = [notices.length ? `${notices.length} kept` : 'none yet', state].filter(Boolean).join(' · ')
  renderNotices()
}
// A home network notification opens /?manage#notifications: once per tap, so a
// later save, which draws the page again, does not scroll back here.
let noticesAsked = false
function openNotices() {
  noticesAsked = true
  $('#notifications').open = true
  $('#notifications').scrollIntoView({ block: 'start' })
}
// Tapped while this page was already open: only the hash changes.
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#ticket-')) { ticketAsked = null; return refreshLists().catch((err) => say(err.message, true)) }
  if (location.hash !== '#notifications') return
  openNotices()
  refreshLists().catch((err) => say(err.message, true))
})
const noticesInView = () => notices.filter((n) => noticeView === 'all' || n.kind === noticeView)
function renderNotices() {
  const list = noticesInView()
  const shown = noticesAll ? list : list.slice(0, NOTICES_SHOWN)
  $('#n-list').innerHTML = shown.map((n) => {
    const ticket = /#(ticket-[\w-]+)$/.exec(n.url ?? '')?.[1]
    return `<li class="readable" data-kind="notice" data-key="${esc(n.id)}">${pick(n.title)}<div><strong>${esc(n.title)}</strong> <span class="meta">${esc(when(n.created_at))}</span><p>${esc(n.body)}</p>${
      ticket ? `<button type="button" class="link" data-open-ticket="${esc(ticket)}">Open the ticket</button>` : ''}</div>${dot}</li>`
  }).join('') || '<li class="empty">Nothing here yet. Notifications are kept for 180 days from when they are sent.</li>'
  $('#n-more').hidden = shown.length === list.length
  $('#n-more').textContent = `Show ${list.length - shown.length} older`
  paintRead()
}
for (const b of document.querySelectorAll('[data-notices]')) {
  b.addEventListener('click', () => {
    noticeView = b.dataset.notices
    noticesAll = false
    picked.notice.clear()
    for (const o of document.querySelectorAll('[data-notices]')) o.setAttribute('aria-pressed', String(o === b))
    renderNotices()
  })
}
$('#n-more').addEventListener('click', () => { noticesAll = true; renderNotices() })
$('#n-list').addEventListener('click', (e) => {
  const id = e.target.dataset?.openTicket
  if (!id) return
  openTicket(id)
})
// Shows the tab that holds a ticket ("ticket-<id>"), opens it there and reads it.
function openTicket(id) {
  const ticket = tickets.find((t) => `ticket-${t.id}` === id)
  if (!ticket) return say('That ticket is no longer listed.')
  if (!TICKET_VIEWS[ticketView](ticket, myEmail ?? sessionEmail)) showTickets(viewOf(ticket))
  const card = document.getElementById(id)
  card.querySelector('details.ticket-fold').open = true
  card.scrollIntoView({ block: 'center' })
  setRead('ticket', [card.dataset.key], true)
}

// Tickets (api/requests.js), worked like Azure DevOps items: a state, an
// operator assigned, and a thread whose comments can tell the requester.
const STATES = [['new', 'New'], ['active', 'Active'], ['resolved', 'Resolved'], ['closed', 'Closed']]
const stateLabel = (s) => (STATES.find(([v]) => v === s) ?? [s, s])[1]
const when = (t) => new Date(t).toLocaleString()
const thread = (comments, withNotified) => comments?.length
  ? `<ul class="thread">${comments.map((c) => `<li><span class="meta">${esc(c.email ?? 'Edge of the Map')} · ${esc(when(c.created_at))}${withNotified && c.notified ? ' · requester told' : ''}</span><p>${esc(c.body)}</p></li>`).join('')}</ul>`
  : ''
let tickets = []
let ticketView = 'open'
// A re-render keeps any unsent comment.
function renderRequests(list = tickets) {
  tickets = list
  const drafts = [...document.querySelectorAll('#m-requests textarea[name=body]')].map((t) => [t.closest('[data-ticket]').dataset.ticket, t.value])
  const me = myEmail ?? sessionEmail
  const open = list.filter(isOpen)
  $('#m-req-count').textContent = open.length ? `${open.filter((r) => r.status === 'new').length} new · ${open.length} open` : 'none open'
  const shown = list.filter((r) => TICKET_VIEWS[ticketView](r, me))
  const ops = state?.operators ?? []
  // Each ticket folds to its title (the request's first line), so the page
  // opens on a list to scan. A re-render keeps open whichever were open.
  const openTickets = new Set([...document.querySelectorAll('#m-requests details.ticket-fold[open]')].map((d) => d.closest('[data-ticket]').dataset.ticket))
  $('#m-requests').innerHTML = shown.map((r) => `
    <li class="card readable${r.status === 'closed' ? ' is-done' : ''}" data-ticket="${esc(r.id)}" id="ticket-${esc(r.id)}" data-kind="ticket" data-key="${esc(ticketKey(r, me))}">${pick(ticketTitle(r.body))}<details class="fold ticket-fold"${openTickets.has(String(r.id)) ? ' open' : ''}>
      <summary><span class="state is-${esc(r.status)}">${esc(stateLabel(r.status))}</span>
        <span class="ticket-title">${esc(ticketTitle(r.body))}</span>
        <span class="meta">${esc(r.site_name)} · ${esc(new Date(r.created_at).toLocaleDateString())}</span></summary>
      <p class="meta">${esc(r.email ?? 'unknown')}${r.page ? ` · ${esc(r.page)}` : ''} · ${esc(when(r.created_at))}</p>
      <p class="request">${esc(r.body)}</p>
      <div class="ticket-controls">
        <div><label for="st-${esc(r.id)}">State</label><select id="st-${esc(r.id)}" data-field="status">${
          STATES.map(([v, l]) => `<option value="${v}"${v === r.status ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <div><label for="as-${esc(r.id)}">Assigned to</label><select id="as-${esc(r.id)}" data-field="assignedTo"><option value="">Unassigned</option>${
          ops.map((o) => `<option value="${esc(o.user_id)}"${o.user_id === r.assigned_to ? ' selected' : ''}>${esc(o.email ?? o.user_id)}</option>`).join('')}</select></div>
      </div>
      ${thread(r.comments, true)}
      <form class="comment-form" data-form="comment">
        <label for="cm-${esc(r.id)}">Comment</label>
        <textarea id="cm-${esc(r.id)}" name="body" rows="2" maxlength="4000" required></textarea>
        <div class="row"><label class="check"><input type="checkbox" name="notify" ${r.email ? 'checked' : 'disabled'} /> Tell ${esc(r.email ?? 'the requester')}</label>
          <button type="submit">Comment</button></div>
      </form>
    </details>${dot}</li>`).join('') || `<li class="empty">${{ closed: 'No closed tickets.', resolved: 'No resolved tickets waiting to be closed.', mine: 'Nothing assigned to you.' }[ticketView] ?? 'No open tickets.'}</li>`
  for (const [id, text] of drafts) {
    const t = document.querySelector(`[data-ticket="${CSS.escape(id)}"] textarea[name=body]`)
    if (t) t.value = text
  }
  paintRead()
  // A notification opens /?manage#ticket-<id>: bring that one into view, once.
  const asked = location.hash.startsWith('#ticket-') ? location.hash.slice(1) : null
  if (asked && asked !== ticketAsked && list.some((t) => `ticket-${t.id}` === asked)) {
    ticketAsked = asked
    openTicket(asked)
  }
}
let ticketAsked = null
function showTickets(view) {
  ticketView = view
  picked.ticket.clear()
  for (const o of document.querySelectorAll('[data-tickets]')) o.setAttribute('aria-pressed', String(o.dataset.tickets === view))
  renderRequests()
}
// A ticket has no title field: its title is the request's first line, cut short.
function ticketTitle(body) {
  const line = String(body ?? '').trim().split('\n')[0].trim()
  return line.length > 90 ? `${line.slice(0, 89)}…` : line || '(no text)'
}

// Uptime monitors (api/monitors.js): what UptimeRobot watches, down ones first.
async function loadMonitors() {
  try {
    renderMonitors(await api('GET', '/api/manage/monitors'))
  } catch (err) {
    monitorsFailed(err)
  }
}
function monitorsFailed(err) {
  $('#m-mon-count').textContent = ''
  $('#m-monitors').innerHTML = `<li class="empty">Monitors could not load: ${esc(err.message)}</li>`
}
function renderMonitors(r) {
  if (!r.configured) {
    monitorData = new Map()
    $('#m-mon-count').textContent = ''
    $('#m-monitors').innerHTML = `<li><form id="mon-connect" class="card">
      <label for="mon-key">UptimeRobot Read-Only API Key</label>
      <input id="mon-key" type="password" autocomplete="off" required placeholder="ur…" />
      <p class="meta">UptimeRobot → Integrations &amp; API → Main API keys → Read-Only API Key. It is checked, kept by the console API, and never shown again.</p>
      <div><button type="submit">Connect UptimeRobot</button></div></form></li>`
    $('#monitors').open = true
    return paintRead()
  }
  const rank = { down: 0, 'seems down': 1, 'not checked yet': 2, up: 3, paused: 4 }
  const list = [...r.monitors].sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2) || a.name.localeCompare(b.name))
  const down = list.filter((m) => m.status === 'down' || m.status === 'seems down').length
  $('#m-mon-count').textContent = `${down ? `${down} down · ` : ''}${list.filter((m) => m.status === 'up').length} of ${list.length} up` +
    (r.stale ? ` · as of ${new Date(r.checkedAt).toLocaleTimeString()}, UptimeRobot not answering` : '')
  // Folded, always: the count beside the heading says how many are down, and
  // opening it is the operator's choice (asked 2026-10-03; a long-standing
  // down monitor kept it open on every visit).
  const openEvents = [...document.querySelectorAll('#m-monitors details.mon-events[open]')].map((d) => d.dataset.events)
  monitorData = new Map(list.map((m) => [String(m.id), m]))
  $('#m-monitors').innerHTML = list.map(monitorRow).join('') +
    `<li class="meta"><a href="${esc(r.dashboard)}" target="_blank" rel="noopener">Open UptimeRobot</a> · <button type="button" id="mon-disconnect" class="link">Disconnect</button></li>`
  for (const id of openEvents) $(`#m-monitors [data-events="${CSS.escape(id)}"]`)?.setAttribute('open', '')
  paintRead()
}

// One monitor: state as icon and word (never colour alone), a strip of the
// last 30 days' uptime, a line of the last 24 hours' response times, and its
// events. Status colours are the reserved good / warning / critical steps.
const STATE_ICON = { up: '✓', down: '▼', 'seems down': '▼', paused: '❚❚', 'not checked yet': '…' }
const EVENT_ICON = { down: '▼', up: '✓', paused: '❚❚', started: '▶' }
let monitorData = new Map()
const dayClass = (u) => (u == null ? 'none' : u >= 100 ? 'good' : u >= 99 ? 'warning' : 'critical')
const pct = (u) => (u == null ? 'no data' : `${u >= 99.995 ? '100' : u.toFixed(2)}%`)
const since = (s) => (s == null ? '' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86400 ? `${(s / 3600).toFixed(1)} h` : `${(s / 86400).toFixed(1)} days`)
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function sparkline(m) {
  const pts = m.responses ?? []
  if (pts.length < 2) return '<span class="meta">no response times</span>'
  const W = 160; const H = 36; const pad = 3
  const t0 = pts[0].at; const t1 = pts[pts.length - 1].at
  const max = Math.max(...pts.map((p) => p.ms)) * 1.1
  const xy = pts.map((p) => [pad + ((p.at - t0) / (t1 - t0 || 1)) * (W - pad * 2), H - pad - (p.ms / max) * (H - pad * 2)])
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" data-mon="${esc(m.id)}" role="img" aria-label="Response time, last 24 hours, average ${esc(m.responseAvg ?? '?')} ms">
    <line class="base" x1="${pad}" x2="${W - pad}" y1="${H - pad}" y2="${H - pad}" />
    <polyline points="${xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" />
    <line class="cross" x1="0" x2="0" y1="0" y2="${H}" style="display:none" /><circle class="hit" r="4" style="display:none" /></svg>`
}

function monitorRow(m) {
  const state = m.status.replace(/ /g, '-')
  const paused = m.status === 'paused'
  const news = new Set(outages(m)) // the events that can be unread
  return `<li class="monitor is-${esc(state)}">
    <div class="mon-name"><span class="mon-state" aria-hidden="true">${STATE_ICON[m.status] ?? '?'}</span>
      <span><strong>${esc(m.name)}</strong><br><span class="meta">${esc(m.status)}${paused ? '' : ` · ${esc(pct(m.uptimeMonth))} over 30 days`}</span></span></div>
    <div class="mon-days" data-mon="${esc(m.id)}" role="list" aria-label="Uptime per day, last 30 days">${(m.days ?? []).map((d, i) =>
      `<i role="listitem" class="is-${paused ? 'none' : dayClass(d.uptime)}" data-day="${i}" aria-label="${esc(d.date)}: ${esc(pct(d.uptime))}"></i>`).join('')}</div>
    <div class="mon-rt">${sparkline(m)}<span class="meta">${m.responseAvg != null ? `avg ${esc(Math.round(m.responseAvg))} ms` : ''}</span></div>
    ${m.events?.length ? `<details class="mon-events" data-events="${esc(m.id)}"><summary>Events (${m.events.length}) <span class="badge" data-badge-monitor="${esc(m.id)}" hidden></span></summary><ul>${m.events.map((e) =>
      `<li class="ev is-${esc(e.type)}"${news.has(e) ? ` data-kind="monitor" data-key="${esc(eventKey(m, e))}"` : ''}><span aria-hidden="true">${EVENT_ICON[e.type] ?? '•'}</span> <strong>${esc(e.type[0].toUpperCase() + e.type.slice(1))}</strong>
        <span class="meta">${esc(when(e.at))}${e.seconds ? ` · lasted ${esc(since(e.seconds))}` : ''}${e.reason ? ` · ${esc(e.reason)}` : ''}</span>${news.has(e) ? dot : ''}</li>`).join('')}</ul></details>` : ''}
  </li>`
}

// One tooltip for the strips and lines, placed by the pointer.
const tip = Object.assign(document.createElement('div'), { className: 'viz-tip', hidden: true })
tip.setAttribute('role', 'tooltip')
document.body.append(tip)
function showTip(e, html) {
  tip.innerHTML = html
  tip.hidden = false
  const r = tip.getBoundingClientRect()
  tip.style.left = `${Math.min(innerWidth - r.width - 8, Math.max(8, e.clientX - r.width / 2))}px`
  tip.style.top = `${Math.max(8, e.clientY - r.height - 14)}px`
}
$('#m-monitors').addEventListener('pointermove', (e) => {
  const cell = e.target.closest('.mon-days i')
  if (cell) {
    const m = monitorData.get(cell.parentElement.dataset.mon)
    const d = m?.days?.[Number(cell.dataset.day)]
    if (d) return showTip(e, `<strong>${esc(new Date(`${d.date}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric' }))}</strong><br>${esc(pct(d.uptime))} up`)
  }
  const svg = e.target.closest('svg.spark')
  if (svg) {
    const m = monitorData.get(svg.dataset.mon)
    const pts = m?.responses ?? []
    const box = svg.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * 160
    const t0 = pts[0].at; const t1 = pts[pts.length - 1].at
    const at = t0 + ((x - 3) / 154) * (t1 - t0)
    const p = pts.reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a))
    const max = Math.max(...pts.map((q) => q.ms)) * 1.1
    const px = 3 + ((p.at - t0) / (t1 - t0 || 1)) * 154
    const py = 33 - (p.ms / max) * 30
    const cross = svg.querySelector('.cross'); const hit = svg.querySelector('.hit')
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.style.display = ''
    hit.setAttribute('cx', px); hit.setAttribute('cy', py); hit.style.display = ''
    return showTip(e, `<strong>${esc(p.ms)} ms</strong><br>${esc(clock(p.at))}`)
  }
  tip.hidden = true
})
$('#m-monitors').addEventListener('pointerleave', () => {
  tip.hidden = true
  for (const el of document.querySelectorAll('svg.spark .cross, svg.spark .hit')) el.style.display = 'none'
})

// Usage & cost (api/usage.js), read when opened: it asks CloudWatch, Amplify
// and Neon's API, which is too slow to hold up the rest of the Manage page.
const money = (n) => (n == null ? '—' : `$${n.toFixed(2)}`)
const count = (n) => Math.round(n).toLocaleString()
function usageBars(hours, limit) {
  if (!hours.length) return ''
  const W = 480; const H = 90; const gap = 2
  const max = Math.max(limit ?? 0, ...hours.map((h) => h.value), 1) * 1.1
  const w = (W - gap * (hours.length - 1)) / hours.length
  const y = (v) => H - (v / max) * H
  return `<svg class="usage-bars" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="API requests per hour, last 24 hours">
    ${hours.map((h, i) => `<rect x="${(i * (w + gap)).toFixed(1)}" y="${y(h.value).toFixed(1)}" width="${w.toFixed(1)}" height="${(H - y(h.value)).toFixed(1)}"
      class="${limit && h.value > limit ? 'is-over' : ''}"><title>${esc(clock(h.at))}: ${esc(count(h.value))} requests</title></rect>`).join('')}
    ${limit ? `<line class="limit" x1="0" x2="${W}" y1="${y(limit).toFixed(1)}" y2="${y(limit).toFixed(1)}" />` : ''}</svg>`
}
function renderUsage(r) {
  const s = r.settings
  const t = r.traffic.value; const n = r.neon.value; const a = r.aws.value; const f = r.storage?.value
  const gb = (x) => (x >= 1 ? `${x.toFixed(2)} GB` : `${Math.round(x * 1024)} MB`)
  const s3 = a?.byService.find((x) => /simple storage|\bs3\b/i.test(x.service))
  const gap = (part) => `<p class="meta">Could not read: ${esc(part.error)}</p>`
  const over = { requests: t && t.api.lastHour > s.requestsPerHour, neon: n && s.neonMonthly && n.projected > s.neonMonthly, aws: a && s.awsMonthly && a.projected > s.awsMonthly }
  $('#u-sum').textContent = [t && `${count(t.api.lastHour)} API req last hour`, n && `Neon ${money(n.cost)}`, a && `AWS ${money(a.total)}`, f && `files ${gb(f.gb)}, about ${money(f.monthly)}/mo`].filter(Boolean).join(' · ') +
    (Object.values(over).some(Boolean) ? ' · over a threshold' : '')
  const alerts = Object.entries(r.alerts ?? {})
  $('#u-body').innerHTML = `
    <div class="figures">
      <div class="${over.requests ? 'is-over' : ''}"><span class="meta">API requests, last hour</span><strong>${t ? esc(count(t.api.lastHour)) : '—'}</strong><span class="meta">alert above ${esc(count(s.requestsPerHour))}</span></div>
      <div><span class="meta">API requests, 24 hours</span><strong>${t ? esc(count(t.api.total)) : '—'}</strong><span class="meta">this Lambda's invocations</span></div>
      <div class="${over.neon ? 'is-over' : ''}"><span class="meta">Neon this period</span><strong>${n ? esc(money(n.cost)) : '—'}</strong><span class="meta">${n ? `projected ${esc(money(n.projected))}` : ''}${s.neonMonthly ? ` · alert above ${esc(money(s.neonMonthly))}` : ''}</span></div>
      <div class="${over.aws ? 'is-over' : ''}"><span class="meta">AWS this month</span><strong>${a ? esc(money(a.total)) : '—'}</strong><span class="meta">${a ? `projected ${esc(money(a.projected))}` : ''}${s.awsMonthly ? ` · alert above ${esc(money(s.awsMonthly))}` : ''}</span></div>
      <div><span class="meta">File storage, per month</span><strong>${f ? esc(money(f.monthly)) : '—'}</strong><span class="meta">${f ? `${esc(gb(f.gb))} stored, estimated` : ''}${s3 ? ` · S3 billed ${esc(money(s3.amount))} this month` : ''}</span></div>
    </div>
    <div><h3>API requests per hour, last 24 hours</h3>${t ? usageBars(t.api.hours, s.requestsPerHour) : gap(r.traffic)}</div>
    <div><h3>Site requests, 24 hours <span class="meta">(every file Amplify served: a page view is several)</span></h3>
      ${t ? `<ul>${t.sites.map((x) => `<li><span>${esc(x.name)} <span class="meta">${esc(x.appId)}</span></span><span>${esc(count(x.total))}</span></li>`).join('')}</ul>` : gap(r.traffic)}</div>
    <div><h3>Neon by project <span class="meta">(estimated at $${esc(r.rates.cuHour)}/CU-hour, $${esc(r.rates.gbMonth)}/GB-month${n ? `; period ends ${esc(new Date(n.end).toLocaleDateString())}` : ''})</span></h3>
      ${n ? `<ul>${n.projects.map((p) => `<li><span>${esc(p.name)}</span><span>${esc(p.cuHours)} CU-h · ${esc(p.storageGb)} GB · ${esc(money(p.cost))}</span></li>`).join('')}</ul>` : gap(r.neon)}</div>
    <div><h3>AWS by service, month to date <span class="meta">${a ? `(Cost Explorer, as of ${esc(when(a.at))})` : ''}</span></h3>
      ${a ? `<ul>${a.byService.map((x) => `<li><span>${esc(x.service)}</span><span>${esc(money(x.amount))}</span></li>`).join('') || '<li class="empty">Nothing billed yet.</li>'}</ul>` : gap(r.aws)}
      <div class="row"><button type="button" id="u-cost-refresh" class="link">Refresh AWS cost ($0.01)</button></div></div>
    <div><h3>File storage by bucket <span class="meta">(S3 Standard at $${esc(r.rates.s3GbMonth ?? '')}/GB-month: an estimate of holding the files; CloudWatch measures each bucket once a day${s3 ? `. Billed for S3 this month, requests included: ${esc(money(s3.amount))}` : ''})</span></h3>
      ${f ? `<ul>${f.buckets.map((b) => `<li><span>${esc(b.use)} <span class="meta">${esc(b.bucket)}${b.objects != null ? ` · ${esc(count(b.objects))} files` : ''}${b.at ? ` · measured ${esc(new Date(b.at).toLocaleDateString())}` : ' · not measured yet'}</span></span><span>${esc(gb(b.gb))} · ${esc(money(b.monthly))}/mo</span></li>`).join('') || '<li class="empty">No buckets.</li>'}</ul>` : gap(r.storage ?? { error: 'not reported by this API version' })}</div>
    <div id="u-orphans"><h3>Files left in storage</h3><p class="meta">Loading…</p></div>
    <form id="u-form" class="usage-form card">
      <h3 class="wide">Alert thresholds <span class="meta">(checked hourly; one email per breach every six hours)</span></h3>
      <div><label for="u-req">API requests per hour</label><input id="u-req" type="number" min="10" step="1" required value="${esc(s.requestsPerHour)}" /></div>
      <div><label for="u-neon">Neon projected $/month</label><input id="u-neon" type="number" min="0" step="0.01" placeholder="no alert" value="${esc(s.neonMonthly ?? '')}" /></div>
      <div><label for="u-aws">AWS projected $/month</label><input id="u-aws" type="number" min="0" step="0.01" placeholder="no alert" value="${esc(s.awsMonthly ?? '')}" /></div>
      <div class="wide"><label for="u-to">Email alerts to</label><input id="u-to" type="text" required value="${esc(s.recipients.join(', '))}" /></div>
      <div class="wide"><button type="submit">Save thresholds</button>
        <span class="meta">${r.lastCheck ? `Last hourly check ${esc(when(r.lastCheck))}` : 'No hourly check has run yet'}${alerts.length ? ` · alerted: ${esc(alerts.map(([k, at]) => `${k} ${when(at)}`).join(', '))}` : ''}</span></div>
    </form>`
}
// Files a site deleted from its library that are still in a bucket, because
// deleting the object failed (api/manage.js, /orphans). Each is cost until removed.
async function loadOrphans() {
  const box = $('#u-orphans')
  if (!box) return
  try {
    const rows = await api('GET', '/api/manage/orphans')
    box.innerHTML = `<h3>Files left in storage <span class="meta">(deleted from a site's library, still in its bucket: removing needs s3:DeleteObject on the API role)</span></h3>
      ${rows.length ? `<ul>${rows.map((o) => `<li><span>${esc(o.site ?? 'No site')} <span class="meta">${esc(o.bucket)}/${esc(o.key)} · ${esc(when(o.failed_at))}${o.error ? ` · ${esc(o.error)}` : ''}</span></span>
        <span class="row"><button type="button" class="link" data-orphan="remove" data-bucket="${esc(o.bucket)}" data-key="${esc(o.key)}">Remove</button>
        <button type="button" class="link" data-orphan="dismiss" data-bucket="${esc(o.bucket)}" data-key="${esc(o.key)}">Dismiss</button></span></li>`).join('')}</ul>`
        : '<p class="empty">None. Every file a site deleted left its bucket too.</p>'}`
    const sum = $('#u-sum')
    if (rows.length && sum && !sum.textContent.includes('left in storage')) sum.textContent += ` · ${rows.length} file${rows.length === 1 ? '' : 's'} left in storage`
  } catch (err) {
    box.innerHTML = `<h3>Files left in storage</h3><p class="meta">Could not read: ${esc(err.message)}</p>`
  }
}
async function loadUsage({ refreshCost = false } = {}) {
  if (!$('#u-body').innerHTML) $('#u-body').innerHTML = '<p class="empty">Loading…</p>'
  try {
    renderUsage(await api(refreshCost ? 'POST' : 'GET', '/api/manage/usage'))
    loadOrphans()
  } catch (err) {
    $('#u-body').innerHTML = `<p class="empty">Usage could not load: ${esc(err.message)}</p>`
  }
}
$('#usage').addEventListener('toggle', () => { if ($('#usage').open) loadUsage() })
$('#u-body').addEventListener('click', (e) => {
  if (e.target.id === 'u-cost-refresh') return run(() => loadUsage({ refreshCost: true }))(e)
  const b = e.target.closest('button[data-orphan]')
  if (b) run(async () => {
    await api('POST', `/api/manage/orphans/${b.dataset.orphan}`, { bucket: b.dataset.bucket, key: b.dataset.key })
    say(b.dataset.orphan === 'remove' ? 'Removed from storage.' : 'Dismissed; the file stays in its bucket.')
    await loadOrphans()
  })(e)
})
$('#u-body').addEventListener('submit', (e) => {
  if (e.target.id !== 'u-form') return
  e.preventDefault()
  run(async () => {
    await api('PUT', '/api/manage/usage/settings', {
      requestsPerHour: Number($('#u-req').value), neonMonthly: $('#u-neon').value, awsMonthly: $('#u-aws').value, recipients: $('#u-to').value,
    })
    say('Thresholds saved.')
    await loadUsage()
  })(e)
})

// Media: the operator's home media server, read straight from its own read-only
// endpoint (GET /api/media/storage), which only answers this origin and is
// reachable only from devices on the operator's tailnet. Its address is kept in
// this browser, not in the repo. Read when opened, then every 30 s while open.
// Each panel is one <section> in #md-body; storage is the first.
const MEDIA_API = 'eotm:media-api'
const mediaBase = () => { try { return localStorage.getItem(MEDIA_API) || '' } catch { return '' } }
const bytes = (n) => {
  if (n == null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0; let v = n
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++ }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}
const ago = (s) => (s == null ? '' : s < 90 ? `${Math.max(0, Math.round(s))} s ago` : `${Math.round(s / 60)} min ago`)
// One figure: label, big value, a note, and a fill bar when there is a share.
function mediaFigure({ label, value, note, share, warnAt = 0.85, overAt = 0.95, part }) {
  const level = part && !part.ok ? 'is-warn' : share == null ? '' : share >= overAt ? 'is-over' : share >= warnAt ? 'is-warn' : ''
  return `<div class="${level}"><span class="meta">${esc(label)}</span><strong>${esc(value)}</strong>
    <span class="meta">${esc(note)}${part && !part.ok ? ` · stale: ${esc(part.error ?? 'unreadable')}` : ''}</span>
    ${share == null ? '' : `<span class="fill" role="img" aria-label="${esc(Math.round(share * 100))}% used"><i style="width:${(Math.min(1, share) * 100).toFixed(1)}%"></i></span>`}</div>`
}
function renderMediaStorage(r) {
  const d = r.drive; const s = r.seedbox; const q = r.queue; const b = r.recycle
  const age = (p) => (p?.updated ? ago(r.now - p.updated) : '')
  const fig = []
  if (d) fig.push(mediaFigure({ label: 'Media drive free', value: bytes(d.free), part: d, share: d.used / d.total,
    note: `${bytes(d.used)} used of ${bytes(d.total)} · ${age(d)}` }))
  if (s) fig.push(mediaFigure({ label: 'Seedbox quota free', value: bytes(s.free), part: s, share: s.used / s.limit,
    note: `${bytes(s.used)} used of ${bytes(s.limit)}${s.qbittorrent != null ? ` · downloads ${bytes(s.qbittorrent)}` : ''} · ${age(s)}` }))
  if (q) fig.push(mediaFigure({ label: 'Left to download', value: bytes(q.left), part: q,
    note: `${q.torrents ?? 0} torrents: ${q.downloading ?? 0} downloading, ${q.queued ?? 0} waiting${q.queued ? ' (size not known yet)' : ''}, ${q.importing ?? 0} to import · ${age(q)}` }))
  if (b) fig.push(mediaFigure({ label: 'Recycle bin', value: bytes(b.size), part: b, note: `${b.path} · ${age(b)}` }))
  const apps = Object.entries(q?.apps ?? {})
  $('#md-storage').innerHTML = `<h3>Storage</h3><div class="figures">${fig.join('')}</div>
    ${apps.length ? `<ul>${apps.map(([name, a]) => `<li><span>${esc(name[0].toUpperCase() + name.slice(1))} queue</span><span>${a.error
      ? `not reachable (${esc(a.error)})` : `${esc(a.items)} items in ${esc(a.torrents)} torrents · ${esc(bytes(a.left))} left of ${esc(bytes(a.size))}`}</span></li>`).join('')}</ul>` : ''}`
  $('#md-sum').textContent = [d && `${bytes(d.free)} free`, s && `seedbox ${Math.round((s.used / s.limit) * 100)}%`, q && `${bytes(q.left)} to download`].filter(Boolean).join(' · ')
}
let mediaTimer = null
async function loadMedia() {
  const base = mediaBase()
  if (document.activeElement !== $('#md-api')) $('#md-api').value = base
  $('#md-saved').hidden = !base
  $('#md-saved').textContent = base ? `Saved: ${base}` : ''
  if (!base) {
    $('#md-storage').innerHTML = '<p class="empty">Give the media server’s address below; it is kept in this browser only.</p>'
    $('#md-sum').textContent = ''
    return
  }
  if (!$('#md-storage').innerHTML) $('#md-storage').innerHTML = '<p class="empty">Loading…</p>'
  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/api/media/storage`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    renderMediaStorage(await res.json())
  } catch (err) {
    $('#md-storage').innerHTML = `<p class="empty">The media server did not answer (${esc(err.message)}). It is reachable only from a device on the tailnet.</p>`
    $('#md-sum').textContent = 'not reachable'
  }
}
$('#media').addEventListener('toggle', () => {
  clearInterval(mediaTimer)
  if (!$('#media').open) return
  loadMedia()
  mediaTimer = setInterval(() => { if (!document.hidden) loadMedia() }, 30_000)
})
$('#md-refresh').addEventListener('click', () => loadMedia())
$('#md-form').addEventListener('submit', (e) => {
  e.preventDefault()
  const v = $('#md-api').value.trim()
  try { v ? localStorage.setItem(MEDIA_API, v) : localStorage.removeItem(MEDIA_API) } catch { /* private mode */ }
  $('#md-storage').innerHTML = ''
  loadMedia()
})

// This API's own log (api/logs.js): last 24 hours, newest first.
let apiLog = []
function renderLog() {
  const errorsOnly = $('#log-errors').checked
  const groups = groupLog(errorsOnly ? apiLog.filter(isProblem) : apiLog)
  // Drawing again keeps open whichever lists of times were open.
  const openTimes = new Set([...document.querySelectorAll('#log-lines details[open]')].map((d) => d.dataset.said))
  $('#log-lines').innerHTML = groups.map((g) => {
    const n = g.times.length
    const text = `<span class="meta">${n > 1 ? 'Last ' : ''}${esc(when(g.times[0]))}</span> <strong>${esc(g.level)}</strong> <code>${esc(g.text)}</code>${n > 1
      ? `<details data-said="${esc(g.said)}"${openTimes.has(g.said) ? ' open' : ''}><summary>${n} times since ${esc(when(g.times.at(-1)))}</summary><ol class="log-times">${g.times.map((t) => `<li>${esc(when(t))}</li>`).join('')}</ol></details>` : ''}`
    return g.key && isProblem(g)
      ? `<li class="log readable is-${esc(g.level.toLowerCase())}" data-kind="log" data-key="${esc(g.key)}">${pick(`${g.level} at ${when(g.times[0])}`)}<div>${text}</div>${dot}</li>`
      : `<li class="log is-${esc(g.level.toLowerCase())}">${text}</li>`
  }).join('')
    || `<li class="empty">${errorsOnly ? 'No errors or warnings' : 'Nothing logged'} in the last 24 hours.</li>`
  paintRead()
}
function drawLog(r) {
  apiLog = r.lines
  const lines = apiLog.filter(isProblem)
  const kinds = groupLog(lines).length
  $('#log-count').textContent = kinds ? `${kinds} problem${kinds === 1 ? '' : 's'}, logged ${lines.length} time${lines.length === 1 ? '' : 's'}` : 'no problems'
  renderLog()
}
async function loadLog() {
  $('#log-lines').innerHTML = '<li class="empty">Loading…</li>'
  try {
    drawLog(await api('GET', '/api/manage/logs'))
  } catch (err) {
    $('#log-lines').innerHTML = `<li class="empty">${esc(err.message)}</li>`
  }
}
$('#log-refresh').addEventListener('click', loadLog)
$('#log-errors').addEventListener('change', renderLog)

// The signed-in user's own requests and the replies to them.
async function loadMine() {
  const list = await api('GET', '/api/me/requests')
  $('#mine').hidden = !list.length
  $('#mine-count').textContent = list.length ? `(${list.filter((r) => r.status !== 'closed').length} open)` : ''
  $('#mine-list').innerHTML = list.map((r) => `
    <li class="card${r.status === 'closed' ? ' is-done' : ''}">
      <div class="ticket-head"><span class="state is-${esc(r.status)}">${esc(stateLabel(r.status))}</span>
        <span class="meta">${esc(r.site_name)} · ${esc(when(r.created_at))}</span></div>
      <p class="request">${esc(r.body)}</p>
      ${thread(r.comments, false)}
      ${r.status === 'closed' ? '' : `<div class="row" style="margin-top:0"><button type="button" class="link" data-nudge="${esc(r.id)}">Request update</button></div>`}
    </li>`).join('')
  mePushStatus().catch(() => {})
}

// Runs a form's action with its submit button showing the outcome in place:
// "Saving…", then "Saved" or "Not saved", as well as the toast. A save that
// re-renders the site cards replaces its button, so the outcome goes on the
// button now standing in the same card and form.
const run = (fn) => async (e) => {
  e.preventDefault()
  const form = e.target.closest?.('form')
  const pick = 'button[type=submit], button:not([type])'
  let btn = form?.querySelector(pick)
  const label = btn?.textContent
  const slug = form?.closest('[data-slug]')?.dataset.slug
  const find = () => {
    if (btn?.isConnected || !slug) return btn
    btn = document.querySelector(`[data-slug="${CSS.escape(slug)}"] form[data-form="${form.dataset.form}"]`)?.querySelector(pick)
    return btn
  }
  const mark = (text, cls) => { const b = find(); if (!b?.isConnected) return; b.textContent = text; b.className = cls; b.disabled = text === 'Saving…' }
  mark('Saving…', '')
  try {
    await fn(e)
    mark('Saved', 'is-done')
  } catch (err) {
    say(err.message, true)
    mark('Not saved', 'is-failed')
  }
  setTimeout(() => mark(label, ''), 2500)
}

// "Request update" on an open ticket: Edge of the Map gets an email and a push.
$('#mine-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-nudge]')
  if (!btn) return
  btn.disabled = true
  try {
    await api('POST', `/api/me/requests/${encodeURIComponent(btn.dataset.nudge)}/nudge`)
    say('Edge of the Map has been asked for an update.')
    await loadMine()
  } catch (err) {
    say(err.message, true)
    btn.disabled = false
  }
})

// A link to set a new password, sent to the signed-in email.
$('#reset-me').addEventListener('click', async () => {
  if (!myEmail) return say('Sign in again first.', true)
  say('Sending…')
  try {
    const res = await fetch('/api/password-reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: myEmail }) })
    const data = await res.json().catch(() => ({}))
    if (res.ok) say(`Sent to ${myEmail}. It comes from auth@mail.myneon.app; check spam if it is not there in a few minutes.`)
    else say(data.error ?? 'Could not send the link. Try again shortly.', true)
  } catch {
    say('Could not reach the server. Try again shortly.', true)
  }
})

// A site's pages and connections, read when its fold is opened: every page
// (each type with an address on the site that is content, not design) with
// whether it is live, each address with its uptime, and what the site is
// wired to. The editor's settings button lands here with ?site=<slug>.
const DOC_STATE = { published: ['Live', 'is-ok'], changed: ['Changes not live yet', 'is-warn'], draft: ['Not published', ''] }
const bare = (url) => url.replace(/^https:\/\//, '')
async function loadStatus(box) {
  const slug = box.dataset.status
  const body = box.querySelector('.status-body')
  try {
    // Only what is not live yet (the editor's To the Developer list): every
    // page of a long site made this too long to read.
    const [boot, status, release] = await Promise.all([
      fetch(`/api/sites/${slug}/boot`).then((r) => r.json()),
      api('GET', `/api/sites/${slug}/status`),
      api('GET', `/api/sites/${slug}/release`),
    ])
    const kind = (d) => boot.schema?.types?.[d.type]?.label ?? d.type
    const pages = `<h3>Not yet pushed to production</h3><ul>${release.pending.length ? release.pending.map((d) => {
      const [label, cls] = DOC_STATE[d.status] ?? [d.status, '']
      return `<li><span>${esc(d.title)}<span class="meta"> · ${esc(kind(d))}</span></span><span class="dot ${cls}">${esc(label)}</span></li>`
    }).join('') : '<li class="meta">Nothing: everything is live.</li>'}</ul>`
    const up = (m) => (!m ? ['Not monitored', ''] : m.status === 'up' ? [`Up${m.uptimeMonth != null ? ` · ${m.uptimeMonth}% this month` : ''}`, 'is-ok'] : [m.status, /down/.test(m.status) ? 'is-bad' : 'is-warn'])
    const origins = `<h3>Addresses</h3><ul>${status.origins.map((o) => {
      const [label, cls] = up(o.monitor)
      return `<li><a href="${esc(o.url)}" target="_blank" rel="noreferrer">${esc(bare(o.url))}</a><span class="dot ${cls}">${esc(label)}</span></li>`
    }).join('')}</ul>`
    const conns = status.connections.length ? `<h3>Connections</h3><ul>${status.connections.map((c) => `<li><span>${esc(c.label)}${c.detail ? `<span class="meta"> · ${esc(c.detail)}</span>` : ''}</span><span class="dot ${c.connected ? 'is-ok' : ''}">${c.connected ? 'Connected' : 'Not set up'}</span></li>`).join('')}</ul>` : ''
    body.innerHTML = pages + origins + conns
  } catch (err) {
    body.innerHTML = `<p class="meta">Could not load this: ${esc(err.message)}</p>`
  }
}
// Visitors to a site (api/traffic.js), read when its fold is opened: totals for
// the period, a bar a day, and the top pages, referrers and devices.
const num = (n) => n.toLocaleString()
async function loadTraffic(box, days = Number(box.dataset.days) || 30) {
  box.dataset.days = days
  const body = box.querySelector('.status-body')
  try {
    const t = await api('GET', `/api/sites/${box.dataset.traffic}/traffic?days=${days}`)
    const peak = Math.max(1, ...t.daily.map((d) => d.views))
    const w = 100 / t.daily.length
    const bars = t.daily.map((d, i) => `<g><title>${esc(d.day)}: ${num(d.visitors)} visitor${d.visitors === 1 ? '' : 's'}, ${num(d.views)} view${d.views === 1 ? '' : 's'}</title>
      <rect x="${i * w + w * 0.12}" y="${40 - (d.views / peak) * 40}" width="${w * 0.76}" height="${(d.views / peak) * 40}" class="views" />
      <rect x="${i * w + w * 0.12}" y="${40 - (d.visitors / peak) * 40}" width="${w * 0.76}" height="${(d.visitors / peak) * 40}" class="visitors" /></g>`).join('')
    const list = (title, rows, key, empty) => `<h3>${title}</h3><ul>${rows.length
      ? rows.map((r) => `<li><span>${esc(r[key])}</span><span class="meta">${num(r.views)}</span></li>`).join('')
      : `<li class="meta">${empty}</li>`}</ul>`
    body.innerHTML = `<div class="periods" role="group" aria-label="Period">${[7, 30, 90].map((d) => `<button type="button" class="link${d === days ? ' is-on' : ''}" data-days="${d}" aria-pressed="${d === days}">${d} days</button>`).join('')}</div>
      <div class="figures"><div><strong>${num(t.visitors)}</strong><span class="meta">visitors</span></div><div><strong>${num(t.views)}</strong><span class="meta">page views</span></div></div>
      <svg class="traffic-chart" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Page views and visitors per day, last ${days} days">${bars}</svg>
      <p class="meta legend"><span class="key views"></span>page views <span class="key visitors"></span>visitors · counted without cookies; visits and clicks from any browser that has signed in here are left out</p>
      ${list('Top pages', t.pages, 'path', 'No visits yet.')}
      ${list('Came from', t.referrers, 'referrer', 'No other sites yet: visitors typed the address or used a bookmark.')}
      ${list('Devices', t.devices, 'device', 'No visits yet.')}
      <h3>Booking and outside links</h3><ul>${(t.clicks ?? []).length
        ? t.clicks.map((c) => `<li><span>${esc(c.label || c.target)}<br><span class="meta">${esc(c.target)}</span></span><span class="meta">${num(c.clicks)} click${c.clicks === 1 ? '' : 's'}, ${num(c.visitors)} visitor${c.visitors === 1 ? '' : 's'}</span></li>`).join('')
        : '<li class="meta">No clicks yet.</li>'}</ul>`
  } catch (err) {
    body.innerHTML = `<p class="meta">Could not load this: ${esc(err.message)}</p>`
  }
}
// Visitors on the Manage page's site cards too, for operators (any site).
$('#m-sites').addEventListener('toggle', (e) => {
  const box = e.target
  if (box.matches?.('details.traffic') && box.open && !box.dataset.loaded) { box.dataset.loaded = '1'; loadTraffic(box) }
}, true)
for (const list of ['#sites', '#m-sites']) $(list).addEventListener('click', (e) => {
  const b = e.target.closest?.('details.traffic [data-days]')
  if (b) loadTraffic(b.closest('details.traffic'), Number(b.dataset.days))
})
$('#sites').addEventListener('toggle', (e) => {
  const box = e.target
  if (box.matches?.('details.traffic') && box.open && !box.dataset.loaded) { box.dataset.loaded = '1'; return loadTraffic(box) }
  if (box.matches?.('details.status') && box.open && !box.dataset.loaded) { box.dataset.loaded = '1'; loadStatus(box) }
}, true)

$('#manage-open').addEventListener('click', run(loadManage))
$('#manage-back').addEventListener('click', run(async () => { say(''); history.replaceState({}, '', '/?sites'); await loadSites() }))

$('#m-update-all').addEventListener('click', run(async (e) => {
  const version = e.target.closest('#update-all')?.dataset.version
  if (!version) return
  const r = await api('POST', '/api/manage/sites/update-editors', { consoleVersion: version })
  say(r.updated.length ? `Editor ${r.version} for ${r.updated.join(', ')}. Each picks it up within a minute.` : 'Every site already has it.')
  await loadManage({ quiet: true })
}))
$('#m-sites').addEventListener('submit', run(async (e) => {
  const form = e.target
  const slug = form.closest('[data-slug]').dataset.slug
  const f = Object.fromEntries(new FormData(form))
  if (form.dataset.form === 'site') {
    await api('PUT', `/api/manage/sites/${slug}`, { ...f, reloadSchema: true })
    say('Saved. The editor picks up the version and fields within a minute.')
  } else if (form.dataset.form === 'profile') {
    await api('PUT', `/api/manage/sites/${slug}`, { profile: f })
    say('Company details saved.')
  } else {
    await api('POST', `/api/manage/sites/${slug}/members`, f)
    say('Added.')
  }
  await loadManage({ quiet: true })
}))
$('#m-sites').addEventListener('click', async (e) => {
  const site = e.target.dataset?.token
  if (site) {
    try {
      const res = await fetch('/api/handoff', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await auth.getToken()}` }, body: JSON.stringify({ site }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not make a token.')
      await navigator.clipboard.writeText(data.token)
      say(`Copied an editor token for ${site}. It lasts 8 hours.`)
    } catch (err) {
      say(err.message, true)
    }
    return
  }
  const id = e.target.dataset?.remove
  if (!id) return
  const slug = e.target.closest('[data-slug]').dataset.slug
  run(async () => { await api('DELETE', `/api/manage/sites/${slug}/members/${encodeURIComponent(id)}`); say('Removed.'); await loadManage({ quiet: true }) })(e)
})
// A member's role, changed in their row.
$('#m-sites').addEventListener('change', async (e) => {
  const id = e.target.dataset?.role
  if (!id) return
  const slug = e.target.closest('[data-slug]').dataset.slug
  try {
    await api('PUT', `/api/manage/sites/${slug}/members/${encodeURIComponent(id)}`, { role: e.target.value })
    say('Role changed.')
  } catch (err) {
    say(err.message, true)
  }
  await loadManage({ quiet: true })
})

// A ticket's state or assignee, changed in its card. A new state tells the
// requester, when the ticket has someone to tell.
$('#m-requests').addEventListener('change', async (e) => {
  const field = e.target.dataset?.field
  if (!field) return
  const id = e.target.closest('[data-ticket]').dataset.ticket
  const ticket = tickets.find((t) => t.id === id)
  const tell = field === 'status' && Boolean(ticket?.email)
  try {
    await api('PUT', `/api/manage/requests/${id}`, { [field]: e.target.value, notify: tell })
    say(field === 'status' ? `Now ${stateLabel(e.target.value)}${tell ? `; ${ticket.email} is told` : ''}.` : 'Assigned.')
  } catch (err) {
    say(err.message, true)
  }
  renderRequests(await api('GET', '/api/manage/requests').catch(() => tickets))
})
$('#m-requests').addEventListener('submit', run(async (e) => {
  const form = e.target
  const text = form.querySelector('textarea[name=body]')
  const notify = form.querySelector('input[name=notify]').checked
  await api('POST', `/api/manage/requests/${form.closest('[data-ticket]').dataset.ticket}/comments`, { body: text.value, notify })
  text.value = ''
  say(notify ? 'Commented; the requester is told.' : 'Commented.')
  renderRequests(await api('GET', '/api/manage/requests'))
}))
$('#m-monitors').addEventListener('submit', run(async () => {
  await api('PUT', '/api/manage/monitors/key', { key: $('#mon-key').value })
  say('UptimeRobot connected.')
  await loadMonitors()
}))
$('#m-monitors').addEventListener('click', async (e) => {
  if (e.target.id !== 'mon-disconnect') return
  try {
    await api('DELETE', '/api/manage/monitors/key')
    say('UptimeRobot disconnected.')
  } catch (err) {
    say(err.message, true)
  }
  await loadMonitors()
})
for (const b of document.querySelectorAll('[data-tickets]')) {
  b.addEventListener('click', () => {
    showTickets(b.dataset.tickets)
  })
}

$('#request-form').addEventListener('submit', run(async () => {
  await api('POST', '/api/requests', { site: $('#rq-site').value, body: $('#rq-body').value })
  $('#rq-body').value = ''
  say('Sent to Edge of the Map. Replies appear under “Your requests”.')
  await loadMine().catch(() => {})
}))

// ---------------------------------------------------------------- push
// Notifications on this device for operators: the service worker (sw.js)
// shows what the API pushes. iPhone and iPad allow it only once the page is
// added to the Home Screen and opened from there (iOS 16.4+).
const pushable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const toKey = (b64) => Uint8Array.from(atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
// Opening the admin page clears the device's tray and the badge on the app icon
// (sw.js sets it). What is unread on the page is separate (setRead).
async function markRead() {
  if (document.visibilityState !== 'visible') return
  try {
    const reg = await navigator.serviceWorker.getRegistration('/')
    for (const n of (await reg?.getNotifications()) ?? []) n.close()
    await navigator.clearAppBadge?.()
  } catch { /* no badge support: nothing to clear */ }
}
if ('serviceWorker' in navigator) {
  markRead()
  document.addEventListener('visibilitychange', markRead)
}

// An iPhone or iPad not running the installed app. An iPad calls itself a Mac.
const onIos = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
const HINT_CLOSED = 'eotm:install-hint-closed'
function installHint() {
  let closed = false
  try { closed = Boolean(localStorage.getItem(HINT_CLOSED)) } catch { /* private mode */ }
  $('#install-hint').hidden = !onIos || installed || closed
}
$('#install-close').addEventListener('click', () => {
  try { localStorage.setItem(HINT_CLOSED, '1') } catch { /* private mode */ }
  $('#install-hint').hidden = true
})

async function pushStatus() {
  if (!pushable) {
    $('#push-on').hidden = true
    $('#push-note').textContent = onIos
      ? 'To get notifications on this iPhone or iPad: Share → Add to Home Screen, then open Admin Console from the Home Screen, sign in there and come back here.'
      : 'This browser cannot show notifications.'
    return
  }
  const reg = await navigator.serviceWorker.register('/sw.js')
  const sub = await reg.pushManager.getSubscription()
  $('#push-on').textContent = sub ? 'Turn off notifications on this device' : 'Turn on notifications on this device'
  $('#push-test').hidden = !sub
  $('#push-test-ticket').hidden = !sub
  $('#push-note').textContent = sub ? 'This device is told about new tickets, and about your home network if its alerts are set to this login.' : ''
}

$('#push-on').addEventListener('click', run(async () => {
  const reg = await navigator.serviceWorker.register('/sw.js')
  const current = await reg.pushManager.getSubscription()
  if (current) {
    await api('DELETE', '/api/manage/push', { endpoint: current.endpoint })
    await current.unsubscribe()
  } else {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site in the browser settings.')
    const { key } = await (await fetch('/api/push/key')).json()
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key) })
    await api('POST', '/api/manage/push', { subscription: sub.toJSON() })
  }
  await pushStatus()
}))

$('#push-test').addEventListener('click', run(async () => {
  const r = await api('POST', '/api/manage/push/test')
  say(`Test sent to ${r.sent} of ${r.of} of your devices.`)
}))
$('#push-test-ticket').addEventListener('click', run(async () => {
  const r = await api('POST', '/api/manage/push/test', { kind: 'ticket' })
  say(`A test new-ticket alert went to ${r.sent} of ${r.of} of your devices. Nothing was saved.`)
}))

// Anyone signed in: told on this device when their requests are answered.
async function mePushStatus() {
  if (!pushable) {
    $('#me-push-on').hidden = true
    $('#me-push-note').textContent = onIos
      ? 'To be told on this iPhone or iPad: Share → Add to Home Screen, then open it from the Home Screen.'
      : ''
    return
  }
  const sub = await (await navigator.serviceWorker.register('/sw.js')).pushManager.getSubscription()
  $('#me-push-on').textContent = sub ? 'Stop telling me on this device' : 'Tell me on this device when they are answered'
}
$('#me-push-on').addEventListener('click', async () => {
  try {
    const reg = await navigator.serviceWorker.register('/sw.js')
    const current = await reg.pushManager.getSubscription()
    if (current) {
      await api('DELETE', '/api/me/push', { endpoint: current.endpoint })
      await current.unsubscribe()
      say('This device will not be told.')
    } else {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site in the browser settings.')
      const { key } = await (await fetch('/api/push/key')).json()
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key) })
      await api('POST', '/api/me/push', { subscription: sub.toJSON() })
      say('This device will be told when your requests are answered.')
    }
  } catch (err) {
    say(err.message, true)
  }
  await mePushStatus()
})

$('#mu-gen').addEventListener('click', () => {
  const words = new Uint32Array(3)
  crypto.getRandomValues(words)
  $('#mu-pass').value = [...words].map((w) => w.toString(36)).join('-')
})
$('#m-user').addEventListener('submit', run(async () => {
  const body = { email: $('#mu-email').value, name: $('#mu-name').value, password: $('#mu-pass').value, site: $('#mu-site').value || undefined, role: $('#mu-role').value }
  const r = await api('POST', '/api/manage/users', body)
  const out = $('#mu-result')
  out.hidden = false
  out.textContent = r.created
    ? `Created ${r.email}. Give them the temporary password privately and send them to admin.theedgeofthemap.com; they can change it under “Change password”.`
    : `${r.email} already had a login; ${body.site ? 'it now has the site. Its password is unchanged.' : 'nothing changed.'}`
  $('#mu-pass').value = ''
  await loadManage({ quiet: true })
}))
$('#m-op').addEventListener('submit', run(async () => {
  await api('POST', '/api/manage/operators', { email: $('#mo-email').value })
  $('#mo-email').value = ''
  say('Operator added.')
  await loadManage({ quiet: true })
}))

$('#first-form').addEventListener('submit', run(async () => {
  const current = $('#first-current').value
  const next = $('#first-new').value
  if (next !== $('#first-again').value) throw new Error('The two new passwords do not match.')
  if (next === current) throw new Error('Choose a password different from the temporary one.')
  await auth.changePassword(current, next)
  await api('POST', '/api/me/password-changed')
  for (const id of ['#first-current', '#first-new', '#first-again']) $(id).value = ''
  say('Password set. Other devices are signed out.')
  await loadSites()
}))

$('#change-form').addEventListener('submit', run(async () => {
  await auth.changePassword($('#current-password').value, $('#changed-password').value)
  $('#current-password').value = ''
  $('#changed-password').value = ''
  $('#change').open = false
  say('Password changed. Other devices are signed out.')
}))

$('#reset-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const token = new URLSearchParams(location.search).get('token')
  try {
    await auth.resetPassword(token, $('#new-password').value)
    history.replaceState({}, '', '/')
    say('Password set. Sign in with it now.')
    show('signin')
  } catch (err) {
    say(err.message, true)
  }
})

for (const b of document.querySelectorAll('#signout, [data-signout]')) {
  b.addEventListener('click', async () => {
    forgetManage()
    await auth.signOut()
    show('signin')
  })
}

// The glossary at the foot, and the sigils rising in the side panes, which open it.
const showRune = mountRunes($('#runes-body'))
const pickRune = (n) => {
  $('#runes').open = true
  showRune(n)
  $('#runes').scrollIntoView({ behavior: 'smooth', block: 'center' })
}
mountSigils($('#sigils-left'), 1, 12, pickRune)
mountSigils($('#sigils-right'), 13, 24, pickRune)
start().catch((err) => say(err.message, true))
