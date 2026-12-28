# Edge of the Map console

The owner-facing editor for every customer site. It is Edge of the Map's product: built here, served
from `admin.theedgeofthemap.com`, and mounted on each customer's own live page, so an owner edits the
real site and sees each change on it as they type. Decisions: StoryShaped's
[ADR-0006](https://github.com/cbaumgart004/storyShapedStudios/blob/main/docs/adr/0006-shared-admin-console.md)
(schema, brand, draft and published) and
[ADR-0007](https://github.com/cbaumgart004/storyShapedStudios/blob/main/docs/adr/0007-central-console-at-edge-of-the-map.md)
(hosting, pinned versions, logins); the platform plan is `../docs/editing-without-tina.md`.

## What an owner gets

- **One schema per site** (`schema/sites/*.json`, format in [`schema/SCHEMA.md`](schema/SCHEMA.md)).
  The console builds its screens from it; the API validates every write against the same rules.
- **Their own brand.** The console takes the site's colours, fonts, logo and radius from the schema,
  and follows the site's light or dark mode (StoryShaped: daylight and blacklight).
- **Add, duplicate, reorder and delete** documents, page sections and list rows. Section types come
  from the site's own classes (`blocks` in the schema), so a new section looks like the others.
- **Rich text** with headings, lists, links, inline photos and the site's brand text styles
  (`textStyles`), stored as sanitized HTML the site renders with its own CSS.
- **Photos** compressed in the browser before upload: longest edge 2400 px, WebP, stepping down in
  quality and size until the file is under 900 KB. Each photo can be turned, mirrored and faded,
  reused from the site's other photos, or given by address. StoryShaped photos carry a `Light` or `Dark` index.
- **Media (1.27.0+).** A Home card listing every upload (`src/Media.jsx`, `core/media.js`), in folders.
  Many files go up at once by picker or drop, three at a time, each photo shrunk first; a clip goes up
  as recorded (200 MB at most). Files are renamed and moved in the record only, so a page's address
  never changes. Deleting one a page uses is refused, naming the page; a folder is deleted once empty.
  Every upload from any field lands in the library under its file name, and "Site photos" in a photo
  field lists the library by folder, then photos found on pages that predate it. From 1.29.0 a photo
  field's "Into:" picker (`src/Fields.jsx`, `UploadInto`) chooses the folder an upload lands in, one
  choice shared by every field, and "New folder…" makes one on the spot. The library marks each file
  `use`: `live`, `draft` (only in an unpublished draft) or `none` (on no page), by matching its address
  against every document's text (`pgUsage`, or `usageIn` in local mode); "Not on the site (N)" lists
  the `none` files from every folder. A file the site's code loads directly, not through content, reads
  as `none` too.
- **Live preview on the page.** Every keystroke is pushed to the page through `window.EOTM`; the page
  re-renders from the draft before anything is saved. Autosave follows 800 ms after the last change.
  Draft and live are separate: nothing reaches visitors until Publish.
- **Managing Site Content banner and left menu (1.39.0+).** The editor is a banner across the top of the page ("Managing Site Content", an outlined **Edit** box, Review changes, ✕) and a menu on the left that ☰ opens and « folds. Unticked, Edit leaves the page working as visitors use it; ticked, a tap picks a section or part, with handles to move and size it, and its Edit icon opens it in the menu. The menu opens with **Site outline**: each page, its sections, then their elements, each with Show more for its class, kind and id. On a screen 1024 px or wider the open menu pushes the page right. Both choices last for the browser tab (sessionStorage `eotm:side-open`, `eotm:editing`). This replaces the bottom sheet, the View/Edit/Arrange switch, the minimised bar, its tuck tab and moving the panel: the entries below describing those are history. A list of one text each (a listing's tags) edits inline as chips: type and Enter adds, a tap renames, × removes, and the field's length, pattern and item limit are enforced as typed. "Needed for" names the marketplaces a field is required by, in words.
- **Shown on the site, and what Etsy and eBay say (1.42.0+).** A StoryShaped listing's `display` group picks, for title, description and photos, whether the site shows the Listing's own value or Etsy's or eBay's; `sources` holds what each Marketplace said when the Listing was matched (title, description, photos). Matching records those and never changes the Listing's own fields. Both sit on the Site tab and under All. The record photos carry no Light and Dark index, so the Images view pairs only the Listing's own.
- **Field tabs and folded headings (1.41.0+).** A type's `tabs` (schema) shows its fields one tab at a time; a StoryShaped listing has Etsy, eBay, Site and All. A tab with `fields` shows only those, open; the tab with none (All) shows every field under the type's `sections` headings, all closed by default. Each document keeps its own tab while the pane is open. A field clicked on the page that the open tab hides switches to All and opens its heading.
- **Review changes by page, with approval (1.40.0+).** The banner reads **Edit Mode: Preview** (View Mode when Edit is unticked): edits save as you go and show only on this preview until published. Review changes groups every pending document by the page it shows on (collapsed), lists each changed field with a tick (Approved / To review), and offers Approve all for a document and for a page. Approving is not publishing: Publish needs every change approved, and Publish approved sends all that are. Ticks are kept in this browser against the document's version (`eotm:reviewed`), so a later edit asks again. A listing posted on a Marketplace (schema `release.push`) offers Etsy, eBay or both, ticked where it is posted, sent through the site's push gate once live. Comparison ignores row `_id`s and empty values the editor fills in on open, so opening a document no longer makes it pending. `data-eotm-multiline` on a text mark lets Enter make a new line.
- **Phones first.** A bottom sheet with three heights (a one-line banner, half screen, nearly full);
  drag the grip or tap the title to change it. **Preview current changes** hides the sheet but its header so the page under it, drafts included, shows and takes taps; it reads **Back to editing** while on (named so in 1.2.0; **Preview** before). On the home screen, ← returns to the admin dashboard (0.1.5+).
  On a screen 1024 px or wider the same panel docks right.
- **Edit site button (loader, live for every site).** While the browser holds an editor token for the site
  that has not run out, every page shows an **Edit site** button bottom right that opens the editor; it
  goes when the editor opens and comes back when it closes (from console 1.2.0, which tells the loader it
  closed). A site with its own way in sets `data-edit-button="off"` on the loader tag.
- **Moving the minimised editor (1.2.2+).** Minimised to its bar, the editor floats: drag its grip anywhere on the page and it stays there, in this browser, for every site (`eotm:bar-pos`); a tap on the grip opens it again. Until first moved it sits along the bottom as before.
- **Who is signed in (1.2.1+).** The editor's home screen ends with **Signed in as** the login's email and **Sign out**. Sign out clears the editor token in this browser and sends the owner to `admin.theedgeofthemap.com/?signout&handoff=<site>`, which ends the admin session too and shows that site's sign-in; signing in hands back to the site as usual. Without the admin step, the next visit to a `preview.*` address would hand a fresh token straight back.
- **Customer view (1.2.0+).** **Customer view**, beside Preview current changes under the title, steps the editor aside and shows the site as a visitor sees
  it: published documents only (`window.EOTM.previewing`, drafts kept, not dropped). **Back to editing**
  returns. A site hides its owner-only parts while `previewing` is true and hears of a change as
  `{ type: '$preview' }`. Unlike Preview current changes, which only fades the sheet, drafts leave the page.
- **Click-to-edit and drag-to-size on the page (0.1.8+).** Pointing at a section shows an Edit
  button that opens it; its edge, a side image's edge and images in rich text drag to a new width,
  snapping to a 12-column grid or moving freely. The page marks what is editable (SCHEMA.md,
  "Marks a page gives the editor").
- **Previews when adding a section (1.1+).** Each "add" button shows a sketch of the section drawn
  from its fields (or the site's own thumbnail, `preview` in the schema); once added, the page
  scrolls to the new section and outlines it.
- **Their own names (1.1+).** An owner renames any type, section or field ("Types and names"); the
  site and stored content keep their names.
- **Their own types (0.1.8+).** An owner designs sections and collections with their own fields
  ("Your own types"); a custom section is placed on pages like a built-in one (SCHEMA.md). More
  than six types on a phone become a dropdown, on the home view and in a section palette.
- **To the Developer (1.1.4+).** A folding panel at the foot of the editor shows whether the site has
  changes not yet live ("3 changes not yet pushed to production", or "Everything is live") and offers
  **Push to Production**, **Push and Request Changes** and **Request Changes**. A push checks every
  pending document of the schema's `release.types` (StoryShaped: page, pageLayout, theme; all types
  when unset) against Publish's rules and warnings, and publishes all of them or none
  (`core/service.js`, `publishAll`; `GET`/`POST /api/sites/<site>/release`). It replaces the
  "Request a change" card. The publishes run one at a time, not in one transaction: a document
  edited elsewhere between check and publish is reported and stays a draft. "Production" here is
  the published content every address of the site reads; releasing the site's code is not part of it.
- **Types listed inside another (1.1.5+).** `menuUnder` on a type lists it inside that type's menu under its
  own heading instead of as a card (StoryShaped: Library entries under Pages,
  Reference Page Layouts under Page layouts). `tools` lists the site's own admin pages in the menu (SCHEMA.md). Click-to-edit on a row nested in another list opens the rows around it.
- **Click-to-edit starts a missing singleton.** Edit on a part of the page whose one-of-a-kind
  document (a home page, a theme) does not exist yet creates it from the schema's defaults.
- **Two tabs, one document:** a save based on an old version is refused, and the owner chooses
  "Use their version" or "Keep mine" instead of silently overwriting.
- **Editing on the page and in the pane, mirrored (1.1.9+).** Double-clicking marked text (`data-eotm-text`,
  `data-eotm-richtext`) makes it editable where it stands; each keystroke reaches the pane, and the pane already
  redraws the page. Leaving the text (or Escape) hands the page back.
- **Page › Section › Object (1.3.0+).** A page in a list folds open to its sections, each marked **Not live**
  or **New, not live** against the published copy; a tap opens the page at that section. In the editor a trail
  (Home › Content section: Values › …) names where the pane is, each step a way back up, and the same badges sit
  on every section and row. Opening a section in the pane brings it into view on the page and outlines it. A
  changed section offers **Save** and **Save as custom template**.
- **Content and Design (1.3.0+).** The home menu lists pages and entries first, then a Design group: the look's
  types (a type's `group`, else any named for a theme, layout, setting or menu), **Section templates** (rename or
  remove a saved template) and Types and names.
- **The minimised editor on a phone (1.3.0+).** The whole bar drags (its buttons stay buttons), and ‹ or › tucks it
  against that edge as a small tab; a tap on the tab brings the bar back. Controls are a size smaller on a phone.
- **Overrides (1.8.0+).** For a site whose content is its code (Edge of the Map), a page of overrides
  (`overrides` on a type; SCHEMA.md "Overrides"): every element has a stable id, the code is its default, and an
  edit (typed, arranged, styled, hidden) starts that element's row on the first change. Edge of the Map's pages
  are `pageEdits` documents, `home`, `keeper`, `storyteller` and `shell`, with Classes and button styles.
- **Classes and elements (1.7.0+).** Design › **Classes** holds a Style for each of the site's named looks (its
  buttons, headings, body text: schema `classes`) and for classes the owner adds; the site applies each everywhere
  it appears. Arrange adds **+ Text, + Photo, + Button, + Box** to any section, row or document, and **from a
  template**; **Duplicate** copies any part (one of the site's own becomes an element with its content); an added
  element saves as a template. Each new one is drawn at once, placed in view when the section is Free, and
  selected. A document can have several arranged regions (`_layout_<key>`), such as a header and a button bar.
- **View, Edit and Arrange (1.6.0+).** A switch in the header says what a click on the page does. View: the
  page's own (links go, buttons press). Edit: opens what was clicked; a button is edited (text, link, icon, style
  from the schema's `buttonStyles`), not pressed. Arrange: below. On a phone, Arrange edits the phone's own
  layout (`phone: "free"`) and says so; a tablet held upright is asked to turn sideways. On a screen narrower
  than a desktop, **Page** sets the width the page is laid out at (This screen, Tablet 1024, Desktop 1280) by
  rewriting the viewport tag, so the desktop layout shows and is arranged whole; held sideways it takes
  Desktop unless chosen, and pinching zooms as on any page. The panel docks right on a desktop and on any
  screen held sideways, and its grip moves it anywhere on any device (Dock returns it). Button styles, fonts
  and Style fields show a sample drawn with the site's own CSS (`previewScope`).
  The console opens in View (1.27.0+). A small "Mode:" line at the bottom of the page names the mode;
  closing the pane in Arrange keeps arranging with the pane hidden, and the line offers Open editor and Close.
- **Arrange (1.5.0+).** A toggle in the editor's header (`src/Arrange.jsx`; StoryShaped ADR-0010). While on, a
  tap on the page selects a section instead of opening it: switch it between Flow and Free, choose Phone: stack or
  Keep layout, and drag a Free section's height. In a Free section, drag a part to move it, a corner to scale it
  (text too), a side to change only that side, two fingers to pinch; arrows nudge (Shift for 10 px); Fade, Front,
  Back and Fit. Snap puts edges on 12 columns and an 8 px step; Free-hand places freely. On a phone held upright it
  suggests turning sideways, where Free sections show their desktop layout. Every change is an updater of the
  section's `_layout` (`src/arrange.js`), saved and undone like any edit. Not yet: alignment guides, several parts
  at once, sections themselves on the same handles (phase 3); the older width handles still live in Targets.
- **Settings (1.3.0+).** The gear in the editor's header opens the admin page at `?site=<slug>`: that site's
  **Changes and connections** (what is not yet pushed to production; each address with its UptimeRobot uptime; what
  the schema's `connections` say the site is wired to, set or not, from the published settings), the login
  (change password, or email a reset link), and the owner's requests, each open one with **Request update**,
  which adds a line to its thread and emails and pushes every operator, at most once an hour
  (`POST /api/me/requests/<id>/nudge`; `GET /api/sites/<site>/status`).
- **One click opens what was clicked (1.2.3+).** A click on marked text makes it typeable in place (no double-click)
  and opens the document in the pane at that field, scrolled to and outlined; nothing in the pane takes focus, so
  typing carries on on the page. A click anywhere else in a marked part opens it at its nearest `data-eotm-field`,
  or at the section. The page's own links and buttons still work, unless their text is itself marked. Customer
  view turns all of this off.
- **Undo, Save, Discard (1.1.9+).** Undo (and Ctrl/Cmd+Z outside a text box) steps back through the document's
  changes, a word at a time; Save saves at once (it also saves by itself); Discard changes puts a live document
  back to what is live (`POST …/documents/<id>/discard`).
- **Section templates (1.1.9+).** ☆ on a section saves its content under a name in the site's own schema
  (`custom.templates`, owners only); it is offered in "add a section" as "<name> (template)".
- **Leaving with changes not yet live (1.1.9+).** Closing the editor asks: Push to Production, Keep as drafts,
  Discard changes (`POST …/release/discard`: edited documents go back to what is live; never-published drafts are
  kept), or Keep editing. Closing the tab with such changes, or with a save still pending, gets the browser's
  own warning.
- **Requests name their site.** The admin page's request form preselects the site this login came from or
  last opened.

Use cases the two schemas cover today:

| Site | Task | Where |
|---|---|---|
| Spirit Seeds | New event | Events, New event: date and time, location, rich description, photo, price, booking link |
| Spirit Seeds | Banner | Banners: rich message, button, look, show-from and hide-after times |
| StoryShaped | Library entry | Library: title, rich entry, position |
| StoryShaped | A page | Pages: Home (slug home), Meet the Artist, Library, or any other, made of components: Card (the general one), Hero, Values grid, Daylight / blacklight photo, Product card |
| StoryShaped | Inventory | Inventory in the menu (`tools`): the site's own hidden admin page |
| StoryShaped | Header and footer | Site header and footer: site name, copyright, social and shop links, toggle labels; Menu: the header's links in order, each a Page or an address; Theme: Opens in, fonts, Blacklight and Light |
| StoryShaped | Glossary | Reference Page Layouts: the one at /glossary, its sections, terms, details and sources |

## Layout

```
schema/        schema.js (the rules), SCHEMA.md (the format), sites/<site>.json
core/          service.js (create, save, publish, conflicts), repo-memory.js
api/           handler.js (routes, access), lambda.js (AWS wiring), repo-pg.js, migrate.js, migrations/
src/           loader.js, bridge.js, console.jsx (bundle entry), App.jsx, Fields.jsx, RichText.jsx, ...
demo/          a stand-in customer page for local testing
releases/      every published console version, committed and never rewritten
scripts/       build, release, site (what the host serves), dev
test/          vitest: schema, service, API, and the console mounted in a DOM
```

## Running it

```sh
npm install
npm test               # schema, service, API and a mounted console
npm run dev            # http://localhost:5180/?edit  (add &site=spiritseeds)
```

The demo runs the real loader and bundle in local mode: documents live in localStorage and there is
no login.

## Putting a site on it

1. **Schema.** Add `schema/sites/<site>.json`; `npm test` checks it.
2. **Its project.** Create the customer's Neon project, then `DATABASE_URL=… npm run migrate -- site`
   (the variable is read from the environment; do not pass it as an argument). Put its connection
   string in SSM as a SecureString, for example `/eotm/sites/<site>/database`.
3. **Register it** in the control project (`api/migrations/control`): a `sites` row with the slug,
   schema, pinned `console_version` and `console_integrity` from `releases/index.json`, allowed
   origins and the SSM parameter *name*. Photos need nothing per site (the shared bucket, below). Add the owner's Neon Auth user id to
   `site_members`.
4. **On the site:**
   - include the loader: `<script src="https://admin.theedgeofthemap.com/loader.js" data-site="<site>" async></script>`
   - optional, on Amplify only: the rewrite `/_edit/auth/<*>` → the Neon Auth URL (status 200), before the SPA
     catch-all, so the login cookie is first-party (ADR-0007)
   - read published documents from `GET https://admin.theedgeofthemap.com/api/sites/<site>/public/<type>`
     and render them through `window.EOTM.merge(type, docs)`; re-render on `window.EOTM.subscribe`
   - hide anything only the owner should see (edit links, draft pages) while `window.EOTM.previewing` is true,
     re-checking on the `$preview` change
   - when the site has a client router, handle `eotm:navigate` (`event.detail.path`) and call
     `preventDefault()`, or the console falls back to `pushState` plus `popstate`
   - a site on another host (Edge of the Map itself is on Railway) skips the rewrite: the editor's
    sign-in goes through the admin page and hands back an editor token (single sign-on, below)
  - if the site sends a Content-Security-Policy, allow `admin.theedgeofthemap.com` in `script-src`
     and `connect-src`

`demo/site.js` does all of the rendering half in about 100 lines.

## Hosting

- **Console files:** an Amplify app on this repo's `console` branch, app root `console`, custom
  domain `admin.theedgeofthemap.com`. Build: `npm ci && npm run build:site`; output directory
  `site`. It serves `/loader.js` and every version under `/console/<version>/console.js`.
- **Header format:** both Amplify apps are monorepos, so their custom headers must be wrapped as
  `applications: [{appRoot: <root>, customHeaders: [...]}]`. The plain `customHeaders:` form saves in the
  console but fails every later build ("Monorepo spec provided without applications key"), leaving the
  last good build live; that hid builds 3 to 13 of this app.
- **Sign-in on a site:** the site's Amplify rewrite `/_edit/auth/<*>` goes to the Lambda's `/auth/<*>`
  (`api/auth-proxy.js`), not to Neon Auth: Amplify adds `X-Forwarded-Host` and Neon Auth rejects any
  request carrying one. Both apps keep cookies in the cache key, and `_edit/**/*` is `private, no-store`.
- **A site's own account button** (Spirit Seeds): the visitor signs in or signs up through `/_edit/auth`, then `POST /api/sites/<site>/handoff` with that Neon Auth token. A member gets an editor token, as the admin page's handoff gives; anyone else gets 403 and stays a signed-in visitor. Neon Auth must list the site's address as a trusted domain, or sign-in answers `INVALID_ORIGIN` (both preview addresses did on 2026-10-03).
- **Management page:** operators (control table `operators`, migration `002`) see "Manage all sites"
  on the admin page: each site's repo, editor version (pinning replaces the SQL `UPDATE sites`), company
  details (`PROFILE_FIELDS` in `api/manage.js`), an optional photo bucket of its own, and members
  (name, email, a role changed in the row), every login, and "Add a user", which creates a Neon Auth login with a temporary
  password through `sign-up/email` (`api/manage.js`, `createLogin` in `api/lambda.js`). The user
  must replace it at first sign-in: the admin page shows only "Choose your own password" (typed twice)
  and `/api/handoff` opens no editor while a `password_change_required` row exists (control migration
  008); `/api/me/password-changed` removes it after `change-password` succeeds. The row is cleared by
  the page, not by Neon Auth, so a user calling that endpoint directly skips only their own change.
  Later changes go through "Change password" (`change-password`, other sessions revoked). Public "Create
  login" is gone: logins are added by an operator. Password-reset email still does not arrive (Neon
  Auth's shared sender, observed 2026-09-28); a custom email provider in Neon Auth is the fix.
- **Single sign-on (console 0.1.2+):** a site link on the admin page trades the admin session's Neon
  JWT for an editor token (`POST /api/handoff`, HS256, 8 hours, bound to one site) and opens the site
  with `#eotm-token=`; the loader keeps it in `localStorage` until it runs out (so every tab in that browser opens
  the editor signed in; also in `sessionStorage` for editors before 1.1.5) and strips it from the URL. Signing out
  in the editor removes both. The editor's
  sign-in button returns to `admin.theedgeofthemap.com/?handoff=<site>&return=<path>`. The signing key
  is derived from the control connection string in `api/lambda.js`, so rotating that password signs
  every editor out. An editor token cannot mint another. The site-domain sign-in above still works.
- **Headers** are set on the Amplify app (Hosting, Custom headers), because Amplify reads
  `customHttp.yml` only from the repository root, not from the `console` app root:
  `Access-Control-Allow-Origin: *` on `loader.js` and `console/**/*` only (the loader's integrity check
  needs CORS). Never on `**/*`: that overrode the API's per-site CORS, which the rewrite passes through,
  `Cache-Control: public, max-age=31536000, immutable` on `console/**/*`, and
  `Cache-Control: public, max-age=300` on `loader.js`. A header change needs a redeploy.
- **Control project:** Neon `edge-of-the-map-console` (`red-waterfall-41496692`, AWS us-east-1) with
  Neon Auth on. `NEON_AUTH_URL` is its Auth URL,
  `https://ep-calm-heart-b7brfs6g.neonauth.c-13.us-east-1.aws.neon.tech/neondb/auth`; the JWKS is that
  URL plus `/.well-known/jwks.json` (read from the Neon console). A site's proxy rewrite maps
  `/_edit/auth/<*>` to `<Auth URL>/<*>`. Neon Auth lets anyone sign up; a login edits nothing until
  `site_members` names it.
- **Deployed:** Amplify app `dr2qcyxmox1km`, branch `console`, at `https://admin.theedgeofthemap.com`
  (Porkbun CNAME `admin` to Amplify's CloudFront host, plus the ACM validation CNAME).
- **API deployed:** Lambda `eotm-console-api` (Node.js 24, handler `api/lambda.handler`, 512 MB, 20 s),
  role `eotm-console-api-role-3asduby6` with inline policy `eotm-console-ssm` (read `/eotm/*`, decrypt
  through SSM only). Function URL with auth NONE; the Amplify rewrite `/api/<*>` (200) forwards to it.
  Upload `dist/api.zip` from `npm run package:api` through the Lambda console to update it.
- **A site without its own Neon project** (Edge of the Map itself, and any site where a separate
  project is not worth it): `{"eotmCreateSite": {"site": "<slug>", "allowedOrigins": ["https://…"], "owners": []}}`
  creates database `site_<slug>` in the control project, migrates it and registers the site with
  `connection_param` `control-db:site_<slug>`, reached with the control project's credentials. No
  connection string is copied anywhere. It can be moved to its own project later by changing
  `connection_param` to an SSM name.
- **Registering a site** is also a Test-tab invoke: `{"eotmRegister": {"site": "<slug>", "allowedOrigins": ["https://…"], "connectionParam": "/eotm/sites/<slug>/database", "owners": ["<Neon Auth user id>"]}}`. The schema and pinned version come from the package. StoryShaped is registered with the preview origin; no photo bucket yet, so uploads answer 503.
- **Change requests and notifications** (`api/requests.js`, migration `004`): "Request a change"
  in the editor or on the admin page saves the request in the control project, lists it for operators
  on the management page, emails every operator login through SES, and pushes to every browser an
  operator turned notifications on in. Email needs `NOTIFY_FROM` (a verified SES sender, e.g.
  `notifications@theedgeofthemap.com`) and `ses:SendEmail` on the Lambda role; without them push
  still goes. The Web Push key pair is generated on first use and kept in `console_settings`, so
  there is nothing to provision; deleting that row signs every device out of notifications. On
  iPhone, push works only once the admin page is added to the Home Screen (iOS 16.4+).
  The app icon carries a badge counting the notifications still in the tray (`public-admin/sw.js`);
  opening the admin page clears the tray and the badge (`markRead` in `src/dashboard.js`).
  **Unverified** on a phone.
- **Tickets** (migration `009`): a request is worked like an Azure DevOps item. State New, Active,
  Resolved or Closed; an operator assigned; a comment thread. A comment, or a state change on the
  Manage page, tells the requester by email and push when "Tell" is ticked (a comment on a New
  ticket makes it Active). Requesters see their own tickets and replies under "Your requests" on the
  admin page, and can turn on push for them there (`/api/me/push`). A new ticket's push opens its
  card (`/?manage#ticket-<id>`). "Test a new-ticket alert" pushes one to your own devices, saving
  nothing. **Unverified:** email to a requester while SES is in the sandbox; it fails for any
  unverified address and is logged, the push still goes.
- **Visitors** (`api/traffic.js`, control migration `010`): the loader sends a beacon per page view
  (`POST /api/sites/<site>/hit`, its own addresses only), skipping a browser holding an editor token, so
  every site on the loader is counted with no change to the site. No cookies: a visitor is a hash of the
  day's salt, the site, the address and the browser, and each salt is deleted after a day. Members see
  it under "Visitors" on the admin page (`GET /api/sites/<site>/traffic?days=`), and operators see
  every site's under "Visitors" on its Manage page card; hits older than 400
  days are deleted. **Unverified:** that the Amplify rewrite passes the visitor's address in
  `X-Forwarded-For`; if it does not, every visitor on a day counts as one, and the fallback is the
  rewrite's own address.
- **Search and sharing:** every type whose documents are pages of their own (a `previewPath` naming
  the document) gets a "Search and sharing" group when the site's schema loads (`withSeo` in
  `schema/schema.js`): title, description, share image, hide from search. `GET /api/sites/<site>/seo`
  (public) lists the published values by path; the loader fetches it once per visit and sets the
  title, description, Open Graph and robots tags on each navigation, restoring the site's own on a page
  without them. No site change is needed. Crawlers that do not run JavaScript (link previews) still see
  only the site's HTML; that needs pages rendered at publish.
  An address the site serves with no document behind it (Spirit Seeds' coded `/connect`) gets its
  head from the schema's `seoPages` (`{ "/connect": { title, description, image } }`): pre-rendered by
  `/page` and listed by `/seo` (`pathMeta` in `api/prerender.js`); a site saved without the key
  uses the shipped one. A path that does have a document takes `seoPages` as its default: the
  page's own Search and sharing wins, field by field, then the first words under its heading.
- **Sitemap and robots.txt:** `GET /api/sites/<site>/sitemap.xml` and `/robots.txt` (public). The
  sitemap lists every published page (types with a page of their own, as `/seo` does) not marked
  hidden, with its publish date, plus the schema's `sitemap.paths`, through `sitemap.aliases`
  ("/home" to "/") and less `sitemap.exclude`; a site saved before its schema had `sitemap` uses the
  shipped one. Addresses use the asking host (`X-Forwarded-Host`) when it is one of the site's own;
  a preview host (`preview.*`, `*.amplifyapp.com`) gets a robots.txt that disallows everything. A
  schema with `robots: { "blockTraining": true }` (StoryShaped and Spirit Seeds) also names each
  AI training crawler in `TRAINING_CRAWLERS` (`schema/schema.js`) with `Disallow: /`; search and
  AI-search crawlers stay under `*`. Each
  site serves them through Amplify rewrites (200) from its own `/sitemap.xml` and `/robots.txt`, set
  in the Amplify console before the SPA catch-all, targeting the Lambda's function URL as
  `/_edit/auth` does. Amplify sends `X-Forwarded-Host` on these rewrites (verified 2026-10-12:
  `preview.spiritseedswellness.com/robots.txt` answers the preview's disallow-all). A site's production
  domain must be one of its addresses, or its robots.txt is the first address's: StoryShaped's
  first address is its Amplify preview, which closed `storyshapedstudios.com` to crawlers until its
  rules were taken off again.
- **Pre-rendered pages** (`api/prerender.js`): `GET /api/sites/<site>/page/<path>` (public) returns the
  site's own `index.html`, fetched from the asking address and revalidated by ETag, with the page's
  title, description, canonical, Open Graph tags (`og:site_name` is the site's name, set on its
  Manage page card), schema.org JSON-LD for a type the schema's `structuredData` names (StoryShaped's
  Library entries: an `Article` by Whitney Granger citing its sources, and a breadcrumb through
  `/library`; validate with Google's Rich Results Test after a deploy) and its words in a `<noscript>`: the owner's Search
  and sharing, else the page's title with the site's name, the words under its heading and its first
  photo (`/seo` gives the loader the same). A path with no page, or a database failure, gets the
  template as it is, answering 404 for a path with no page unless the schema's `sitemap` names it
  (`paths`, `exclude`, an alias) or it is `/preview`, so search engines drop unknown addresses while
  visitors still get the app. Amplify's rewrite passes the 404 through (verified 2026-10-14 on both sites). Cached at the edge for five minutes (`s-maxage=300`), served stale for a day on
  error. Spirit Seeds and StoryShaped (2026-10-12) rewrite `/` and `/<*>` here on their Amplify apps,
  after pass-through rules for their files (`/index.html`, `/assets/<*>`, their public folders and
  icons) and `/_static/<*>` to `/<*>`; a file without a rule reaches the API, which sends it to
  `/_static/` and logs a warning naming it if the site has that file (a scanner asking for one it never
  had is not logged). **A new top-level file or folder in a site's `public/`
  needs a pass-through rule.** Amplify does not serve a nested `index.html` ahead of its rewrites
  (probed 2026-10-12), refuses a regular-expression source for a rewrite to another host, and a
  `404-200` rule to another host answers 404, which is why the rules are shaped this way. Edge of the
  Map's own site has no pages in the console and is not rewritten.
- **Update all editors:** "Update all to <version>" above Sites on the Manage page moves every site
  that is behind onto the newest release (`POST /api/manage/sites/update-editors`). Each site's schema
  stays as saved; a site's own Save still reloads it.
- **Folding on the Manage page:** Monitors and each site's card fold to one line (the site's name,
  member count and editor version). Monitors opens by itself when one is down or none is connected.
  Each ticket folds to its state, title (the request's first line, there being no title field), site
  and date; a `#ticket-<id>` link from a notification opens that one.
- **Dashboard** (`src/attention.js`, drawn by `src/dashboard.js`): the Manage page opens on what needs
  attention, worst first, then a figure for each part of the page. An operator who opens the bare
  address lands here; the list of sites is `/?sites`. A home network or usage problem stays until it is
  over; a monitor that is down leaves the list once its outage is marked read, and stays in the
  Monitors figure. A list that fails to load is named, so a gap never reads as good news. Usage comes
  from the last hourly check (`GET /api/manage/usage/check`, one S3 read), not a new report. Coming
  back to the page after two minutes reads the lists again; nothing polls, so Neon can sleep.
- **Read and unread** (`api/reads.js`, control migration `014`): notifications, tickets, monitor outages
  and the API log's errors and warnings carry a count and a dot per row, kept per operator so every
  device agrees. The dot turns one row over; the bar above a list marks the ticked rows, or all in
  view. Opening a ticket reads it and its notification; a reply makes it unread again. Routine log
  lines are never counted. Log lines that say the same thing are one row, with a count that opens to
  each time it was logged; marking the row marks them all, and one more makes it unread again. Marking
  something shows at once, then everything is read again. Outages older than 30 days are not unread, unless the monitor is still down.
- **Ticket tabs:** Open holds New and Active only. Resolved and Closed tickets show only under their
  own tabs, with a count there if one is unread.
- **Monitors on the Manage page** (`api/monitors.js`): every UptimeRobot monitor with its status and
  30-day uptime. Connect it once on the Manage page by pasting UptimeRobot's **Read-Only API Key**
  (Integrations & API, Main API keys); the API checks it against UptimeRobot, keeps it in
  `console_settings` beside the Web Push keys, and never returns it. The main (full-access) key is
  refused. `UPTIMEROBOT_KEY_PARAM`, if set, names a key in SSM to use when none was pasted.
  Each monitor shows its state as icon and word, a strip of the last 30 days' uptime (green 100%,
  amber 99% or more, red below), a line of the last 24 hours' response times with a hover readout,
  and its last 20 events (down, up, paused) with UptimeRobot's reason. Verified against the live
  account 2026-09-29 for status and 30-day uptime; the daily strip, response times and events are
  **unverified** until the next deploy reads them. The list is kept five minutes, in the warm
  container and as `uptimerobot_cache` in `console_settings`, so a cold container does not call
  UptimeRobot again; when UptimeRobot fails, the last list is served and the page says how old it is.
- **Manage page kept in the browser:** the last-loaded sites, tickets and monitors (`eotm:manage` in
  localStorage, for the login that loaded them, at most a week old) are drawn as soon as the session
  is confirmed, then replaced by the API's answer. Removed on sign-out and for a login that is not an
  operator.
- **API log on the Manage page** (`api/logs.js`): this Lambda's own CloudWatch log for the last 24
  hours, newest first, errors and warnings by default, without Lambda's START/END/REPORT lines. Needs
  one grant on the execution role (`eotm-console-api-role-3asduby6`): `logs:FilterLogEvents` on
  `arn:aws:logs:us-east-1:<account id>:log-group:/aws/lambda/eotm-console-api:*`. Without it the panel
  names the missing permission.
- **Usage & cost on the Manage page** (`api/usage.js`): API requests per hour (this Lambda's
  `Invocations`), each Amplify app's `Requests`, Neon compute and storage for the billing period
  (Neon's project API, priced at the Launch rates in `usage.js`, an estimate) and AWS month to date by
  service (Cost Explorer, kept 12 hours because each call costs $0.01). File storage per bucket (each
  site's photo bucket and `PUBLISHED_BUCKET`) comes from CloudWatch's daily `BucketSizeBytes` and
  `NumberOfObjects`, priced at `S3_GB_MONTH` (S3 Standard, us-east-1; **unverified** against the bill).
  An hourly EventBridge Scheduler
  schedule, `eotm-usage-check` (`America/Denver`), invokes the function with `{"eotmUsageCheck": true}`
  and emails the saved recipients through `NOTIFY_FROM` when a threshold is passed, at most once per
  breach per six hours. Settings and alert state live in `PUBLISHED_BUCKET` under `monitor/`, never in
  Neon, so the check cannot wake a compute. The Neon key is the SSM SecureString `/eotm/neon-api-key`
  (`NEON_API_KEY_PARAM` overrides the name). Grants on the execution role: `cloudwatch:GetMetricData`,
  `amplify:ListApps`, `ce:GetCostAndUsage`, `s3:GetObject`/`s3:PutObject` on `monitor/*`, and
  `s3:ListBucket` on the bucket. Without ListBucket S3 answers a missing key with AccessDenied, which
  is how Usage failed to load on 2026-11-07 (verified from the page's error); the reader now takes
  AccessDenied as missing and logs a warning, so the grant is still owed. The
  schedule runs as role `eotm-console-scheduler`, allowed `lambda:InvokeFunction` on this function.
  A missing grant shows as "Could not read" beside that figure; the rest still shows.
  **Unverified:** UptimeRobot API v2 against a real key; tested against a fake of its documented shape.
- **Notification history** (`notifications`, control migration `013`): every ticket and home network
  notification is kept for the login it went to for 180 days, whether or not a device showed it, and
  listed on the Manage page under Notifications beside whether the home network is answering now.
  Test notifications and the usage alert's emails are not kept.
- **Home network alerts** (`api/heartbeat.js`): homelabserv's logger (netwatch) sends
  `POST /api/heartbeat` once a minute while its internet works. After three minutes of silence one
  push says contact was lost; when heartbeats return, one more gives the duration and the likely
  cause from the logger's summary. Both go to one operator's browsers only, or to their email when no
  browser takes the push. State is JSON in `PUBLISHED_BUCKET` under `monitor/home-*.json`; Neon is
  opened only to send an alert. One-time setup, in AWS (us-east-1), after the API is deployed:
  1. SSM → Parameter Store: `/eotm/home-heartbeat-token`, SecureString, a long random value; the same
     value goes in the logger's config on homelabserv. A warm container keeps the value it read, so
     change it together with a deploy.
  2. SSM → Parameter Store: `/eotm/home-alert-email`, String, the operator login to tell.
  3. Start the heartbeats and see `monitor/home-beat.json` appear.
  4. EventBridge Scheduler: a schedule `eotm-home-check`, `rate(1 minute)`, flexible window off,
     target `eotm-console-api` with `{"eotmHomeCheck": true}`, role `eotm-console-scheduler`.

  No new grant: the role already reads `/eotm/*` and writes `monitor/*`. It adds about 120 API
  requests an hour, which count towards the usage alert's threshold (500 by default).
  **Unverified:** the schedule and a real push, until set up.
- **The campfire on phones:** below 900 px the left scene fills the screen behind the admin card,
  fire centred (`dashboard.html`, `.sigils.is-left`).
- **Admin page sign-in** reads "Admin Console, Powered by Edge of the Map", since clients sign in
  there to edit their own site. It shows the site being signed in to (`?handoff=<site>`, from the
  public `boot`) and each site's `brand.logo` in the list. "Can't sign in?" offers the reset link and
  a help request (`POST /api/signin-help`, no login, five per caller per ten minutes, migration
  `005`), which reaches operators like a change request. Edge of the Map's footer links
  "Client sign-in" to `/?manage`: an operator lands on the management page, a client on their sites.
- **Uptime:** watched from outside AWS (UptimeRobot), so an AWS outage cannot silence its own alarm.
  Monitored: each site's production and preview address, `admin.theedgeofthemap.com/loader.js`, and
  `admin.theedgeofthemap.com/api/sites/storyshaped/boot` (the API and control database together).
- **Migrations apply themselves.** Uploading `api.zip` is the whole API deploy: the first time a
  container opens a project (control or a site) it applies that project's pending migrations under
  a Postgres advisory lock (`api/lambda.js`, `poolFor`). A failure is logged and retried by the next
  container. The Test-tab invoke `{"eotmMigrate": true}` still migrates every project at once.
- **Deploying the API from GitHub** (`.github/workflows/console-api.yml`): a push to `console` that
  touches what `api.zip` carries runs the tests, builds the zip, uploads it to `eotm-console-api` and
  calls StoryShaped's `boot`, so a fresh container applies any migrations. No AWS keys live in
  GitHub; it signs in through OIDC. One-time setup, in AWS (us-east-1, the Lambda's account):
  1. IAM → Identity providers → Add provider: OpenID Connect, URL
     `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
  2. IAM → Roles → Create role → Web identity: that provider, audience `sts.amazonaws.com`,
     GitHub organization `cbaumgart004`, repository `edgeOfTheMap`, branch `console`. Name it
     `eotm-console-deploy`.
  3. Give it one inline policy: `lambda:UpdateFunctionCode`, `lambda:GetFunction` and
     `lambda:GetFunctionConfiguration` (the "wait until updated" check) on
     `arn:aws:lambda:us-east-1:<account id>:function:eotm-console-api`, nothing else.
  4. GitHub → the repo → Settings → Secrets and variables → Actions → **Variables** →
     `AWS_DEPLOY_ROLE_ARN` = the role's ARN (an ARN is not a secret). Until it is set the deploy job
     is skipped and only the tests run.
  **Unverified:** the workflow has not run yet.
- **Releasing:** bump `version` in `package.json`, `npm run release`, commit `releases/`. Moving a
  customer to it is an update of their `sites` row; no customer site rebuilds.
  A release that adds a field kind needs the API redeployed **before** a schema using it is reloaded
  (Manage, save with the schema reloaded): the Lambda checks every site schema against its own
  `schema/schema.js` and answers 500 for a kind it does not know.
- **API:** one Lambda from `api/lambda.js` with a function URL, reached as
  `admin.theedgeofthemap.com/api/<*>` through an Amplify rewrite (status 200). Its settings, by name:
  `CONTROL_DATABASE_PARAM` (SSM name of the control project's connection string), `NEON_AUTH_URL`,
  `MEDIA_BUCKET`, `MEDIA_BASE_URL`, `MEDIA_REGION`. Its role needs `ssm:GetParameter` on `/eotm/*`, `kms:Decrypt` for those
  parameters, and `s3:PutObject` on the shared photo bucket (and on any site's own).
- **Published snapshots:** `PUBLISHED_BUCKET` (private, `eotm-console-published`) holds
  `published/<slug>.json`, each site's public record and published documents (`api/published.js`).
  Every public read (pages, `/public/<type>`, `/seo`, `/sitemap.xml`, `/boot`) is served from it, so
  visitors, crawlers and uptime monitors never wake a Neon compute; it is rebuilt after a publish,
  unpublish, discard, delete, release, custom-type or Manage change. Requests every minute or so kept
  the site and control projects awake and exhausted Neon's free compute on 2026-10-19. The role needs
  `s3:GetObject`, `s3:PutObject` on `published/*` and `s3:ListBucket` (so a missing snapshot reads as
  missing, not denied). Unset, public reads query Neon as before.
- **Photos:** one shared bucket, `MEDIA_BUCKET`, served through one CloudFront distribution at
  `MEDIA_BASE_URL`; each site uploads under `sites/<slug>/` (`api/handler.js`, `/uploads`). A site
  whose `media_bucket` is set uses that instead, under `pageAssets/<yyyy-mm>/` (`uploads/` before
  1.29.0). The bucket's CORS rule allows `PUT`
  from any origin (`*`): the presigned URL is the permission, and CORS cannot restrict a non-browser
  client anyway, so a new site needs no CORS change. The editor scales photos to a 1600 px long
  edge, at most 600 KB; a `wide` field 2560 px, 1.2 MB; "Sharper" 3200 px, 2.5 MB (`src/images.js`,
  `LIMITS`; SCHEMA.md, `image`). `/uploads` refuses a photo over 3 MB (`MAX_UPLOAD_BYTES`), since
  nothing the editor sends is larger. The library is the site project's `media` and `media_folders`
  tables (site migration `002_media.sql`, `api/media-pg.js`); `POST /media` takes only addresses under
  the site's own upload prefix (`pageAssets/` or `uploads/` in an own bucket). Deleting a file deletes its object through `removeObject`, which needs
  `s3:DeleteObject` on the photo buckets (**not granted yet, unverified**); without it the record goes,
  the object stays, a warning is logged, and the file is listed in control table `orphan_files`
  (migration `011`). Manage shows them under Usage, "Files left in storage": Remove retries the
  delete, Dismiss forgets the row and leaves the file. A delete that failed before `011` is only in
  the log.

## Not verified yet

- **Neon Auth through the proxy.** The sign-in paths and where the JWT appears (`src/auth.js`) are
  Better Auth's defaults and ADR-0007's reading of Neon's docs. The ADR-0007 spike must prove them
  before the first real login.
- **Postgres.** `api/repo-pg.js` and the migrations are tested against a fake that speaks their SQL,
  not against Neon. Run the migrations and the API tests against a Neon branch before the first site.
- **Marketplace fields.** The Etsy and eBay groups in `storyshaped.json` were written from memory of
  their APIs. Check them against Etsy API v3 and eBay's Inventory API before the first sync.
- **The console on real phones.** Only a DOM test has mounted it; nobody has used it on iOS Safari or
  Android Chrome yet.

## Not built yet

- **Styling a custom section.** It renders in the site's plain section style until its developer
  gives it a design; a custom collection is served by the public API but shown nowhere until the
  site's code places it.

- **Viewing and editing a site's schema on the admin page** (requested 2026-09-29). Today a schema
  change is a commit to `schema/sites/<site>.json`, an API redeploy, and a Manage save that reloads
  it. An editor must still run `checkSchema` before saving, and say which changes strand existing
  documents (a removed type or field).
- **Syncing to Etsy and eBay.** StoryShaped's stock is not console documents: it lives in the
  site's own Stock Item tables (StoryShaped ADR-0002, `backend/server/utils/stock.js`), and its
  `component` and `stockItem` types left the schema on 2026-09-29. They survive as
  `test/fixtures/inventory.json` for the tests of money, labelled photos and relations.
- **Migration of existing content**: Spirit Seeds' `content/*.json` and StoryShaped's `library.md`
  into documents (platform plan phase 0).
- **Inline editing** on the page itself (platform plan layer 1). Editing is in the sheet; the page
  shows the result live.
- **A preview link** to show an unpublished draft on another device without signing in.
