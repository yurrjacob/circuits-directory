/* The Circuits.com admin console.

   This used to be its own page behind its own login. It now lives as a tab
   inside the portal, so there is one way in for everybody and admin is simply
   something an account has. Wrapped in a function so its short names ($, esc,
   panels) cannot collide with portal.js on the same page. */
(function(){
'use strict';
const $ = id => document.getElementById(id);

/* In-page dialogs (2026-10-28). The admin used the browser's confirm() and
   prompt(). Once Chrome's "prevent this page from creating additional
   dialogs" box is ticked (it is offered after a few dialogs in a row), every
   later confirm() returns false and every prompt() returns null on the spot,
   so Deny, Suspend and Delete did nothing at all: no question, no request, no
   error (Jacob, 2026-10-28: "Deny and Suspend and Delete buttons not
   working"). These draw in the page, so nothing can switch them off.
   askConfirm resolves true or false, askText the typed text or null, and tell
   shows a message without waiting. */
function adminDialog(message, opts){
  const o = opts || {};
  return new Promise(resolve => { try{
    const wrap = document.createElement('div');
    wrap.className = 'pf-modal adm-dialog';
    wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = `<div class="pf-modal-box adm-dialog-box">
        <p class="adm-dialog-msg"></p>
        ${o.input ? '<input type="text" class="adm-dialog-in" autocomplete="off">' : ''}
        <div class="adm-dialog-acts">
          ${o.alertOnly ? '' : '<button type="button" class="btn btn-outline" data-v="no">Cancel</button>'}
          <button type="button" class="btn ${o.danger ? 'btn-danger' : 'btn-primary'}" data-v="yes"></button>
        </div></div>`;
    wrap.querySelector('.adm-dialog-msg').textContent = message;
    wrap.querySelector('[data-v="yes"]').textContent = o.okText || (o.alertOnly ? 'OK' : o.danger ? 'Yes, do it' : 'OK');
    const inp = wrap.querySelector('.adm-dialog-in');
    if(inp){ inp.value = o.value == null ? '' : String(o.value); if(o.placeholder) inp.placeholder = o.placeholder; }
    const done = v => { document.removeEventListener('keydown', onKey, true); wrap.remove(); resolve(v); };
    const yes = () => done(o.input ? (inp.value) : true);
    const no = () => done(o.input ? null : false);
    const onKey = e => { if(e.key === 'Escape'){ e.preventDefault(); no(); } else if(e.key === 'Enter' && (o.input || document.activeElement === wrap.querySelector('[data-v="yes"]'))){ e.preventDefault(); yes(); } };
    wrap.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if(b) (b.dataset.v === 'yes' ? yes : no)(); else if(e.target === wrap) no(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(wrap);
    (inp || wrap.querySelector('[data-v="yes"]')).focus();
  }catch(e){ resolve(o.input ? null : false); } });   // no page to draw on: cancel, never act
}
const askConfirm = (message, opts) => adminDialog(message, Object.assign({ danger: /delete|deny|remove|suspend|reject/i.test(message) }, opts));
const askText = (message, value) => adminDialog(message, { input: true, value });
const tell = message => { adminDialog(String(message), { alertOnly: true }); };
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let allApps = [];
let editId = null;
const panels = {
  listings: { sort:'company', limit:50 },
  banners:  { sort:'company', limit:50 },
  badges:   { sort:'company', limit:50 },
  pending:  { sort:'company', limit:50 }
};


/* Directory Admin (named Profiles Admin until 2026-10-28) and Club Admin split the rows: a
   listing whose page is a club shows only under Club Admin. */
let clubSlugs = new Set();
const isClubApp = a => !!a && clubSlugs.has(a.company_slug);
/* Parts Applications (Jacob, 2026-12-13): a Parts Keyword (is_part) is
   reviewed on its own tab and never counts as a Directory listing */
const isPartApp = a => !!a && !!a.is_part && !isClubApp(a);
const approved = () => allApps.filter(a=>a.status==='Approved' && !isClubApp(a) && !a.is_part);
const pending  = () => allApps.filter(a=>a.status==='Pending' && !isClubApp(a) && !a.is_part);
const partsApproved = () => allApps.filter(a=>a.status==='Approved' && isPartApp(a));
const partsPending  = () => allApps.filter(a=>a.status==='Pending' && isPartApp(a));
const clubApproved = () => allApps.filter(a=>a.status==='Approved' && isClubApp(a));
const clubPending  = () => allApps.filter(a=>a.status==='Pending' && isClubApp(a));
/* Renders the same way the public site does: our own mark is distinct from a
   paid Trust Badge chosen for that one keyword, and there is no other kind:
   our own team mark is not a badge and never sits on a listing. */
const badgeTag = b => !b ? 'none'
  : `<span class="lb" style="${badgeStyle(b.color)}">${esc(b.text)}</span>`;

/* A company name with its username underneath, everywhere the admin lists
   one: the name alone is ambiguous the day a second "Acme" signs up, the
   address (circuits.com/acme) never is. Rows filed without an account, the
   free Get Listed form does that, say so rather than showing nothing. */
/* One picture per profile, the same in every table of the console, Club
   Admin included (Jacob, 2026-10-30): the page's logo, else the person's own
   photo, else the first letter of the name. PICS fills as data arrives
   (accounts, listings, clubs), keyed by lowercased address and page slug. A
   row drawn before its picture arrived keeps its keys in data-pic, and
   paintPics() fills it in. */
const PICS = {};
const notePic = (key, url) => { const k = String(key || '').toLowerCase(); if(k && url && isLogoUrl(url) && !PICS[k]) PICS[k] = url; };
const picFor = (...keys) => { for(const k of keys){ const u = k && PICS[String(k).toLowerCase()]; if(u) return u; } return ''; };
const picImg = url => `<img src="${esc(url)}" alt="" loading="lazy">`;
function avatarHtml(name, keys, pic){
  const ks = (keys || []).filter(Boolean).map(k => String(k).toLowerCase());
  const url = isLogoUrl(pic) ? pic : picFor(...ks);
  const letter = esc(String(name || '?').trim().slice(0, 1).toUpperCase() || '?');
  return url ? `<span class="acc-av prof-av">${picImg(url)}</span>`
    : `<span class="acc-av prof-av"${ks.length ? ` data-pic="${esc(ks.join(' '))}"` : ''}>${letter}</span>`;
}
function paintPics(){
  document.querySelectorAll('#tab-admin [data-pic]').forEach(el => {
    const url = picFor(...el.dataset.pic.split(' '));
    if(url){ el.innerHTML = picImg(url); el.removeAttribute('data-pic'); }
  });
}
/* the name cell: picture, then the name over its second line */
const whoCell = (name, nameHtml, sub, keys, pic) =>
  `<td><span class="prof-cell">${avatarHtml(name, keys, pic)}<span>${nameHtml}${sub ? '<br>' + sub : ''}</span></span></td>`;
const coCell = (name, handle) =>
  whoCell(name, esc(name) || 'none', `<span class="cell-muted">${handle ? 'circuits.com/' + esc(handle) : 'no username yet'}</span>`, [handle]);
/* The database keeps warning points (0 clean, 70 or more jails); staff see
   the safety score, the same number flipped: 100 clean, 30 or below jailed
   (2026-12-23). ponytail: flipped only for display, the rules stay in points. */
const safe = pts => 100 - pts;
const safeLvl = pts => pts >= 70 ? 'bad' : pts >= 40 ? 'warn' : '';
/* the safety score beside every row in To Review (2026-12-22), looked up by
   user id, company slug or handle; a page nobody signed up for has none */
const BOT = new Map();
async function loadBotScores(){
  const [scores, geo] = await Promise.all([fetchBotScores(), fetchAccountGeo()]);
  BOT.clear(); for(const r of scores) BOT.set(String(r.key).toLowerCase(), r);
  GEO.clear(); for(const g of geo) GEO.set(g.user_id, g);
}
/* each account's sign-in countries (most used first) and IPs it shares with
   other accounts, by user id (2026-12-25) */
const GEO = new Map();
const geoCc = uid => ((GEO.get(uid) || {}).countries || [])[0] || '';
const geoShared = uid => (GEO.get(uid) || {}).shared || [];
function botTag(...keys){
  const r = keys.filter(Boolean).map(k => BOT.get(String(k).toLowerCase())).find(Boolean);
  if(!r) return '<span class="bot-tag none" title="Not checked yet. The nightly rescan checks it">Not checked</span>';
  if(r.score == null) return '<span class="bot-tag none" title="This account has not been scored yet. The nightly rescan scores it">Not scored</span>';
  const lvl = safeLvl(r.score) || 'ok';
  const who = r.status === 'page' ? 'Safety score for a page with no account' : 'Safety score';
  return `<span class="bot-tag ${lvl}" title="${who}: ${safe(r.score)} out of 100, 100 is clean, jail at 30 or below">Safety ${safe(r.score)}</span>`;
}
const withBot = (cell, ...keys) => cell.replace(/<\/span><\/span><\/td>$/, ' ' + botTag(...keys) + '</span></span></td>');

/* A keyword can only carry ONE live Exclusive Sponsor banner. An app conflicts
   when it wants a banner on a keyword that another APPROVED listing already
   runs a banner on (matched with the same normalization search uses). */
function bannerConflict(app){
  if(!app || !app.banner) return false;
  const k = normKw(app.keyword);
  if(!k) return false;
  return allApps.some(a => a.id!==app.id && a.banner && a.status==='Approved' && normKw(a.keyword)===k);
}

function sortRows(rows, key){
  const r = rows.slice();
  if(key==='keyword')    r.sort((a,b)=>(a.keyword||'').localeCompare(b.keyword||'') || (a.company||'').localeCompare(b.company||''));
  else if(key==='fee')   r.sort((a,b)=>appPrice(a)-appPrice(b) || (a.company||'').localeCompare(b.company||''));
  else                   r.sort((a,b)=>(a.company||'').localeCompare(b.company||'') || (a.keyword||'').localeCompare(b.keyword||''));
  return r;
}
const view = (rows, panel) => sortRows(rows, panels[panel].sort).slice(0, panels[panel].limit);

function actionsCell(l){
  return `<td class="row-actions">
    <button class="mini-btn" onclick="editListing('${l.id}')">Edit</button>
    <button class="mini-btn" onclick="editBadge('${l.id}')">Badge</button>
    <button class="mini-btn danger" onclick="removeListing('${l.id}')">Remove</button>
    <button class="mini-btn" onclick="togglePause('${l.id}')">${l.paused?'Unpause':'Pause'}</button>
    <button class="mini-btn" onclick="lockListing('${l.id}')">${l.locked_position?'Unlock':'Lock'}</button>
  </td>`;
}

/* Paid fixed placement: pin this listing to spot #N on its keyword. Staff only
   (the database reverts it for anyone else) and one company per spot per
   keyword (a unique index), so a taken spot comes back as an error here. */
async function lockListing(id){
  const l = allApps.find(a=>a.id===id); if(!l) return;
  const raw = await askText('Lock ' + l.company + ' to which spot on \u201c' + (l.keyword||'') + '\u201d?\n\nEnter a number (1 = top of the list). Leave it blank to unlock.',
    l.locked_position ? String(l.locked_position) : '');
  if(raw === null) return;
  const n = raw.trim() === '' ? null : parseInt(raw, 10);
  if(raw.trim() !== '' && !(n >= 1 && n <= 99)){ tell('Please enter a number from 1 to 99, or leave it blank to unlock.'); return; }
  const err = await updateApplication(id, { locked_position: n });
  if(err){
    tell(/duplicate|unique|23505/i.test((err.message||'') + (err.code||''))
      ? 'Spot #' + n + ' on \u201c' + (l.keyword||'') + '\u201d is already locked by another company. Unlock theirs first, or pick another spot.'
      : 'Could not save that: ' + (err.message || 'unknown error'));
    return;
  }
  await reload();
}

/* ---- badge editor (staff only) ----
   Two things live here that the public form cannot do: free text of our
   choosing, and the Circuits.com mark itself. The database is what actually
   enforces that, guard_verified_badge() refuses "Circuits.com", "Verified"
   and anything claiming a certification from ANY caller, staff included, so
   this is the convenience, not the control. */

async function editBadge(id){
  const l = allApps.find(a => a.id === id);
  if(!l) return;
  const cur = l.badge && l.badge.text ? l.badge.text : '';
  const answer = await askText(
    'Badge for ' + l.company + (l.keyword ? ' / ' + l.keyword : '') + '\n\n'
    + 'Type a label, or leave it blank to remove the badge.\n\n'
    + 'A Trust Badge is a paid label for this one keyword. Anything claiming a\n'
    + 'certification (ISO, Certified, Approved…) will be refused, and so will\n'
    + '"Circuits.com". Our mark belongs to the account, not to a listing.',
    cur);
  if(answer === null) return;

  const text = answer.trim();
  let badge = null;
  if(text){
    const color = await askText('Badge color (hex)', (l.badge && l.badge.color) || '#c9a227');
    if(color === null) return;
    badge = { text: text.slice(0, 18), color: /^#[0-9a-f]{6}$/i.test(color.trim()) ? color.trim() : '#c9a227' };
  }
  const err = await updateApplication(id, { badge });
  if(err){
    // the database refuses misleading badges even from staff-facing code paths
    tell('Could not set that badge:\n\n' + (err.message || err));
    return;
  }
  await reload();
}

/* the four numbers follow the side the switch is on (2026-10-19) */
let adminMode = 'profiles', adminClub = false;
function renderStats(){
  if(!$('s-listings')) return;   // the four number cards left the admin (2026-12-21)
  const club = adminClub;
  const ap = club ? clubApproved() : approved();
  $('s-listings').textContent  = ap.length;
  $('s-companies').textContent = club ? allClubs.length : new Set(ap.map(a=>a.company)).size;
  $('s-sponsored').textContent = ap.filter(a=>a.banner).length;
  $('s-pending').textContent   = club ? clubPending().length + allClubs.filter(c => c.club_status === 'Pending').length : pending().length;
  const lbl = (id, t) => { const e = $(id); if(e) e.textContent = t; };
  lbl('s-listings-l', club ? 'Club Keywords' : 'Keyword Listings');
  lbl('s-companies-l', club ? 'Club Pages' : 'Companies');
  lbl('s-sponsored-l', 'Sponsored Banners');
  lbl('s-pending-l', club ? 'Waiting For Approval' : 'Pending Applications');
}

function renderListings(){
  if(!$('listings-body')) return;
  const rows = view(approved(), 'listings');
  $('listings-body').innerHTML = rows.map(l=>`
    <tr class="${l.paused?'row-paused':''}">
      ${coCell(l.company, l.company_handle)}
      <td class="kw">${esc(l.keyword)||'none'}</td>
      <td>${esc(appPriceLabel(l))}</td>
      <td>${l.banner ? '<span class="badge sponsored">Yes</span>' : 'No'}</td>
      <td>${badgeTag(l.badge)}</td>
      <td>${l.locked_position ? '<span class="badge sponsored">#' + l.locked_position + '</span>' : 'no'}</td>
      ${actionsCell(l)}
    </tr>`).join('');
  $('listings-empty').style.display = approved().length ? 'none' : 'block';
}

function renderBanners(){
  if(!$('banners-body')) return;
  const rows = view(approved().filter(a=>a.banner), 'banners');
  $('banners-body').innerHTML = rows.map(l=>`
    <tr class="${l.paused?'row-paused':''}">
      ${coCell(l.company, l.company_handle)}<td class="kw">${esc(l.keyword)||'none'}</td>
      <td>${esc(appPriceLabel(l))}</td>${actionsCell(l)}
    </tr>`).join('');
  $('banners-empty').style.display = approved().filter(a=>a.banner).length ? 'none' : 'block';
}

function renderBadges(){
  if(!$('badges-body')) return;
  const rows = view(approved().filter(a=>a.badge), 'badges');
  $('badges-body').innerHTML = rows.map(l=>`
    <tr class="${l.paused?'row-paused':''}">
      ${coCell(l.company, l.company_handle)}<td class="kw">${esc(l.keyword)||'none'}</td>
      <td>${esc(appPriceLabel(l))}</td><td>${badgeTag(l.badge)}</td>${actionsCell(l)}
    </tr>`).join('');
  $('badges-empty').style.display = approved().filter(a=>a.badge).length ? 'none' : 'block';
}

/* New Listings (Jacob, 2026-12-21): what is waiting, one card per company,
   instead of the framed spreadsheet of every listing ever filed. Each keyword
   has its own tick and cross; Approve all and Deny all act on the whole card.
   Buttons carry data-rq, so nothing here needs a window export. The full
   sheet is still at /applications, linked from Directory, Listings. */
/* New listings vs Keywords (2026-12-23): a company with no live keyword yet
   is a new listing; one already live asking for more is under Keywords. */
const liveCos = () => new Set(approved().filter(a => !a.is_part && !isClubApp(a)).map(a => a.company_slug));
const pendingNew = () => { const live = liveCos(); return pending().filter(a => !live.has(a.company_slug)); };
const pendingMore = () => { const live = liveCos(); return pending().filter(a => live.has(a.company_slug)); };
function renderPending(){
  for(const [box, rows, hint, empty] of [['rq-list', pendingNew(), 'rq-hint', 'rq-empty'], ['rk-list', pendingMore(), 'rk-hint', 'rk-empty']]){
    const n = renderQueue($(box), rows, false);
    if($(empty)) $(empty).style.display = n ? 'none' : 'block';
    const h = $(hint); if(h) h.textContent = n ? rows.length + ' keyword' + (rows.length === 1 ? '' : 's') + ' from ' + n + ' compan' + (n === 1 ? 'y' : 'ies') + ', oldest first' : 'Nothing waiting';
  }
}
/* the card queue New listings and Parts share: one card per company, oldest
   first. Returns the number of cards. */
function renderQueue(box, rows, parts){
  if(!box) return 0;
  const cards = [...groupBy(rows, p => p.company_slug || p.company).values()].sort((x, y) => String(x[0].created_at).localeCompare(String(y[0].created_at)));
  box.innerHTML = cards.map(list => {
    const p = list[0], name = p.company || p.company_slug || 'No name';
    const link = p.company_handle ? `<a href="/${esc(p.company_handle)}" target="_blank" rel="noopener">circuits.com/${esc(p.company_handle)}</a>` : '';
    const pic = isLogoUrl(p.logo) ? `<img src="${esc(p.logo)}" alt="">` : esc(name.trim().slice(0, 1).toUpperCase());
    const chips = list.map(k => {
      const conflict = !parts && bannerConflict(k);
      const label = parts ? `<a class="part-no" href="/parts?q=${encodeURIComponent(k.keyword || '')}" target="_blank" rel="noopener" title="See who else lists it">${esc(k.keyword || 'none')}</a>` : esc(k.keyword || 'none');
      return `<span class="rq-kw${conflict ? ' warn' : ''}"${conflict ? ' title="This keyword already has a live sponsor banner"' : ''}>${label}${k.banner ? ' <i>banner</i>' : ''}${k.badge ? ' <i>badge</i>' : ''}
        <button type="button" class="rq-no" data-rq="no" data-id="${esc(k.id)}" aria-label="Deny ${esc(k.keyword)}">&#10005;</button></span>`;
    }).join('');
    const ids = list.map(k => k.id).join(',');
    return `<div class="rq-card">
      <span class="acc-av">${pic}</span>
      <div class="rq-main"><div class="rq-who"><b>${esc(name)}</b>${link}<span class="cell-muted">${esc(p.email || '')}</span>${botTag(p.company_slug, p.company_handle)}${sanctionHit(p) ? `<span class="sanc-flag" title="${esc('Terms section 7a: ' + sanctionHit(p) + '. Confirm the company is not in a sanctioned country or on a U.S. restricted-party list before approving.')}">Check sanctions</span>` : ''}</div>
        <div class="rq-kws">${chips}</div></div>
      <div class="rq-acts"><button type="button" class="mini-btn green" data-rq="yes-all" data-ids="${esc(ids)}" title="Puts every ${parts ? 'part' : 'keyword'} shown live. Remove one first with its &#10005;">Approve</button>
        <button type="button" class="mini-btn danger" data-rq="no-all" data-ids="${esc(ids)}">Deny all</button></div>
    </div>`;
  }).join('');
  if(!box.dataset.wired){
    box.dataset.wired = '1';
    box.addEventListener('click', async e => {
      const b = e.target.closest('[data-rq]'); if(!b || deciding) return;
      const act = b.dataset.rq, ids = act.endsWith('-all') ? b.dataset.ids.split(',') : [b.dataset.id];
      if(act === 'no') return rejectApp(ids[0]);
      if(act === 'yes-all'){
        deciding = true; b.disabled = true;
        try{
          for(const id of ids){
            const app = allApps.find(x => x.id === id); if(!app || bannerConflict(app)) continue;
            const err = await updateAppStatus(id, 'Approved'); if(err){ tell(bannerError(err)); break; }
            notifyDecision(id, '');
          }
        } finally { deciding = false; }
        return reload();
      }
      if(act === 'no-all'){
        const reason = await askText('Deny all ' + ids.length + ' of these?\n\nWhy? This is sent to the company. Leave it blank to send the plain notice.', '');
        if(reason === null) return;
        deciding = true; b.disabled = true;
        try{ for(const id of ids){ const err = await updateAppStatus(id, 'Denied'); if(err){ tell(err); break; } notifyDecision(id, reason.trim()); } }
        finally { deciding = false; }
        return reload();
      }
    });
  }
  return cards.length;
}

/* Ideas: the free-text "Have Any Ideas?" box on the Get Listed form, one row
   per submission that filled it in, newest first. Lived on the Website
   Applications sheet until 2026-09-01; it is read here, edited nowhere.

   Two things in that column are not ideas. The Get Listed form writes its own
   note, "[Locked position #3 requested for: ...]", at the top of the same
   field for staff to read when approving; that is a request, not something
   the applicant said, so it comes off. And one submit files one application
   row per keyword, every row carrying the same text, so a five-keyword
   applicant showed up five times: one row per idea per company here. */
const ideaText = m => String(m || '').replace(/^\s*(\[[^\]]*\]\s*)+/, '').trim();
function renderIdeas(){
  const seen = new Set();
  const rows = allApps.filter(a => !isClubApp(a)).map(a => Object.assign({}, a, { idea: ideaText(a.message) }))
    .filter(a => a.idea)
    .sort((a,b) => (b.created_at||'').localeCompare(a.created_at||''))
    .filter(a => {
      const key = (a.company_slug || a.email || a.company || '') + '\n' + a.idea;
      if(seen.has(key)) return false;
      seen.add(key); return true;
    });
  $('ideas-body').innerHTML = rows.map(a=>`
    <tr>
      <td class="cell-muted nowrap">${a.created_at ? new Date(a.created_at).toLocaleDateString() : ''}</td>
      ${coCell(a.company, a.company_handle)}
      <td class="cell-muted">${esc(a.contact)||''}${a.email?'<br><span class="cell-muted">'+esc(a.email)+'</span>':''}</td>
      <td class="idea-text">${esc(a.idea)}</td>
    </tr>`).join('');
  $('ideas-empty').style.display = rows.length ? 'none' : 'block';
}

function renderAll(){ renderStats(); renderListings(); renderBanners(); renderBadges(); renderDirListings(); renderDirParts(); renderPending(); renderIdeas(); renderClubKeywords(); renderClubUpgrades(); renderParts(); }

/* ---- Parts Applications (Jacob, 2026-12-13) ----
   Part numbers waiting for approval, as cards like New listings (2026-12-21).
   Live parts are managed in Directory, Parts. */
function renderParts(){
  const box = $('pa-list'); if(!box) return;
  const pend = partsPending(), n = renderQueue(box, pend, true);
  $('pa-empty').style.display = n ? 'none' : 'block';
  $('pa-hint').textContent = n ? pend.length + ' part number' + (pend.length === 1 ? '' : 's') + ' from ' + n + ' compan' + (n === 1 ? 'y' : 'ies') + ', oldest first' : 'Nothing waiting';
}

/* ---- Club Admin (Jacob, 2026-10-19: "a separate club admin ... so we can
   test everything including club keywords, badges, upgrades") ---- */
const clubName = slug => (allClubs.find(c => c.slug === slug) || {}).name || slug;
const clubHandle = slug => (allClubs.find(c => c.slug === slug) || {}).handle || '';
const clubCell = l => coCell(clubName(l.company_slug), clubHandle(l.company_slug) || l.company_handle);
const lockCell = l => `<td>${l.locked_position ? '<span class="badge sponsored">#' + l.locked_position + '</span>' : 'no'}</td>`;
const extrasRow = l => `<tr class="${l.paused ? 'row-paused' : ''}">${clubCell(l)}<td class="kw">${esc(l.keyword) || 'none'}</td>
      <td>${l.banner ? '<span class="badge sponsored">Yes</span>' : 'No'}</td><td>${badgeTag(l.badge)}</td>${lockCell(l)}${actionsCell(l)}</tr>`;
function renderClubKeywords(){
  const pb = $('ck-pending-body'), lb = $('ck-live-body'); if(!pb) return;
  const pend = clubPending(), live = sortRows(clubApproved(), 'company');
  pb.innerHTML = pend.map(p => `<tr class="row-waiting">${withBot(clubCell(p), p.company_slug)}<td class="kw">${esc(p.keyword) || 'none'}</td>
      <td class="cell-muted">${esc(p.email) || 'none'}</td><td class="cell-muted">${p.created_at ? new Date(p.created_at).toLocaleDateString() : ''}</td>
      <td class="row-actions"><button class="mini-btn green" onclick="approveApp('${p.id}')">Approve</button>
        <button class="mini-btn danger" onclick="rejectApp('${p.id}')">Reject</button></td></tr>`).join('');
  /* ALVEXIS AI Challenge badge requests (2026-12-26) wait here too */
  const asks = allClubs.filter(c => c.program && !c.program_ok);
  pb.innerHTML += asks.map(c => `<tr class="row-waiting">${withBot(coCell(c.name, c.handle), c.slug)}<td class="kw"><span class="prog-badge">${esc((PROGRAMS[c.program] || {}).badge || c.program)}</span> badge request</td>
      <td class="cell-muted">${esc(c.email) || 'none'}</td><td class="cell-muted">${c.club_status === 'Approved' ? 'project live' : 'project ' + esc(c.club_status || 'Pending')}</td>
      <td class="row-actions"><button class="mini-btn green" onclick="setProgramUI('${esc(c.slug)}', true)">Approve</button>
        <button class="mini-btn danger" onclick="setProgramUI('${esc(c.slug)}', false)">Reject</button></td></tr>`).join('');
  $('ck-pending-empty').style.display = pend.length + asks.length ? 'none' : 'block';
  if(lb){ lb.innerHTML = live.map(extrasRow).join(''); $('ck-live-empty').style.display = live.length ? 'none' : 'block'; }
  $('ck-hint').textContent = pend.length + asks.length ? [pend.length ? pend.length + (pend.length === 1 ? ' project keyword' : ' project keywords') : '', asks.length ? asks.length + (asks.length === 1 ? ' badge request' : ' badge requests') : ''].filter(Boolean).join(' and ') + ' waiting for approval' : 'Nothing waiting';
}
/* Project badges (Jacob, 2026-12-18): one row per project, the badge its
   page shows beside the title. Text typed by staff; Gold, Silver and Bronze
   first, then nine colours across the spectrum. Save Badge and Remove Badge
   write companies.club_badge; only staff can (guard_talent_staff_fields). */
const BADGE_COLORS = [['Gold', '#b8860b'], ['Silver', '#8a9199'], ['Bronze', '#a0522d'],
  ['Red', '#c5221f'], ['Orange', '#b45309'], ['Lime', '#4d7c0f'], ['Green', '#15803d'], ['Teal', '#0f766e'],
  ['Blue', '#1d4ed8'], ['Indigo', '#4338ca'], ['Purple', '#7e22ce'], ['Pink', '#be185d']];
function projectBadgeRow(c){
  const s = esc(c.slug), b = c.club_badge || {};
  const color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color.toLowerCase() : BADGE_COLORS[0][1];
  const text = (b.text || '').trim();
  return `<tr>
      ${whoCell(c.name, `<a href="/${esc(c.handle || c.slug)}" target="_blank" rel="noopener"><b>${esc(c.name)}</b></a>`, `<span class="cell-muted">${esc(c.college_name || '')}</span>`, [c.handle, c.slug], c.logo)}
      <td class="pbadge-cell"><input type="text" class="adm-cell-in" id="pjb-t-${s}" value="${esc(text)}" placeholder="Badge text, e.g. 1st Place" maxlength="40" aria-label="Badge text for ${esc(c.name)}" oninput="projectBadgePreview('${s}')">
        <div class="pbadge-swatches" role="radiogroup" aria-label="Badge colour for ${esc(c.name)}">${BADGE_COLORS.map(([n, hex]) =>
          `<button type="button" class="pbadge-sw${hex === color ? ' on' : ''}" style="background:${hex}" title="${n}" aria-label="${n}" aria-checked="${hex === color}" role="radio" data-hex="${hex}" onclick="pickProjectBadgeColor('${s}', '${hex}')"></button>`).join('')}</div>
        <input type="hidden" id="pjb-c-${s}" value="${esc(color)}"></td>
      <td><span class="pf-club-badge pbadge-prev" id="pjb-p-${s}" style="background:${esc(color)}"${text ? '' : ' hidden'}>${esc(text)}</span>${text ? '' : `<span class="cell-muted" id="pjb-none-${s}">No badge</span>`}</td>
      <td>${c.club_status === 'Approved' ? 'Live' : esc(c.club_status || 'Pending')}</td>
      <td class="row-actions"><button class="mini-btn green" onclick="saveProjectBadgeUI('${s}')">Save Badge</button>
        <button class="mini-btn" onclick="removeProjectBadgeUI('${s}')"${text ? '' : ' disabled'}>Remove Badge</button>
        <button class="mini-btn" onclick="setProgramUI('${s}', ${c.program_ok ? 'false' : 'true'})">${c.program_ok ? 'Remove' : 'Add'} ALVEXIS badge</button></td></tr>`;
}
function projectBadgePreview(slug){
  const t = document.getElementById('pjb-t-' + slug), c = document.getElementById('pjb-c-' + slug), pv = document.getElementById('pjb-p-' + slug), none = document.getElementById('pjb-none-' + slug);
  if(!t || !c || !pv) return;
  const text = t.value.trim();
  pv.textContent = text; pv.style.background = c.value; pv.hidden = !text;
  if(none) none.hidden = !!text;
}
function pickProjectBadgeColor(slug, hex){
  const c = document.getElementById('pjb-c-' + slug); if(!c) return;
  c.value = hex;
  const row = c.closest('td');
  row.querySelectorAll('.pbadge-sw').forEach(b => { const on = b.dataset.hex === hex; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  projectBadgePreview(slug);
}
/* the ALVEXIS AI Challenge badge: approve a request, add it outright, or
   take it off (the project leaves the showcase) */
async function setProgramUI(slug, on){
  const err = await updateClubPeople(slug, on ? { program: 'alvexis', program_ok: true } : { program: null, program_ok: false });
  if(err){ tell('Could not save: ' + err); return; }
  if(typeof toast === 'function') toast(on ? 'ALVEXIS AI Challenge badge added.' : 'ALVEXIS AI Challenge badge removed.', true);
  await reloadClubs();
}
async function saveProjectBadgeUI(slug){
  const c = allClubs.find(x => x.slug === slug); if(!c) return;
  const t = document.getElementById('pjb-t-' + slug), col = document.getElementById('pjb-c-' + slug);
  const text = t ? t.value.trim() : '';
  if(!text){ tell('Type the badge text first, or use Remove Badge.'); if(t) t.focus(); return; }
  const color = col && BADGE_COLORS.some(([, h]) => h === col.value) ? col.value : BADGE_COLORS[0][1];
  const err = await updateClubPeople(slug, { club_badge: { text, color } });
  if(err){ tell('Could not save: ' + err); return; }
  if(typeof toast === 'function') toast('Badge saved on ' + c.name + '.', true);
  await reloadClubs();
}
async function removeProjectBadgeUI(slug){
  const c = allClubs.find(x => x.slug === slug); if(!c) return;
  if(!await askConfirm('Remove the badge from ' + c.name + '?')) return;
  const err = await updateClubPeople(slug, { club_badge: null });
  if(err){ tell('Could not remove: ' + err); return; }
  if(typeof toast === 'function') toast('Badge removed from ' + c.name + '.', true);
  await reloadClubs();
}
function renderClubUpgrades(){
  const rb = $('cu-req-body'), lb = $('cu-live-body'); if(!rb) return;
  const bb = $('pjb-body');
  if(bb){
    bb.innerHTML = allClubs.map(projectBadgeRow).join('');
    $('pjb-empty').style.display = allClubs.length ? 'none' : 'block';
  }
  const reqs = openUpgrades.filter(r => clubSlugs.has(r.company_slug));
  rb.innerHTML = reqs.map(upgradeRow).join('');
  $('cu-req-empty').style.display = reqs.length ? 'none' : 'block';
  if(lb){ const live = sortRows(clubApproved().filter(l => l.banner || l.badge || l.locked_position), 'company');
    lb.innerHTML = live.map(extrasRow).join(''); $('cu-live-empty').style.display = live.length ? 'none' : 'block'; }
}
/* ---- Club Admin, Members & Officers (Jacob, 2026-10-28) ----
   Waiting and live, like Club Keywords. Only staff can approve, deny or set a
   badge (the database keeps an owner's hands off all three). A badge starts
   as the club's name for a member and the officer's title for an officer. */
let clubEmails = {};
const PERSON_LIST = { members: 'Team Member' };   // officers removed 2026-11-27
function clubPeopleRows(){
  const rows = [];
  for(const c of allClubs) for(const list of ['members'])
    for(const p of (Array.isArray(c[list]) ? c[list] : []))
      if(p && p.id && (p.name || p.handle)) rows.push({ c, list, p, key: c.slug + '|' + list + '|' + p.id });
  return rows;
}
function personBadgeDefault(r){ return r.c.name || 'Team Member'; }
function personRow(r, pending){
  /* no Badge column (Jacob, 2026-12-18): a project's badge is set once, on
     Badges & Upgrades; a badge already saved on a person stays as it is */
  const p = r.p, k = esc(r.key);
  return `<tr class="${pending ? 'row-waiting' : ''}">
      <td><a href="/${esc(r.c.handle || r.c.slug)}" target="_blank" rel="noopener">${esc(r.c.name)}</a><br><span class="cell-muted">${esc(r.c.college_name || '')}</span>${pending ? ' ' + botTag(r.c.slug, r.c.handle) : ''}</td>
      ${whoCell(p.name || p.handle, '<b>' + esc(p.name || p.handle) + '</b>', '', [p.handle])}
      <td>${esc(p.role || 'Team Member')}</td>
      <td class="cell-muted">${clubEmails[r.c.slug + ':' + p.id] ? `<a href="mailto:${esc(clubEmails[r.c.slug + ':' + p.id])}">${esc(clubEmails[r.c.slug + ':' + p.id])}</a>` : 'none'}</td>
      <td>${p.confirmed ? '<b>Yes</b>' : p.handle && p.confirmed === false ? '<span class="cell-muted">Invite sent</span>' : '<span class="cell-muted">Added by owner</span>'}</td>
      <td class="row-actions"><button class="mini-btn danger" onclick="removePersonUI('${k}')">Remove</button></td></tr>`;
}
/* no approval for team members (Jacob, 2026-12-26): the panel went; the
   emails still load for each project's Team members table */
async function renderClubPeople(){
  try{ clubEmails = await fetchClubEmails(allClubs.map(c => c.slug)); }catch(e){ clubEmails = {}; }
  const body = $('cp-body'), pend = $('cp-pending-body'); if(!pend) return;
  const rows = clubPeopleRows();
  const waiting = rows.filter(r => r.p.status === 'Pending' || r.p.status === 'Denied');
  const live = rows.filter(r => !r.p.status || r.p.status === 'Approved');
  waiting.sort((a, b) => (a.p.status === 'Denied') - (b.p.status === 'Denied'));
  pend.innerHTML = waiting.map(r => personRow(r, true)).join('');
  if(body){ body.innerHTML = live.map(r => personRow(r, false)).join(''); $('cp-empty').style.display = live.length ? 'none' : 'block'; }
  $('cp-pending-empty').style.display = waiting.length ? 'none' : 'block';
  const n = waiting.filter(r => r.p.status === 'Pending').length;
  $('cp-hint').textContent = n ? `${n} ${n === 1 ? 'person' : 'people'} waiting for approval` : 'Nothing waiting';
}
/* one change to one person, written back as the club's whole list */
async function changePerson(key, fn, done){
  const [slug, list, id] = String(key).split('|');
  const c = allClubs.find(x => x.slug === slug);
  if(!c || !PERSON_LIST[list]){ tell('That project is no longer on the list. Reload and try again.'); return; }
  const arr = (Array.isArray(c[list]) ? c[list] : []).map(x => Object.assign({}, x));
  const i = arr.findIndex(x => x && x.id === id); if(i < 0){ tell('That person is no longer on the list. Reload and try again.'); return; }
  const next = fn(arr[i], arr, i);
  if(next === false) return;
  const err = await updateClubPeople(slug, { [list]: arr.filter(Boolean) });
  if(err){ tell('Could not save: ' + err); return; }
  if(done && typeof toast === 'function') toast(done, true);
  await reloadClubs();
}
async function approvePersonUI(key){
  await changePerson(key, p => { p.status = 'Approved'; }, 'Approved. Their badge is on their profile.');
}
async function denyPersonUI(key){
  const [slug, list, id] = String(key).split('|');
  const c = allClubs.find(x => x.slug === slug); if(!c) return;
  const p = (c[list] || []).find(x => x && x.id === id); if(!p) return;
  if(!await askConfirm('Deny ' + (p.name || p.handle) + ' on ' + c.name + '? They stay on the club\'s list but carry no badge.')) return;
  await changePerson(key, q => { q.status = 'Denied'; }, 'Denied.');
}
async function removePersonUI(key){
  const [slug, list, id] = String(key).split('|');
  const c = allClubs.find(x => x.slug === slug); if(!c) return;
  const p = (c[list] || []).find(x => x && x.id === id); if(!p) return;
  if(!await askConfirm('Remove ' + (p.name || p.handle) + ' from ' + c.name + '? They come off the club page and lose the badge.')) return;
  await changePerson(key, (q, arr, i) => { arr[i] = null; }, 'Removed.');
}
/* ---- Club Admin, Club Applications (Jacob, 2026-10-28) ----
   Website Applications for clubs: pending, then approved (denied ones wait
   with the pending). The Club Badge starts as the club's name; staff set
   its text and colour, and the club page shows it. */
function clubAppRow(c, pending){
  const s = esc(c.slug), b = c.club_badge || {};
  const color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#3f6300';
  const text = (b.text || '').trim();   // no pre-filled badge text (2026-11-23 list)
  const cell = (f, v, type) => `<td><input class="adm-cell-in" type="${type || 'text'}" id="ca-${f}-${s}" value="${esc(v || '')}" aria-label="${f}"></td>`;
  return `<tr class="${pending ? 'row-waiting' : ''}">
      ${whoCell(c.name, `<input class="adm-cell-in" type="text" id="ca-name-${s}" value="${esc(c.name || '')}" aria-label="Project title"><br><input class="adm-cell-in" type="text" id="ca-college_name-${s}" value="${esc(c.college_name || '')}" placeholder="Organization or university" aria-label="Organization"> <a href="/${esc(c.handle || c.slug)}" target="_blank" rel="noopener">open</a>${pending ? ' ' + botTag(c.slug, c.handle) : ''}`, '', [c.handle, c.slug], c.logo)}
      <td><a class="web-link" href="/${esc(c.handle || c.slug)}" target="_blank" rel="noopener">circuits.com/${esc(c.handle || c.slug)}</a></td>
      ${cell('contact', c.contact)}${cell('email', c.email, 'email')}${cell('phone', c.phone)}${cell('website', c.website)}
      <td class="cell-muted">${new Date(c.created_at).toLocaleDateString()}</td>
      <td><span class="adm-badge-edit"><input type="text" id="cb-t-${s}" value="${esc(text)}" placeholder="Badge text" maxlength="40" aria-label="Project badge text" oninput="badgePreview(this)"><input type="color" id="cb-c-${s}" value="${esc(color)}" aria-label="Project badge colour" oninput="badgePreview(this)"></span>
        <span class="adm-badge-prev" style="color:${esc(color)}">${esc(text)}</span></td>
      <td>${c.suspended_at ? '<b>Suspended</b>' : c.club_status === 'Pending' ? '<b>Pending</b>' : esc(c.club_status || 'Pending')}</td>
      <td class="row-actions">
        ${c.club_status !== 'Approved' ? `<button class="mini-btn green" onclick="approveClubAppUI('${s}')">Approve</button>` : ''}
        ${c.club_status !== 'Denied' ? `<button class="mini-btn" onclick="setClubStatusUI('${s}', 'Denied')">Deny</button>` : ''}
        <button class="mini-btn green" onclick="saveClubAppUI('${s}')">Save Badge</button>
        <button class="mini-btn danger" onclick="deleteCompanyUI('${s}')">Delete</button></td></tr>`;
}
function renderClubApps(){
  const pend = $('ca-pending-body'), body = $('ca-body'); if(!pend) return;
  const waiting = allClubs.filter(c => c.club_status !== 'Approved'), live = allClubs.filter(c => c.club_status === 'Approved');
  pend.innerHTML = waiting.map(c => clubAppRow(c, true)).join('');
  if(body){ body.innerHTML = live.map(c => clubAppRow(c, false)).join(''); $('ca-empty').style.display = live.length ? 'none' : 'block'; }
  $('ca-pending-empty').style.display = waiting.length ? 'none' : 'block';
  const n = allClubs.filter(c => c.club_status === 'Pending').length;
  $('ca-hint').textContent = n ? `${n} project application${n === 1 ? '' : 's'} waiting` : 'Nothing waiting. Live projects are in Directory, Projects';
}
/* the row as staff left it: contact details and the Club Badge */
function clubAppFields(slug){
  const v = f => { const i = document.getElementById(`ca-${f}-${slug}`); return i ? i.value.trim() : null; };
  const t = document.getElementById('cb-t-' + slug), c = document.getElementById('cb-c-' + slug);
  const fields = {};
  for(const f of ['contact', 'email', 'phone', 'website']){ const x = v(f); if(x !== null) fields[f] = x || null; }
  /* every prefilled field can be changed, title and organization too (2026-11-23 list) */
  { const nm = v('name'); if(nm) fields.name = nm; const cn = v('college_name'); if(cn !== null) fields.college_name = cn || null; }
  if(fields.email && !isValidEmail(fields.email)) return { error: '"' + fields.email + '" is not an email address.' };
  if(t){ const text = t.value.trim(); fields.club_badge = text ? { text, color: c && /^#[0-9a-f]{6}$/i.test(c.value) ? c.value : '#3f6300' } : null; }
  return { fields };
}
async function saveClubAppUI(slug){
  const c = allClubs.find(x => x.slug === slug); if(!c) return;
  const r = clubAppFields(slug); if(r.error){ tell(r.error); return; }
  const err = await updateClubPeople(slug, r.fields);
  if(err){ tell('Could not save: ' + err); return; }
  if(typeof toast === 'function') toast((r.fields.name || c.name) + ' saved.', true);
  await reloadClubs();
}
async function approveClubAppUI(slug){
  const c = allClubs.find(x => x.slug === slug); if(!c) return;
  const r = clubAppFields(slug); if(r.error){ tell(r.error); return; }
  const err = await updateClubPeople(slug, r.fields);
  if(err){ tell('Could not save: ' + err); return; }
  await setClubStatusUI(slug, 'Approved');
}

let allProjects = [];
async function reloadClubProjects(){
  const body = $('cj-body');
  allProjects = await fetchAllProjects(allClubs.map(c => c.slug));
  renderDirProjects();
  if(!body) return;
  body.innerHTML = allProjects.map(p => {
    const team = (Array.isArray(p.team) ? p.team : []).filter(t => t && (t.name || t.handle)).length;
    /* Project Name, Club Name, College or University Name, # of Products
       Listed (Jacob, 2026-10-28): the products are the Project Parts rows */
    const club = allClubs.find(c => c.slug === p.company_slug) || {};
    const parts = (Array.isArray(p.parts) ? p.parts : []).filter(x => x && (x.name || '').trim()).length;
    return `<tr class="${p.published === false ? 'row-paused' : ''}">
      ${whoCell(p.title, `<a href="/${esc(clubHandle(p.company_slug) || p.company_slug)}#project-${esc(String(p.id))}" target="_blank" rel="noopener"><b>${esc(p.title)}</b></a>${p.year ? ` <span class="cell-muted">${esc(p.year)}</span>` : ''}`, `<span class="cell-muted">${team} on the team</span>`, [], p.cover_url)}
      <td>${esc(clubName(p.company_slug))}</td><td>${esc(club.college_name || 'none')}</td>
      <td><b>${parts}</b></td>
      <td>${p.published === false ? 'Hidden' : 'Shown'}</td>
      <td class="row-actions"><button class="mini-btn" onclick="toggleProjectUI('${esc(String(p.id))}')">${p.published === false ? 'Show' : 'Hide'}</button>
        <button class="mini-btn danger" onclick="deleteProjectUI('${esc(String(p.id))}')">Delete</button></td></tr>`; }).join('');
  $('cj-empty').style.display = allProjects.length ? 'none' : 'block';
  /* # of Parts Listed on the Projects tab: every Project Parts row across a page's showcase */
  document.querySelectorAll('[data-parts-for]').forEach(td => {
    td.textContent = String(allProjects.filter(p => p.company_slug === td.dataset.partsFor)
      .reduce((n, p) => n + (Array.isArray(p.parts) ? p.parts : []).filter(x => x && (x.name || '').trim()).length, 0));
  });
}
/* the badge beside the inputs follows what is typed, before Save (2026-11-23 list: it looked like Save did nothing) */
function badgePreview(inp){
  const wrap = inp.closest('td'); if(!wrap) return;
  const t = wrap.querySelector('input[type=text]'), c = wrap.querySelector('input[type=color]'), prev = wrap.querySelector('.adm-badge-prev');
  if(!prev) return;
  prev.textContent = t ? (t.value.trim() || ('fallback' in t.dataset ? t.placeholder : '')) : '';
  if(c) prev.style.color = c.value;
}
async function toggleProjectUI(id){
  const p = allProjects.find(x => String(x.id) === id); if(!p) return;
  const err = await setProjectPublished(p.id, p.published === false);
  if(err){ tell('Could not do that: ' + err); return; }
  await reloadClubProjects();
}
async function deleteProjectUI(id){
  const p = allProjects.find(x => String(x.id) === id); if(!p) return;
  if(!await askConfirm('Delete "' + p.title + '" from ' + clubName(p.company_slug) + ' for good? It comes off the club page and off every team member\'s profile.')) return;
  const err = await deleteProject(p.id);
  if(err){ tell('Could not delete: ' + err); return; }
  await reloadClubProjects();
}
function renderPanel(panel){ ({listings:renderListings,banners:renderBanners,badges:renderBadges,pending:renderPending}[panel])(); }
async function reload(){ allApps = await fetchApplications(); allApps.forEach(a => { notePic(a.company_handle, a.logo); notePic(a.company_slug, a.logo); }); await loadSanctionInfo(); renderAll(); paintPics(); updateReviewBadges(); }

/* ---- Sanctions check (Jacob, 2026-12-14) ----
   A general check, not a list lookup: a request waiting in Website
   Applications or Parts Applications gets a red "Check sanctions" tag when
   the company's address, website, email or phone points to a country or
   region named in Terms section 7a. Nothing is blocked and nothing is
   logged; staff look, then approve or reject as usual. Phone numbers count
   only when written with their country code (+98 or 0098), so a local
   number never matches by accident. */
const SANCTION_PLACES = [
  ['Cuba', /\b(cuba|havana)\b/i, 'cu', ['53']],
  ['Iran', /\b(iran|tehran|isfahan|mashhad|tabriz|shiraz)\b/i, 'ir', ['98']],
  ['North Korea', /\b(north\s+korea|dprk|pyongyang|democratic\s+people'?s\s+republic\s+of\s+korea)\b/i, 'kp', ['850']],
  ['Syria', /\b(syria|syrian\s+arab\s+republic|damascus|aleppo|homs|latakia)\b/i, 'sy', ['963']],
  ['Crimea', /\b(crimea|sevastopol|simferopol|yalta|kerch)\b/i, null, []],
  ['Donetsk', /\bdonetsk\b/i, null, []],
  ['Luhansk', /\b(luhansk|lugansk)\b/i, null, []]
];
const SANC = { co: {} };
async function loadSanctionInfo(){
  const slugs = [...new Set(allApps.filter(a => a.status === 'Pending' && !isClubApp(a) && a.company_slug).map(a => a.company_slug))];
  const rows = await fetchCompanyContacts(slugs.filter(s => !SANC.co[s]));
  rows.forEach(r => { SANC.co[r.slug] = r; });
}
function sanctionHit(a){
  const co = SANC.co[a.company_slug] || {};
  const host = u => String(u || '').toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[\/?#:]/)[0];
  const tld = h => (h.match(/\.([a-z]{2,})$/) || [])[1] || '';
  const doms = [host(co.website), host(a.website), String(co.email || '').split('@')[1] || '', String(a.email || '').split('@')[1] || ''].map(d => tld(d.toLowerCase()));
  const intl = [co.phone, a.phone].map(p => String(p || '').replace(/[^\d+]/g, '')).map(p => /^\+/.test(p) ? p.slice(1) : /^00/.test(p) ? p.slice(2) : '').filter(Boolean);
  const why = [];
  for(const [place, re, cc, codes] of SANCTION_PLACES){
    if(re.test(co.address || '')) why.push('address mentions ' + place);
    if(cc && doms.includes(cc)) why.push('.' + cc + ' web or email address (' + place + ')');
    if(codes.some(c => intl.some(p => p.startsWith(c)))) why.push('phone code +' + codes[0] + ' (' + place + ')');
  }
  return why.join('; ');
}
/* per-panel sort + limit controls */
document.querySelectorAll('.list-controls').forEach(bar=>{
  const panel = bar.dataset.panel;
  bar.querySelectorAll('.sort-btn').forEach(btn=>btn.addEventListener('click', ()=>{
    panels[panel].sort = btn.dataset.sort;
    bar.querySelectorAll('.sort-btn').forEach(b=>b.classList.toggle('active', b===btn));
    renderPanel(panel); savePrefs('admin', panels);
  }));
  /* the "What People Search For" bar has no limit box, a missing one must
     not crash this whole file at load (it did: initAdmin was never defined
     and the admin tab sat empty) */
  const lcLimit = bar.querySelector('.lc-limit');
  if(lcLimit) lcLimit.addEventListener('change', e=>{
    let n = parseInt(e.target.value,10); if(isNaN(n)||n<1) n=1; if(n>500) n=500;
    e.target.value = n; panels[panel].limit = n; renderPanel(panel); savePrefs('admin', panels);
  });
});

/* ---- Edit a single keyword row ---- */
function editListing(id){
  const l = allApps.find(a=>a.id===id); if(!l) return;
  editId = id;
  $('e-company').value = l.company||'';
  $('e-keyword').value = l.keyword||'';
  $('e-fee').value = l.fee||'';
  $('e-status').value = l.status||'Approved';
  /* keep custom badge text selectable, add it as an option if it isn't one */
  const badgeSel = $('e-badge'), bText = l.badge ? l.badge.text : '';
  if(bText && ![...badgeSel.options].some(o=>o.value===bText)){
    const o = document.createElement('option'); o.textContent = bText; badgeSel.appendChild(o);
  }
  badgeSel.value = bText;
  $('e-color').value = l.badge ? l.badge.color : '#c9a227';
  $('e-banner').checked = !!l.banner;
  /* the form opens in whichever panel the Edit was pressed in, Club Keywords included */
  const host = document.querySelector('#tab-admin .panel.adm-on .panel-body');
  if(host && !host.contains($('edit-form'))) host.prepend($('edit-form'));
  $('edit-form').style.display = 'block';
  $('edit-form').scrollIntoView({behavior:'smooth', block:'center'});
}
function closeEdit(){ editId=null; $('edit-form').style.display='none'; }
$('e-cancel').addEventListener('click', closeEdit);
$('e-save').addEventListener('click', async ()=>{
  if(!editId) return;
  const badgeText = $('e-badge').value;
  const patch = {
    keyword: $('e-keyword').value.trim().toLowerCase(),
    fee: $('e-fee').value.trim() || null,
    status: $('e-status').value,
    banner: $('e-banner').checked,
    badge: badgeText ? { text: badgeText, color: $('e-color').value } : null
  };
  if(!patch.keyword){ tell('The listing needs a keyword. That is what buyers search for.'); return; }
  if(patch.fee && !/\d/.test(patch.fee)){ tell('The fee needs an amount, e.g. $49/mo.'); return; }
  if(patch.banner && patch.status==='Approved'
     && bannerConflict({ id: editId, banner: true, keyword: patch.keyword })){
    tell('That keyword already has a live Exclusive Sponsor banner. Only one banner is allowed per keyword. Remove the existing banner first.');
    return;
  }
  $('e-save').disabled = true;
  const err = await updateApplication(editId, patch);
  $('e-save').disabled = false;
  if(err){ tell(bannerError(err)); return; }
  closeEdit(); await reload();
});

function bannerError(err){
  if(err && (err.code==='23505' || /duplicate|unique/i.test(err.message||'')))
    return 'That keyword already has a premium banner. Only one premium banner is allowed per keyword.';
  return 'Could not save. Make sure you are signed in as staff.';
}

async function removeListing(id){ if(!await askConfirm('Remove this keyword listing?')) return; const err = await deleteApplication(id); if(err){ tell('Could not remove it: ' + (err.message || err)); return; } await reload(); }
async function togglePause(id){ const l = allApps.find(a=>a.id===id); if(!l) return; const err = await setPaused(id, !l.paused); if(err){ tell('Could not change that: ' + (err.message || err)); return; } await reload(); }
/* one decision at a time: a double click must not send two emails (audit, 2026-09-15) */
let deciding = false;
async function approveApp(id){
  if(deciding) return; deciding = true;
  try{ await approveAppNow(id); } finally { deciding = false; }
}
async function approveAppNow(id){
  const app = allApps.find(a=>a.id===id);
  if(app && bannerConflict(app)){
    tell('That keyword already has a live Exclusive Sponsor banner. Only one banner is allowed per keyword. Remove the existing banner first.');
    return;
  }
  const err = await updateAppStatus(id,'Approved'); if(err){ tell(bannerError(err)); return; }
  /* Tell them. Until now a supplier applied and then refreshed the portal
     hoping, the notifier only knew how to send quote requests. */
  notifyDecision(id, '');
  await reload();
}
async function rejectApp(id){
  /* A denial with no reason reads as a shrug, and the supplier has no idea
     whether to fix something and come back. Optional, but asked for every time
     so it is the default rather than an afterthought. */
  const reason = await askText(
    'Why is this being denied?\n\n'
    + 'This is sent to the supplier. Leave it blank to send the plain notice with no reason.',
    '');
  if(reason === null) return;                 // cancelled, change nothing
  if(deciding) return; deciding = true;
  try{
    const err = await updateAppStatus(id,'Denied');
    if(err){ tell('Could not deny it: ' + (err.message || err)); return; }   // no email for a change that did not happen
    notifyDecision(id, reason.trim());
    await reload();
  } finally { deciding = false; }
}

/* ---- companies: suspend and reinstate ----
   Suspension is the alternative to deleting. A suspended company disappears
   from the directory and from keyword results, cannot be edited by its owner,
   and keeps every row it had, so this is fully reversible. */
let allCompanies = [];
/* All Profiles (Jacob, 2026-10-28): every profile URL on the site, newest
   first, with when it was made and whether its email is confirmed. It used to
   list company pages only, so a person who made a profile and no page never
   showed up anywhere. Club pages live under Club Admin. */
let allProfiles = [];
/* How a row got here (Jacob, 2026-12-21): signed up on the site, scraped by
   research and imported, or made by hand by staff. No row means signed up;
   a company page with no account and no row was made by staff. */
const ORIGIN = { account: {}, company: {} };
const ORIGIN_KIND = {
  natural: ['Signed up', '<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0"/>'],
  scraped: ['Scraped and imported', '<path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3"/>'],
  manual: ['Made by staff', '<path d="m4 20 4-1 11-11-3-3L5 16l-1 4Zm10-13 3 3"/>']
};
async function loadOrigins(){
  ORIGIN.account = {}; ORIGIN.company = {};
  (await fetchOrigins()).forEach(o => { if(ORIGIN[o.kind]) ORIGIN[o.kind][o.ref] = o; });
}
function originOf(uid, slug, pageOnly){
  const o = (uid && ORIGIN.account[uid]) || (slug && ORIGIN.company[slug]);
  return o ? o.origin : pageOnly ? 'manual' : 'natural';
}
function originIcon(k, note){
  const [label, path] = ORIGIN_KIND[k] || ORIGIN_KIND.natural;
  const t = label + (note ? ': ' + note : '');
  return `<span class="origin o-${k}" title="${esc(t)}" aria-label="${esc(t)}"><svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg></span>`;
}
/* every Directory list has the same two dropdowns (2026-12-21): who added
   it, and the order */
const SORTS = [['new', 'Newest first'], ['old', 'Oldest first'], ['az', 'A to Z'], ['za', 'Z to A']];
const pickersHtml = (origin, sort, extra) => `<label class="acc-pick">Added by <select data-pick="origin" aria-label="Added by">
    <option value="">Anyone</option>${Object.entries(ORIGIN_KIND).map(([k, [l]]) => `<option value="${k}"${origin === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
  <label class="acc-pick">Sort <select data-pick="sort" aria-label="Sort">${(extra || []).concat(SORTS).map(([k, l]) => `<option value="${k}"${sort === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
function sortItems(list, sort, nameOf, atOf, extra){
  const x = (extra || []).find(e => e[0] === sort);
  if(x) return list.sort(x[2]);
  const t = v => new Date(v || 0).getTime();
  return list.sort(sort === 'old' ? (a, b) => t(atOf(a)) - t(atOf(b)) : sort === 'az' ? (a, b) => String(nameOf(a)).localeCompare(String(nameOf(b)))
    : sort === 'za' ? (a, b) => String(nameOf(b)).localeCompare(String(nameOf(a))) : (a, b) => t(atOf(b)) - t(atOf(a)));
}
/* who added a company page: its owner's account, else the page itself */
function originForSlug(slug){
  const a = ACC.list.find(x => x.company_slug === slug);
  return originOf(a && !a.page ? a.user_id : null, slug, !!(a && a.page));
}
const NEW_DAYS = 7;
const isNew = d => d && (Date.now() - new Date(d).getTime()) < NEW_DAYS * 864e5;
async function reloadCompanies(){
  /* each profile's picture (Jacob, 2026-10-30): the page's logo, else the
     person's own photo, the same picture their profile shows */
  const origins = loadOrigins();
  const [profiles, accounts] = await Promise.all([fetchAdminProfiles(), fetchAdminAccounts()]);
  allProfiles = profiles;
  await origins;
  const pic = {};
  accounts.forEach(a => { if(a.handle && a.logo) pic['h:' + a.handle.toLowerCase()] = a.logo; notePic(a.handle, a.logo); notePic(a.company_slug, a.logo); });
  const orphan = allProfiles.filter(r => r.source === 'page' && r.company_slug).map(r => r.company_slug);
  const logos = await fetchCompanyLogos(orphan);
  allProfiles.forEach(r => { r.pic = pic['h:' + String(r.handle || '').toLowerCase()] || logos[r.company_slug] || ''; });
  allCompanies = allProfiles.filter(r => r.company_slug).map(r => ({ slug: r.company_slug, name: r.company_name || r.display_name, handle: r.handle, suspended_at: r.suspended_at }));
  paintPics();
}
async function setProfileSuspendedUI(handle, suspend){
  const reason = await askText((suspend ? 'Suspend circuits.com/' : 'Reinstate circuits.com/') + handle + '.\n\nWhy? (goes in the permanent audit log)');
  if(reason === null) return;
  if(!reason.trim()){ tell('Please give a reason. It goes in the permanent audit log.'); return; }
  const err = await suspendProfile(handle, suspend, reason.trim());
  if(err){ tell('Could not do that: ' + err); return; }
  if(typeof toast === 'function') toast('circuits.com/' + handle + (suspend ? ' is suspended.' : ' is reinstated.'), true);
  await reloadCompanies();
}
/* ---- Stats (Jacob, 2026-10-30) ----
   The numbers the founders watch, on one page: how far new accounts get,
   keywords, the review backlog, what buyers search, recruiting and clubs.
   Charts are plain SVG, one series each in one blue, every bar with a hover
   readout and the numbers printed beside it, so nothing rests on colour. */
const ST = { days: 30, wired: false, seq: 0 };
const fmtN = n => Number(n || 0).toLocaleString();
const pctOf = (a, b) => b ? Math.round(100 * (a || 0) / b) + '%' : '0%';
const weekLabel = w => new Date(w + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const statTile = (label, value, sub) =>
  `<div class="st-tile"><div class="st-v">${value}</div><div class="st-l">${esc(label)}</div>${sub ? `<div class="st-s">${sub}</div>` : ''}</div>`;
/* a column chart: one band per point, a 4px rounded top, a hit area the
   height of the plot, gridlines at 0, half and the top */
function stColumns(points, unit){
  const W = 640, H = 220, L = 34, R = 8, T = 14, B = 28, pw = W - L - R, ph = H - T - B;
  const vals = points.map(p => p.v || 0), peak = Math.max(1, ...vals);
  const top = peak <= 4 ? 4 : Math.ceil(peak / 4) * 4;
  const band = pw / points.length, bw = Math.max(6, Math.min(36, band * 0.62));
  const y = v => T + ph - (v / top) * ph;
  const grid = [0, top / 2, top].map(g => `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" class="st-grid"/><text x="${L - 6}" y="${y(g) + 4}" class="st-ax" text-anchor="end">${fmtN(g)}</text>`).join('');
  const peakIdx = vals.lastIndexOf(peak);
  const bars = points.map((p, i) => {
    const v = p.v || 0, x = L + band * i + (band - bw) / 2, yv = y(v), base = T + ph, r = Math.min(4, bw / 2, base - yv);
    const shape = v ? `<path class="st-col" d="M${x},${base} L${x},${yv + r} Q${x},${yv} ${x + r},${yv} L${x + bw - r},${yv} Q${x + bw},${yv} ${x + bw},${yv + r} L${x + bw},${base} Z"/>` : '';
    const lab = (i === points.length - 1 || i === peakIdx) && v ? `<text x="${x + bw / 2}" y="${yv - 5}" class="st-val" text-anchor="middle">${fmtN(v)}</text>` : '';
    const xl = points.length <= 8 || i % 2 === points.length % 2 ? `<text x="${L + band * i + band / 2}" y="${H - 8}" class="st-ax" text-anchor="middle">${esc(p.x)}</text>` : '';
    return `<g tabindex="0" data-tip="${esc(p.tip || (p.x + ': ' + fmtN(v) + ' ' + unit))}"><rect x="${L + band * i}" y="${T}" width="${band}" height="${ph}" class="st-hit"/>${shape}${lab}${xl}</g>`;
  }).join('');
  return `<svg class="st-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(unit)} per week">${grid}${bars}</svg>`;
}
/* a bar list: label, bar, number; the bar is a share of the largest */
function stBars(rows, unit){
  const peak = Math.max(1, ...rows.map(r => r.v || 0));
  return `<div class="st-bars">${rows.map(r => `<div class="st-brow" tabindex="0" data-tip="${esc(r.label + ': ' + fmtN(r.v) + ' ' + unit)}">
      <span class="st-blab">${esc(r.label)}</span><span class="st-btrack"><span class="st-bfill" style="width:${Math.max(r.v ? 2 : 0, 100 * (r.v || 0) / peak)}%"></span></span><b class="st-bnum">${fmtN(r.v)}${r.pct ? ' <span class="cell-muted">' + r.pct + '</span>' : ''}</b></div>`).join('')}</div>`;
}
async function loadStats(){
  const body = $('st-body'); if(!body) return;
  if(!ST.wired){
    ST.wired = true;
    const sel = $('st-days');
    if(sel) sel.addEventListener('change', () => { ST.days = +sel.value || 0; loadStats(); });
    /* one readout for every mark, by pointer or keyboard */
    const tip = document.createElement('div'); tip.className = 'st-tip'; tip.hidden = true; document.body.appendChild(tip);
    const showTip = (t, x, y) => { tip.textContent = t; tip.hidden = false; tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, x + 12) + 'px'; tip.style.top = (y - tip.offsetHeight - 10) + 'px'; };
    body.addEventListener('mousemove', e => { const m = e.target.closest('[data-tip]'); if(m) showTip(m.dataset.tip, e.clientX, e.clientY); else tip.hidden = true; });
    body.addEventListener('mouseleave', () => { tip.hidden = true; });
    body.addEventListener('focusin', e => { const m = e.target.closest('[data-tip]'); if(!m) return; const r = m.getBoundingClientRect(); showTip(m.dataset.tip, r.left + r.width / 2, r.top); });
    body.addEventListener('focusout', () => { tip.hidden = true; });
  }
  const mine = ++ST.seq;
  body.classList.add('st-loading');
  const [d, clicks] = await Promise.all([fetchAdminStats(ST.days), fetchCompanyClicks(ST.days)]);
  if(mine !== ST.seq) return;   // a newer range was picked meanwhile
  body.classList.remove('st-loading');
  if(!d){ body.innerHTML = '<div class="acc-empty">The stats could not be loaded. Reload to try again.</div>'; return; }
  const t = d.totals || {}, f = d.funnel || {};
  const span = ST.days ? 'last ' + ST.days + ' days' : 'all time';
  const steps = [['Signed up', f.signed_up], ['Confirmed email', f.confirmed], ['Made a page', f.has_page], ['Asked for a keyword', f.asked], ['Have a live keyword', f.live]];
  const weekly = Array.isArray(d.weekly) ? d.weekly : [];
  const kws = Array.isArray(d.top_keywords) ? d.top_keywords : [];
  /* Stats, decluttered (2026-12-21): four numbers, how sign-ups get to a live
     keyword, the trend, and clicks. Waiting work lives in To Review and the
     search list in Searches, so neither repeats here. */
  body.innerHTML = `
  <div class="st-tiles">
    ${statTile('Accounts', fmtN(t.accounts), `+${fmtN(t.new_in_range)} in the ${esc(span)}`)}
    ${statTile('With a live keyword', pctOf(t.accounts_live, t.accounts), `${fmtN(t.accounts_live)} of ${fmtN(t.accounts)} accounts`)}
    ${statTile('Live keywords', fmtN(t.live_keywords), `across ${fmtN(t.listed_companies)} companies`)}
    ${statTile('Searches', fmtN(t.searches), `${pctOf(t.searches_missed, t.searches)} found nothing`)}
  </div>
  <div class="st-grid2">
    <section class="st-card"><h3>Sign-up to live keyword <span class="cell-muted">accounts made in the ${esc(span)}</span></h3>
      ${stBars(steps.map(([label, n], i) => ({ label, v: n || 0, pct: i ? pctOf(n, f.signed_up) : '' })), 'accounts')}</section>
    <section class="st-card"><h3>Most-listed keywords <span class="cell-muted">companies under each</span></h3>
      ${kws.length ? stBars(kws.map(k => ({ label: k.keyword, v: k.companies })), 'companies') : '<p class="cell-muted">No live keywords yet.</p>'}</section>
  </div>
  <div class="st-grid2">
    <section class="st-card"><h3>Sign-ups per week <span class="cell-muted">last 12 weeks</span></h3>
      ${stColumns(weekly.map(w => ({ x: weekLabel(w.week), v: w.signups, tip: 'Week of ' + weekLabel(w.week) + ': ' + fmtN(w.signups) + ' sign-ups' })), 'sign-ups')}</section>
    <section class="st-card"><h3>Keyword requests per week <span class="cell-muted">last 12 weeks</span></h3>
      ${stColumns(weekly.map(w => ({ x: weekLabel(w.week), v: w.kw_requests, tip: 'Week of ' + weekLabel(w.week) + ': ' + fmtN(w.kw_requests) + ' keyword requests' })), 'keyword requests')}</section>
  </div>
  ${clicksCard(clicks, span)}`;
}

/* Clicks per company (Jake's short list, 2026-12-07): visits to each
   circuits.com page, and clicks on its website, phone and email, from the
   profile and from search results. Every column sorts. */
const CK = { sort: 'views', rows: [] };
const CK_COLS = [['views', 'Page views'], ['website', 'Website'], ['phone', 'Phone'], ['email', 'Email'], ['docs', 'Documents'], ['quotes', 'Quote requests']];
function clicksRows(){
  const k = CK.sort;
  return CK.rows.slice().sort((a, b) => (b[k] || 0) - (a[k] || 0) || String(a.name || '').localeCompare(String(b.name || '')))
    .map(r => `<tr tabindex="0" data-tip="${esc((r.name || r.slug) + ': ' + CK_COLS.map(([c, l]) => l.toLowerCase() + ' ' + fmtN(r[c] || 0)).join(', '))}">
      <td><b>${r.handle ? `<a class="res-name" href="/${encodeURIComponent(r.handle)}" target="_blank" rel="noopener">${esc(r.name || r.slug)}</a>` : esc(r.name || r.slug)}</b>${r.kind === 'club' ? ' <span class="cell-muted">project</span>' : ''}</td>
      ${CK_COLS.map(([c]) => `<td>${r[c] ? fmtN(r[c]) : '<span class="cell-muted">0</span>'}</td>`).join('')}</tr>`).join('');
}
function clicksCard(rows, span){
  if(rows === null) return '<section class="st-card"><h3>Clicks per company</h3><p class="cell-muted">The click counts could not be loaded. Reload to try again.</p></section>';
  CK.rows = rows || [];
  const sum = c => CK.rows.reduce((n, r) => n + (+r[c] || 0), 0);
  return `<section class="st-card" id="st-clicks"><h3>Clicks per company <span class="cell-muted">${esc(span)}, ${fmtN(sum('views'))} page views, ${fmtN(sum('website'))} website clicks</span></h3>
    ${CK.rows.length ? `
    <div class="st-scroll"><table class="dash-table st-clicks"><thead><tr><th>Company</th>${CK_COLS.map(([c, l]) => `<th><button type="button" class="st-sort${CK.sort === c ? ' on' : ''}" data-ck="${c}">${esc(l)}${CK.sort === c ? ' &darr;' : ''}</button></th>`).join('')}</tr></thead>
      <tbody>${clicksRows()}</tbody></table></div>
`
    : '<p class="cell-muted">No page views or clicks in this range.</p>'}
  </section>`;
}
if(typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#st-clicks [data-ck]');
  if(!b) return;
  CK.sort = b.dataset.ck;
  const card = document.getElementById('st-clicks');
  card.querySelectorAll('[data-ck]').forEach(x => { const on = x.dataset.ck === CK.sort; x.classList.toggle('on', on); x.innerHTML = esc(CK_COLS.find(c => c[0] === x.dataset.ck)[1]) + (on ? ' &darr;' : ''); });
  card.querySelector('tbody').innerHTML = clicksRows();
});

/* ---- Manage Accounts (Jacob, 2026-10-30) ----
   Every account, searchable and filtered to the ones that need a hand. Picking
   one opens its editor: keywords first (live at once, the owner is told on
   the site and by email), then profile details, logo and banner, and the
   account itself (address, sign-in email). The buttons work through data-acc
   attributes and one listener each, so none of them needs a window export. */
const ACC = { list: [], filter: 'all', q: '', origin: '', sort: 'new', sel: null, co: null, kws: [], parts: [], wired: false, busy: false };
const KW_FREE = 10;
const PART_FREE = 10;   // free part numbers per account, as on the parts form
/* every account, jailed and suspended included, with its safety score (2026-12-23) */
const ACC_FILTERS = [
  ['all', 'All', () => true],
  ['unconfirmed', 'Unconfirmed', a => a.confirmed === false],
  ['nokw', 'No keywords', a => !a.kw_live],
  ['under10', 'Under 10 keywords', a => (a.kw_live || 0) < KW_FREE],
  ['new', 'New this week', a => isNew(a.created_at)],
  ['pages', 'No account', a => !!a.page],
  ['jailed', 'Jailed', a => accJailed(a)],
  ['suspended', 'Suspended', a => !!a.suspended_at && !accJailed(a)]];
const accJailed = a => { const r = BOT.get(a.user_id); return !!(r && r.status === 'jailed'); };
/* "Added by": signed up, scraped or made by staff, as a dropdown beside the filters */
const accLive = () => ACC.list.filter(a => (!ACC.origin || originOf(a.user_id, a.company_slug, a.page) === ACC.origin));
const accName = a => a.company_name || a.display_name || a.handle || 'No name';
const accAvatar = a => isLogoUrl(a.logo) ? `<img src="${esc(a.logo)}" alt="">` : esc(accName(a).trim().slice(0, 1).toUpperCase() || '?');
const accCur = () => ACC.list.find(x => x.user_id === ACC.sel);
const accVal = id => { const i = $('acc-' + id); return i ? String(i.value || '').trim() : ''; };
/* "Confirmation email sent" (Jacob, 2026-12-26): when staff last sent one to
   an unconfirmed account, kept in this browser and shown on the account.
   ponytail: per browser; a shared record if several staff resend often */
const CONF_KEY = 'cx_conf_sent';
const confSentAt = uid => { try{ return (JSON.parse(localStorage.getItem(CONF_KEY) || '{}'))[uid] || ''; }catch(e){ return ''; } };
function markConfSent(uid){ try{ const m = JSON.parse(localStorage.getItem(CONF_KEY) || '{}'); m[uid] = new Date().toISOString(); localStorage.setItem(CONF_KEY, JSON.stringify(m)); }catch(e){} }
const confSentText = uid => { const t = confSentAt(uid); return t ? 'Confirmation email sent ' + new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; };
function accTags(a){
  return [botTag(...(a.page ? [a.company_slug, a.handle] : [a.user_id])),
    accJailed(a) ? '<span class="acc-tag bad">Jailed</span>' : a.suspended_at ? '<span class="acc-tag bad">Suspended</span>' : '',
    a.page ? '<span class="acc-tag">No account</span>' : a.confirmed === false ? '<span class="acc-tag warn">Unconfirmed</span>' + (confSentAt(a.user_id) ? '<span class="acc-tag ok">Email sent</span>' : '') : '',
    isNew(a.created_at) ? '<span class="acc-tag new">New</span>' : '',
    `<span class="acc-tag${a.kw_live ? ' ok' : ''}">${a.kw_live || 0} of ${KW_FREE} keywords</span>`].join('');
}
async function loadAccounts(keepSel){
  const list = $('acc-list'); if(!list) return;
  wireAccounts();
  if(!ACC.list.length) list.innerHTML = '<div class="acc-empty">Loading accounts…</div>';
  const [accs, profs] = await Promise.all([fetchAdminAccounts(), fetchAdminProfiles(), loadOrigins()]);
  /* company pages with nobody's account behind them (imported, or built by
     staff) are listed too, since All Profiles left (Jacob, 2026-12-21) */
  const pages = profs.filter(r => r.source === 'page' && r.company_slug);
  const logos = await fetchCompanyLogos(pages.map(r => r.company_slug));
  ACC.list = accs.concat(pages.map(r => ({ user_id: 'page:' + r.company_slug, page: true, handle: r.handle, display_name: r.display_name,
      company_slug: r.company_slug, company_name: r.company_name, created_at: r.created_at, logo: logos[r.company_slug] || '',
      suspended_at: r.suspended_at, signin_email: null,
      kw_live: allApps.filter(x => x.company_slug === r.company_slug && x.status === 'Approved' && !x.is_part && !x.is_club).length })))
    .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
  renderAccountList();
  loadLogoReview();
  if(keepSel && ACC.sel) await openAccount(ACC.sel);
}
/* the filter and the search together; suspended accounts last */
function accShown(){
  const f = (ACC_FILTERS.find(x => x[0] === ACC.filter) || ACC_FILTERS[0])[2];
  const q = ACC.q.trim().toLowerCase();
  return sortItems(accLive().filter(a => f(a) && (!q || [a.display_name, a.company_name, a.handle, a.signin_email]
      .some(v => String(v || '').toLowerCase().includes(q)))), ACC.sort, accName, a => a.created_at);
}
function renderAccountList(){
  const live = accLive(), unconf = live.filter(a => a.confirmed === false && a.signin_email);
  $('acc-filters').innerHTML = ACC_FILTERS.map(([k, label, f]) =>
    `<button type="button" class="acc-chip${ACC.filter === k ? ' on' : ''}" data-acc-filter="${k}" aria-pressed="${ACC.filter === k}">${label} <b>${live.filter(f).length}</b></button>`).join('');
  const all = $('acc-resend-all');
  all.hidden = !unconf.length;
  all.textContent = 'Resend to all unconfirmed (' + unconf.length + ')';
  const rows = accShown();
  $('acc-list').innerHTML = rows.length ? rows.map(a => `<button type="button" class="acc-item${a.user_id === ACC.sel ? ' on' : ''}${a.suspended_at ? ' off' : ''}" data-acc-open="${esc(a.user_id)}" role="option" aria-selected="${a.user_id === ACC.sel}">
      <span class="acc-av">${accAvatar(a)}</span>
      <span class="acc-who"><b>${originIcon(originOf(a.user_id, a.company_slug, a.page))}${flag(geoCc(a.user_id))}${esc(accName(a))}</b><span>circuits.com/${esc(a.handle || '')}</span><span class="acc-tags">${accTags(a)}</span></span></button>`).join('')
    : '<div class="acc-empty">No account matches.</div>';
  $('acc-hint').textContent = live.length + ' accounts, ' + unconf.length + ' unconfirmed, '
    + live.filter(a => !a.kw_live).length + ' with no keywords, ' + live.filter(accJailed).length + ' jailed';
  Object.keys(MD).forEach(mdRender);   // origins are known now
}
/* a country's flag from assets/flags (flag-icons, MIT), as images because
   Windows shows flag emoji as two letters (2026-12-25) */
const flag = cc => /^[A-Za-z]{2}$/.test(cc || '') ? `<img class="flag" src="/assets/flags/${cc.toLowerCase()}.svg" alt="" width="18" height="14" loading="lazy" onerror="this.remove()">` : '';
let ccNames = null;
const ccName = cc => { try{ ccNames = ccNames || new Intl.DisplayNames(['en'], { type: 'region' }); return ccNames.of(String(cc).toUpperCase()) || cc; }catch(e){ return cc; } };
/* sign-in IPs and their countries, under Login (2026-12-25). Countries come
   from the nightly IP table, so a brand new IP says "not placed yet". */
async function paintAccountIps(){
  const dd = $('acc-ips'); if(!dd) return;
  const uid = dd.dataset.uid, rows = await fetchAccountIps(uid);
  if(!$('acc-ips') || $('acc-ips').dataset.uid !== uid) return;   // another account was opened meanwhile
  if(!rows.length){ dd.textContent = 'No sign-ins recorded'; return; }
  const by = {}; rows.forEach(r => { const c = r.country || ''; by[c] = (by[c] || 0) + 1; });
  const place = c => c ? flag(c) + esc(ccName(c)) : 'not placed yet';
  dd.innerHTML = '<b>' + Object.entries(by).sort((x, y) => y[1] - x[1]).map(([c, n]) => place(c) + (n > 1 ? ' (' + n + ')' : '')).join(', ') + '</b>'
    + '<ul class="acc-ips">' + rows.map(r => `<li><code>${esc(r.ip)}</code> ${place(r.country)} <span class="cell-muted">${r.seen ? new Date(r.seen).toLocaleDateString() : ''}</span></li>`).join('') + '</ul>';
}
/* Records (2026-12-30): every sign-in email the account has had, every IP
   with first and last seen, and what happened to it, newest first */
const when = t => t ? new Date(t).toLocaleString() : '';
const REC_ACTIONS = { email_change: 'Changed sign-in email', admin_set_email: 'Staff changed sign-in email', admin_set_handle: 'Staff changed address',
  suspend_profile: 'Suspended', reinstate_profile: 'Reinstated', suspend_company: 'Page suspended', reinstate_company: 'Page reinstated', jail_account: 'Jailed',
  confirm_resend: 'Confirmation email resent', admin_add_keywords: 'Staff added keywords', admin_add_parts: 'Staff added parts', delete_own_project: 'Deleted a project' };
async function paintAccountRecord(){
  const box = $('acc-record'); if(!box) return;
  const uid = box.dataset.uid, r = await fetchAccountRecord(uid);
  if(!$('acc-record') || $('acc-record').dataset.uid !== uid) return;
  if(!r){ box.innerHTML = '<h4>Records</h4><p class="cell-muted">Could not load the records.</p>'; return; }
  const place = c => c ? flag(c) + esc(ccName(c)) : 'not placed yet';
  const detail = d => !d ? '' : d.reason ? esc(d.reason) : d.to ? esc((d.from || '?') + ' to ' + d.to) : d.keywords ? esc([].concat(d.keywords).join(', ')) : '';
  box.innerHTML = `<h4>Records</h4>
    <dl class="acc-facts"><div><dt>Signed up</dt><dd>${when(r.signed_up)}</dd></div><div><dt>Confirmed</dt><dd>${when(r.confirmed) || 'Not yet'}</dd></div>
      <div><dt>Last sign-in</dt><dd>${when(r.last_sign_in) || 'Never'}</dd></div></dl>
    <h5>Sign-in emails</h5><ul class="acc-ips"><li><code>${esc(r.email || '')}</code> now</li>${r.emails.map(e => `<li><code>${esc(e.from || '?')}</code> until ${when(e.at)}, changed by ${esc(e.by || '')}</li>`).join('')}</ul>
    <h5>Sign-in IPs <span class="cell-muted">${r.ips.length}</span></h5>
    ${r.ips.length ? `<ul class="acc-ips">${r.ips.map(i => `<li><code>${esc(i.ip)}</code> ${place(i.country)} <span class="cell-muted">first ${when(i.first)}, last ${when(i.last)}, ${i.hits} time${i.hits === 1 ? '' : 's'}</span></li>`).join('')}</ul>` : '<p class="cell-muted">None recorded.</p>'}
    <h5>History</h5>
    ${r.events.length ? `<ul class="acc-ips">${r.events.map(e => `<li>${when(e.at)}: <b>${esc(REC_ACTIONS[e.action] || e.action)}</b> by ${esc(e.by || '')} ${detail(e.detail)}</li>`).join('')}</ul>` : '<p class="cell-muted">Nothing logged yet.</p>'}`;
}
async function openAccount(uid){
  const a = ACC.list.find(x => x.user_id === uid); if(!a) return;
  ACC.sel = uid; ACC.co = null; ACC.kws = []; ACC.parts = [];
  renderAccountList();
  $('acc-editor').innerHTML = '<div class="acc-empty">Loading…</div>';
  if(a.company_slug){
    const [co, kws] = await Promise.all([fetchCompany(a.company_slug), fetchMyListings(a.company_slug)]);
    if(ACC.sel !== uid) return;   // another account was picked meanwhile
    ACC.co = co; ACC.kws = (kws || []).filter(k => k.keyword && !k.is_club && !k.is_part);
    ACC.parts = (kws || []).filter(k => k.keyword && !k.is_club && k.is_part);
  }
  renderAccountEditor(a);
  paintAccountIps(); paintAccountRecord();
}
function renderAccountEditor(a){
  const co = ACC.co || {}, ed = $('acc-editor');
  const v = (k, fb) => esc(co[k] != null && co[k] !== '' ? co[k] : (fb || ''));
  const live = ACC.kws.filter(k => k.status === 'Approved'), waiting = ACC.kws.filter(k => k.status === 'Pending');
  const field = (id, label, val, type) => `<label class="acc-f"><span>${label}</span><input id="acc-${id}" type="${type || 'text'}" value="${val}" autocomplete="off"></label>`;
  const logo = co.logo || a.logo, cover = co.cover_url;
  const kwChip = (k, act) => {
    const st = k.status === 'Approved' ? (k.paused ? 'paused' : 'live') : k.status === 'Pending' ? 'wait' : 'off';
    const label = k.status === 'Approved' ? (k.paused ? 'Paused' : 'Live') : k.status;
    return `<span class="acc-kw ${st}${act === 'approve-part' ? ' acc-part' : ''}">${esc(k.keyword)}<i>${esc(label)}</i>`
      + (k.status !== 'Pending' ? '' : act === 'approve-part' ? `<button type="button" data-acc="approve-part" data-kw="${esc(k.keyword)}">Make live</button>`
        : `<button type="button" data-acc="approve-kw" data-kw="${esc(k.keyword)}">Make live</button>`) + '</span>';
  };
  const pLive = ACC.parts.filter(k => k.status === 'Approved'), pWait = ACC.parts.filter(k => k.status === 'Pending');
  const club = co.kind === 'club';
  ed.innerHTML = `
  <div class="acc-head">
    <span class="acc-av acc-av-lg">${accAvatar(a)}</span>
    <div class="acc-head-t"><h3>${esc(accName(a))}</h3>
      <p><a class="web-link" href="/${esc(a.handle)}" target="_blank" rel="noopener">circuits.com/${esc(a.handle)} &#8599;</a></p>
      <p class="cell-muted">${a.page ? 'No sign-in account: the company can claim this page' : 'Signs in with ' + esc(a.signin_email || 'no email')} &middot; ${a.page ? 'made' : 'joined'} ${new Date(a.created_at).toLocaleDateString()}
        ${a.page ? '' : '&middot; ' + (a.last_sign_in ? 'last signed in ' + new Date(a.last_sign_in).toLocaleDateString() : 'never signed in')}</p>
      <div class="acc-tags">${accTags(a)}</div>
      <label class="acc-origin">${originIcon(originOf(a.user_id, a.company_slug, a.page))}<span>Added by</span>
        <select data-acc-origin="${esc(a.user_id)}">${Object.entries(ORIGIN_KIND).map(([k, [l]]) =>
          `<option value="${k}"${originOf(a.user_id, a.company_slug, a.page) === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="acc-head-acts">
      ${a.suspended_at ? '<button type="button" class="mini-btn green" data-acc="reinstate">Reinstate</button>' : '<button type="button" class="mini-btn" data-acc="suspend">Suspend</button>'}
      ${a.company_slug ? '<button type="button" class="mini-btn danger" data-acc="delete">Delete page</button>' : ''}
    </div>
  </div>

  <section class="acc-card acc-login">
    <h4>Login</h4>
${a.page ? `
    <p class="acc-note">No one signs in to this page yet. Send the company its claim link; once they claim it, it gets a login here.</p>
    <div class="acc-grid acc-grid-2">
      <label class="acc-f"><span>Claim link</span><input id="acc-claim" type="text" readonly value="https://circuits.com/claim?c=${esc(a.handle || '')}"></label>
      <div class="acc-f-btn"><button type="button" class="btn btn-outline" data-acc="copy-claim">Copy claim link</button></div>
    </div>` : `
    <dl class="acc-facts">
      <div><dt>Status</dt><dd>${a.confirmed === false ? '<b class="acc-bad">Email not confirmed</b>' + (confSentText(a.user_id) ? `<br><span class="acc-sent">&#10003; ${confSentText(a.user_id)}</span>` : '') : 'Confirmed'}</dd></div>
      <div><dt>Joined</dt><dd>${new Date(a.created_at).toLocaleDateString()}</dd></div>
      <div><dt>Last sign-in</dt><dd>${a.last_sign_in ? new Date(a.last_sign_in).toLocaleString() : 'Never'}</dd></div>
      <div><dt>Password</dt><dd>Hidden. Only the owner can set it.</dd></div>
      <div class="acc-ips-row"><dt>Signs in from</dt><dd id="acc-ips" data-uid="${esc(a.user_id)}">Loading…</dd></div>
    </dl>
    <div class="acc-grid acc-grid-2">
      <label class="acc-f"><span>Username (circuits.com address)</span><span class="acc-handle"><i>circuits.com/</i><input id="acc-handle" type="text" value="${esc(a.handle || '')}" spellcheck="false" autocomplete="off"></span></label>
      <div class="acc-f-btn"><button type="button" class="btn btn-outline" data-acc="set-handle">Change address</button></div>
      <label class="acc-f"><span>Sign-in email</span><input id="acc-signin" type="email" value="${esc(a.signin_email || '')}" autocomplete="off"></label>
      <div class="acc-f-btn"><button type="button" class="btn btn-outline" data-acc="set-email">Change sign-in email</button></div>
    </div>
    <div class="acc-save">${a.confirmed === false ? `<button type="button" class="btn btn-outline" data-acc="resend">${confSentAt(a.user_id) ? 'Send confirmation email again' : 'Resend confirmation email'}</button>` : ''}<button type="button" class="btn btn-primary" data-acc="send-reset">Send password reset email</button></div>
    <p class="acc-note">They sign in with the username or the email. The reset email goes to the sign-in email and lets them pick a new password. A new address breaks links printed with the old one.</p>`}
  </section>
${a.page ? '' : `
  <section class="acc-card" id="acc-record" data-uid="${esc(a.user_id)}"><h4>Records</h4><p class="cell-muted">Loading…</p></section>`}

  <section class="acc-card">
    <h4>Directory Keywords <span class="cell-muted">${live.length} of ${KW_FREE} live${waiting.length ? ', ' + waiting.length + ' waiting' : ''}</span></h4>
    <div class="acc-kws">${ACC.kws.length ? ACC.kws.map(k => kwChip(k)).join('') : '<span class="cell-muted">No keywords yet.</span>'}</div>
    ${`<div class="acc-addkw"><input id="acc-newkw" type="text" placeholder="Add keywords, separated by commas: PCB Assembly, Flex PCB" autocomplete="off" aria-label="Keywords to add">
      <button type="button" class="btn btn-primary" data-acc="add-kw">Add &amp; make live</button></div>
    <p class="acc-note">Live in the Directory at once. ${a.page ? 'Nobody is told: this page has no account yet.' : esc(accName(a)) + ' gets an email and a notice on Circuits.com naming what was added.'}</p>`}
  </section>
${club ? '' : `
  <section class="acc-card">
    <h4>Parts <span class="cell-muted">${pLive.length} of ${PART_FREE} live${pWait.length ? ', ' + pWait.length + ' waiting' : ''}</span></h4>
    <div class="acc-kws">${ACC.parts.length ? ACC.parts.map(k => kwChip(k, 'approve-part')).join('') : '<span class="cell-muted">No part numbers yet.</span>'}</div>
    ${`<div class="acc-addkw"><input id="acc-newpart" type="text" placeholder="Add part numbers, separated by commas: LM7805CT, STM32F407VGT6" autocomplete="off" spellcheck="false" aria-label="Part numbers to add">
      <button type="button" class="btn btn-primary" data-acc="add-part">Add &amp; make live</button></div>
    <p class="acc-note">Live in the Global Parts Directory at once, kept with their dashes and in capitals. ${a.page ? 'Nobody is told: this page has no account yet.' : esc(accName(a)) + ' gets an email and a notice on Circuits.com naming what was added.'}</p>`}
  </section>`}

  <section class="acc-card" id="acc-details-card">
    <h4>Profile Details${a.company_slug ? '' : ' <span class="cell-muted">profile only: saving makes its page</span>'}</h4>
    <div class="acc-grid">
      ${field('name', 'Name (Company, Club or Org) *', v('name', a.display_name))}
      ${field('contact', 'Contact Person *', v('contact', a.display_name))}
      ${field('email', 'Public Email', v('email', a.signin_email), 'email')}
      ${field('phone', 'Public Phone', v('phone'))}
      ${field('website', 'Website', v('website'))}
      ${field('address', 'Address (City, Country)', v('address'))}
      ${field('tagline', 'Tagline', v('tagline'))}
      ${field('founded', 'Founded', v('founded'))}
      ${field('employees', 'Employees', v('employees'))}
      <label class="acc-f"><span>Profile Title</span><select id="acc-title_source">
        <option value="company"${co.title_source !== 'contact' ? ' selected' : ''}>Use Company Name</option>
        <option value="contact"${co.title_source === 'contact' ? ' selected' : ''}>Use Contact Person</option></select></label>
    </div>
    <label class="acc-f acc-f-wide"><span>About</span><textarea id="acc-description" rows="4">${v('description')}</textarea></label>
    <div class="acc-save"><button type="button" class="btn btn-primary" data-acc="save-details" disabled>No changes</button><span class="acc-msg" id="acc-details-msg" role="status"></span></div>
  </section>

  <section class="acc-card">
    <h4>Logo &amp; Banner</h4>
    <div class="acc-media">
      <div class="acc-media-one"><div class="acc-logo">${isLogoUrl(logo) ? `<img src="${esc(logo)}" alt="">` : '<span>No logo</span>'}</div>
        <div class="acc-media-acts"><label class="btn btn-outline cb-file">Choose Logo<input type="file" data-acc-file="logo" accept="image/png,image/jpeg,image/webp"></label>
          ${isLogoUrl(logo) ? '<button type="button" class="mini-btn" data-acc="rm-logo">Remove</button>' : ''}</div></div>
      <div class="acc-media-one acc-media-wide"><div class="acc-cover">${isLogoUrl(cover) ? `<img src="${esc(cover)}" alt="">` : '<span>No banner</span>'}</div>
        <div class="acc-media-acts"><label class="btn btn-outline cb-file">Choose Banner<input type="file" data-acc-file="cover" accept="image/png,image/jpeg,image/webp"></label>
          ${isLogoUrl(cover) ? '<button type="button" class="mini-btn" data-acc="rm-cover">Remove</button>' : ''}</div></div>
    </div>
  </section>

`;
}
/* Add account (2026-12-21): staff fill in who it is for; the person gets an
   invite email and sets their own password. Marked "made by staff". */
/* Add account (2026-12-21): name and address are all it needs. With an email
   the person is invited to set a password; without one it makes a page the
   company claims later. "More details" fills the page in the same step. */
const NEW_MORE = [['contact', 'Contact person'], ['email', 'Public email', 'email'], ['phone', 'Public phone', 'tel'], ['website', 'Website', 'url'],
  ['address', 'City, state, country'], ['tagline', 'Tagline'], ['founded', 'Founded (year)'], ['employees', 'Employees']];
/* one account from the form or a spreadsheet row: makes it, then puts the
   optional details, keywords and parts on its page. Returns { id, error, problems }. */
async function addOneAccount(fields, more, kws, parts, defer){
  const bad = !fields.display_name || !fields.handle ? 'Fill in the name and address.'
    : !handleFormatOk(fields.handle) ? 'Use 3 to 32 letters, numbers, dashes or underscores for the address.'
    : fields.email && !isValidEmail(fields.email) ? 'The sign-in email is not an email address.'
    : more.email && !isValidEmail(more.email) ? 'Public email is not an email address.'
    : more.phone && !isValidPhone(more.phone) ? 'Public phone needs at least 10 digits.'
    : more.website && !isValidWebsite(more.website) ? 'Website needs to be a web address.'
    : more.founded && !isValidYear(more.founded) ? 'Founded needs to be a 4-digit year.' : '';
  if(bad) return { error: bad };
  let uid = null, slug = null;
  if(fields.email){
    const out = await adminCreateAccount(defer ? Object.assign({ defer: true }, fields) : fields);
    if(out.error) return { error: out.error };
    uid = out.user_id;
  } else {
    const pg = await adminCreatePage(fields.display_name, fields.handle);
    if(pg.error) return { error: pg.error };
    slug = pg.slug;
  }
  const problems = [];
  const filled = Object.fromEntries(Object.entries(more).filter(([, v]) => v));
  if(Object.keys(filled).length || kws.length || parts.length){
    if(!slug){ const r = await adminEnsurePage(uid); if(r.error) problems.push('page: ' + r.error); else slug = r.slug; }
    if(slug && Object.keys(filled).length){ const err = await updateCompany(slug, filled); if(err) problems.push('details: ' + err); }
    if(slug && kws.length){ const r = await adminAddKeywords(uid, kws, uid ? null : slug); if(r.error) problems.push('keywords: ' + r.error); }
    if(slug && parts.length){ const r = await adminAddParts(uid, parts, uid ? null : slug); if(r.error) problems.push('parts: ' + r.error); }
  }
  return { id: uid || 'page:' + slug, problems };
}
const splitList = (s, min) => String(s || '').split(/[,;\n]+/).map(k => k.trim()).filter(k => k.length >= (min || 1));
/* Upload many (Jacob, 2026-12-26): a CSV with a header row; Excel saves one
   with File, Save As, CSV. ponytail: CSV only, no .xlsx reader; add SheetJS if
   saving as CSV turns out to be a real hurdle */
const BULK_COLS = [['name', 'Name * (no two accounts may share a name)'], ['address', 'Circuits.com address: 3 to 32 lowercase letters, numbers, dashes or underscores, not taken (blank: made from the name)'], ['signin_email', 'Sign-in email (blank: a page they claim later)'],
  ['contact', 'Contact person'], ['email', 'Public email'], ['phone', 'Public phone'], ['website', 'Website'], ['location', 'City, state, country'],
  ['tagline', 'Tagline'], ['founded', 'Founded (year)'], ['employees', 'Employees'], ['about', 'About'],
  ['keywords', 'Keywords, separated by commas'], ['parts', 'Part numbers, separated by commas'],
  ['logo', 'Logo (image web address)'], ['certifications', 'Certifications, separated by commas'], ['categories', 'Categories, separated by commas'],
  ['legal_name', 'Legal name'], ['verification_status', 'Verification status (for example Verified)']];
function parseCsv(text){
  const rows = []; let row = [], f = '', q = false;
  text = String(text).replace(/^\uFEFF/, '');
  for(let i = 0; i < text.length; i++){
    const c = text[i];
    if(q){ if(c === '"'){ if(text[i + 1] === '"'){ f += '"'; i++; } else q = false; } else f += c; }
    else if(c === '"') q = true;
    else if(c === ',' || c === ';' && !text.slice(0, text.indexOf('\n')).includes(',')){ row.push(f); f = ''; }
    else if(c === '\n' || c === '\r'){ if(c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if(f || row.length){ row.push(f); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}
function bulkTemplate(){
  const csv = BULK_COLS.map(c => c[0]).join(',') + '\n'
    + 'Acme Circuits,acme-circuits,,Jane Doe,sales@acme.example,+1 555 010 0100,https://acme.example,"Austin, TX, USA",Quick-turn PCB assembly,2009,50,"We build prototypes and small runs.","PCB Assembly, Box Build",LM7805CT,https://acme.example/logo.png,"ISO 9001, IPC-A-610","Contract Manufacturing, Prototyping",Acme Circuits LLC,Verified\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'circuits-accounts-template.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function bulkUpload(input){
  const f = input.files && input.files[0]; input.value = '';
  const out = $('acc-bulk-out'); if(!f) return;
  if(!/\.(csv|txt)$/i.test(f.name)){ out.innerHTML = '<p class="acc-msg bad">That is not a CSV file. In Excel use File, Save As, and pick CSV.</p>'; return; }
  const rows = parseCsv(await f.text());
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase().replace(/[^a-z_]/g, ''));
  if(!head.includes('name')){ out.innerHTML = '<p class="acc-msg bad">The first row must be the column names, with at least <b>name</b>. Download the template to see them.</p>'; return; }
  if(!rows.length){ out.innerHTML = '<p class="acc-msg bad">No accounts under the header row.</p>'; return; }
  if(rows.length > 200){ out.innerHTML = '<p class="acc-msg bad">' + rows.length + ' rows. Upload 200 or fewer at a time.</p>'; return; }
  if(!await askConfirm('Add ' + rows.length + ' account' + (rows.length === 1 ? '' : 's') + ' from ' + f.name + '? Keywords and parts in it go live at once. Rows with a sign-in email get an invite email, sent a few minutes apart.', { danger: false })) return;
  const res = [];
  const seen = new Set(ACC.list.map(a => String(accName(a)).trim().toLowerCase()));   // names cannot be duplicates
  await adminBulkStart();   // staff get one summary at the end, not an alert per account
  for(const [i, r] of rows.entries()){
    const g = k => { const j = head.indexOf(k); return j < 0 ? '' : String(r[j] || '').trim(); };
    out.innerHTML = '<p class="acc-msg">Adding ' + (i + 1) + ' of ' + rows.length + '…</p>';
    const name = g('name'), key = name.trim().toLowerCase();
    if(key && seen.has(key)){ res.push({ line: i + 2, name, error: 'That name is already on Circuits.com or earlier in this file. Names cannot be duplicates.' }); continue; }
    seen.add(key);
    const fields = { email: g('signin_email').toLowerCase(), display_name: name, handle: (g('address') || slugify(name).slice(0, 32)).toLowerCase() };
    const more = { contact: g('contact') || null, email: g('email') || null, phone: g('phone') || null, website: g('website') || null,
      address: g('location') || null, tagline: g('tagline') || null, founded: g('founded') || null, employees: g('employees') || null, description: g('about') || null,
      logo: /^https:\/\//i.test(g('logo')) ? g('logo') : null, legal_name: g('legal_name') || null, verification_status: g('verification_status') || null,
      certifications: splitList(g('certifications')).map(name => ({ name })), categories: splitList(g('categories')) };
    if(!more.certifications.length) more.certifications = null;
    if(!more.categories.length) more.categories = null;
    const x = await addOneAccount(fields, more, splitList(g('keywords'), 2), splitList(g('parts')), true);   // invites queued, paced by the database
    res.push({ line: i + 2, name: name || '(no name)', ...x });
  }
  const made = res.filter(x => !x.error);
  await adminBulkEnd('Import finished: ' + made.length + ' of ' + res.length + ' accounts added from ' + f.name,
    res.map(x => '- Row ' + x.line + ', ' + x.name + ': ' + (x.error ? 'not added. ' + x.error : x.problems.length ? 'added, but ' + x.problems.join('; ') : 'added')).join('\n'));
  out.innerHTML = `<p class="acc-msg ${made.length === res.length ? 'ok' : 'bad'}">Added ${made.length} of ${res.length}.</p>`
    + '<ul class="acc-bulk-res">' + res.map(x => `<li class="${x.error ? 'bad' : x.problems.length ? 'warn' : 'ok'}">Row ${x.line}, ${esc(x.name)}: `
      + (x.error ? 'not added. ' + esc(x.error) : x.problems.length ? 'added, but ' + esc(x.problems.join('; ')) : 'added') + '</li>').join('') + '</ul>';
  const q = await adminInviteQueue();
  if(q && q.waiting) out.insertAdjacentHTML('afterbegin', `<p class="acc-msg">${q.waiting} invite email${q.waiting === 1 ? '' : 's'} waiting; they go out a few minutes apart, the last about ${new Date(q.last_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</p>`);
  await loadAccounts();
}
/* Logos to check (Jacob, 2027-01-02). The nightly logo finder
   (tools/edge-logos.ts) looks for the real logo of every company without
   one, on the company's own website. Nothing goes live until staff look:
   Approve trims the margins, centers the logo in a 256px square (a dark
   tile for a white logo, so it shows on the white page), stores it in our
   logos bucket and sets it on the company, its listings and its owner's
   photo where those are empty (logo_review_decide, tools/logo-finder.sql). */
async function loadLogoReview(){
  const { data, error } = sb ? await sb.rpc('logo_review_list') : { data: [] };
  if(error) console.error('logo_review_list', error);
  ACC.logos = data || [];
  const b = $('acc-logos'); if(!b) return;
  b.hidden = !ACC.logos.length; $('acc-logos-n').textContent = ACC.logos.length || '';
}
function squareLogo(uri, dark){
  return new Promise((ok, no) => { const img = new Image(); img.onerror = () => no(new Error('picture did not open')); img.onload = () => {
    let w = img.naturalWidth || 1024, h = img.naturalHeight || 1024;
    const k = Math.min(4, 1024 / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for(let y = 0; y < h; y++) for(let i = 0; i < w; i++){
      const o = (y * w + i) * 4;   // empty: see-through, or white on a logo kept on white
      if(d[o + 3] < 16 || (!dark && d[o] > 244 && d[o + 1] > 244 && d[o + 2] > 244)) continue;
      if(i < x0) x0 = i; if(i > x1) x1 = i; if(y < y0) y0 = y; if(y > y1) y1 = y;
    }
    if(x1 < 0) return no(new Error('the picture is empty'));
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1, S = 256, f = 0.84 * S / Math.max(cw, ch);
    const o = document.createElement('canvas'); o.width = o.height = S; const ox = o.getContext('2d');
    if(dark){ ox.fillStyle = '#1f2937'; ox.fillRect(0, 0, S, S); }
    ox.imageSmoothingQuality = 'high';
    ox.drawImage(c, x0, y0, cw, ch, (S - cw * f) / 2, (S - ch * f) / 2, cw * f, ch * f);
    o.toBlob(bl => bl ? ok(bl) : no(new Error('could not make the file')), 'image/png');
  }; img.src = uri; });
}
const logoUri = l => 'data:' + l.mime + ';base64,' + l.b64;
async function logoPreview(card){
  const l = ACC.logos.find(x => x.slug === card.dataset.logo); if(!l) return;
  const im = card.querySelector('.lr-sq img');
  try{ im.src = URL.createObjectURL(await squareLogo(logoUri(l), card.querySelector('.lr-dark').checked)); }
  catch(e){ im.removeAttribute('src'); im.alt = 'Cannot show this one: ' + e.message; }
}
function openLogoReview(){
  ACC.sel = null; renderAccountList();
  const ed = $('acc-editor');
  ed.innerHTML = `<section class="acc-card"><h4>Logos to check</h4>
    <p class="acc-note">Found on each company's own website. Left: the file as found. Right: how it will look on Circuits.com. Tick <b>White logo</b> when it disappears on white. Approve puts it live on the company, its listings and its owner's photo.</p>
    <div class="lr-grid">${ACC.logos.map(l => `<div class="lr-card" data-logo="${esc(l.slug)}">
      <div class="lr-name"><a href="/${esc(l.slug)}" target="_blank" rel="noopener">${esc(l.name || l.slug)}</a>
        ${l.website ? `<a class="cell-muted" href="${esc(/^https?:/i.test(l.website) ? l.website : 'https://' + l.website)}" target="_blank" rel="nofollow ugc noopener">website</a>` : ''}</div>
      <div class="lr-pics"><span class="lr-raw"><img src="${esc(logoUri(l))}" alt="found file"></span><span class="lr-sq"><img alt="preview"></span></div>
      <label class="lr-opt"><input type="checkbox" class="lr-dark"> White logo (dark tile)</label>
      <div class="lr-btns"><button type="button" class="btn btn-primary" data-lr="ok">Approve</button><button type="button" class="btn btn-outline" data-lr="no">Reject</button></div>
    </div>`).join('') || '<p class="cell-muted">Nothing to check.</p>'}</div></section>`;
  ed.querySelectorAll('.lr-card').forEach(logoPreview);
  if(ed.dataset.lrWired) return; ed.dataset.lrWired = '1';
  ed.addEventListener('change', e => { if(e.target.classList.contains('lr-dark')) logoPreview(e.target.closest('.lr-card')); });
  ed.addEventListener('click', async e => {
    const b = e.target.closest('[data-lr]'); if(!b || ACC.busy) return;
    const card = b.closest('.lr-card'), l = ACC.logos.find(x => x.slug === card.dataset.logo); if(!l) return;
    ACC.busy = true; card.querySelectorAll('button').forEach(x => { x.disabled = true; });
    try{
      let url = null;
      if(b.dataset.lr === 'ok'){
        const blob = await squareLogo(logoUri(l), card.querySelector('.lr-dark').checked);
        url = await uploadLogo(new File([blob], l.slug + '.png', { type: 'image/png' }));
        if(!url) throw new Error('the upload did not go through');
      }
      const { error } = await sb.rpc('logo_review_decide', { p_slug: l.slug, p_url: url });
      if(error) throw new Error(error.message);
      ACC.logos = ACC.logos.filter(x => x !== l); card.remove();
      $('acc-logos').hidden = !ACC.logos.length; $('acc-logos-n').textContent = ACC.logos.length || '';
      accToast(url ? 'Logo live for ' + (l.name || l.slug) + '.' : 'Rejected.');
    }catch(err){ tell('Could not save it: ' + err.message); card.querySelectorAll('button').forEach(x => { x.disabled = false; }); }
    finally{ ACC.busy = false; }
  });
}
function openAddAccount(){
  ACC.sel = null; renderAccountList();
  const ed = $('acc-editor');
  ed.innerHTML = `<section class="acc-card">
    <h4>Add an account</h4>
    <div class="acc-grid">
      <label class="acc-f"><span>Name *</span><input id="acc-new-name" type="text" autocomplete="off"></label>
      <label class="acc-f"><span>Circuits.com address *</span><span class="acc-handle"><i>circuits.com/</i><input id="acc-new-handle" type="text" spellcheck="false" autocomplete="off"></span></label>
      <label class="acc-f"><span>Sign-in email <i class="cell-muted">optional</i></span><input id="acc-new-email" type="email" autocomplete="off"></label>
    </div>
    <details class="acc-more"><summary>More details <span class="cell-muted">optional</span></summary>
      <div class="acc-grid">
        ${NEW_MORE.map(([k, l, t]) => `<label class="acc-f"><span>${l}</span><input id="acc-new-${k}" type="${t || 'text'}" autocomplete="off"></label>`).join('')}
      </div>
      <label class="acc-f"><span>About</span><textarea id="acc-new-description" rows="3"></textarea></label>
      <label class="acc-f"><span>Keywords <i class="cell-muted">separated by commas, live at once</i></span><input id="acc-new-kws" type="text" autocomplete="off" placeholder="PCB Assembly, Box Build"></label>
      <label class="acc-f"><span>Part numbers <i class="cell-muted">separated by commas, live at once</i></span><input id="acc-new-parts" type="text" spellcheck="false" autocomplete="off" placeholder="LM7805CT, STM32F407VGT6"></label>
    </details>
    <p class="acc-note" id="acc-new-note">No email: the page goes live with no account, and the company claims it later with its claim link.</p>
    <div class="acc-save"><button type="button" class="btn btn-primary" id="acc-new-go">Make page</button><span class="acc-msg" id="acc-new-msg" role="status"></span></div>
  </section>
  <section class="acc-card">
    <details class="acc-more acc-bulk"><summary>Upload many accounts <span class="cell-muted">CSV from Excel or Google Sheets</span></summary>
      <ol class="acc-bulk-how">
        <li><button type="button" class="mini-btn" id="acc-bulk-tpl">Download the template</button> and open it in Excel or Google Sheets.</li>
        <li>One account per row. Keep the first row (the column names) as it is. Only <b>name</b> is required.</li>
        <li>Names cannot be duplicates: a row whose name is already on Circuits.com, or appears earlier in the file, is skipped. The <b>address</b> (circuits.com/<i>address</i>) is 3 to 32 lowercase letters, numbers, dashes or underscores, and must not be taken.</li>
        <li>Save it as CSV: in Excel, File, Save As, then pick <b>CSV UTF-8</b>. In Google Sheets, File, Download, <b>Comma-separated values</b>.</li>
        <li>Upload it below. Each row is added like the form above, and you get a line for each row saying what happened. Invite emails go out a few minutes apart so the email service is not overloaded; if it still says too many, they wait and try again.</li>
      </ol>
      <table class="acc-bulk-cols"><thead><tr><th>Column</th><th>What goes in it</th></tr></thead>
        <tbody>${BULK_COLS.map(([k, d]) => `<tr><td><code>${k}</code></td><td>${d}</td></tr>`).join('')}</tbody></table>
      <p class="acc-note">A row with a sign-in email gets an invite to set a password. A row without one becomes a page the company claims later. Keywords and part numbers go live at once. Up to 200 rows per file.</p>
      <label class="btn btn-primary acc-bulk-pick">Choose CSV file<input type="file" id="acc-bulk-file" accept=".csv,text/csv" hidden></label>
      <div id="acc-bulk-out" role="status"></div>
    </details>
  </section>`;
  $('acc-bulk-tpl').addEventListener('click', bulkTemplate);
  $('acc-bulk-file').addEventListener('change', e => bulkUpload(e.target));
  const name = $('acc-new-name'), handle = $('acc-new-handle'), mail = $('acc-new-email');
  const val = k => { const i = $('acc-new-' + k); return i ? i.value.trim() : ''; };
  name.addEventListener('input', () => { if(!handle.dataset.touched) handle.value = slugify(name.value).slice(0, 32); });
  handle.addEventListener('input', () => { handle.dataset.touched = '1'; });
  mail.addEventListener('input', () => {
    const has = !!mail.value.trim();
    $('acc-new-go').textContent = has ? 'Send invite' : 'Make page';
    $('acc-new-note').textContent = has ? 'They get an email from Circuits.com to set their password. Until they do, the account shows as unconfirmed.'
      : 'No email: the page goes live with no account, and the company claims it later with its claim link.';
  });
  $('acc-new-go').addEventListener('click', async e => {
    const msg = $('acc-new-msg'), go = e.currentTarget;
    const fields = { email: mail.value.trim(), display_name: name.value.trim(), handle: handle.value.trim().toLowerCase() };
    const more = { contact: val('contact') || null, email: val('email') || null, phone: val('phone') || null, website: val('website') || null,
      address: val('address') || null, tagline: val('tagline') || null, founded: val('founded') || null, employees: val('employees') || null, description: val('description') || null };
    go.disabled = true; msg.textContent = fields.email ? 'Sending...' : 'Making the page...';
    const x = await addOneAccount(fields, more, splitList(val('kws'), 2), splitList(val('parts')));
    go.disabled = false;
    if(x.error){ msg.textContent = x.error; return; }
    const problems = x.problems;
    await loadAccounts();
    await openAccount(x.id);
    if(problems.length) tell('Made, but some of it did not save: ' + problems.join('; '));
    else accToast(fields.email ? 'Invite sent to ' + fields.email + '.' : fields.display_name + ' is live.');
  });
  name.focus();
}
function wireAccounts(){
  if(ACC.wired) return;
  ACC.wired = true;
  const q = $('acc-q');
  if(q) q.addEventListener('input', () => { ACC.q = q.value; renderAccountList(); });
  $('acc-filters').addEventListener('click', e => { const b = e.target.closest('[data-acc-filter]'); if(!b) return; ACC.filter = b.dataset.accFilter; renderAccountList(); });
  $('acc-list').addEventListener('click', e => { const b = e.target.closest('[data-acc-open]'); if(b) openAccount(b.dataset.accOpen); });
  const pk = $('acc-picks');
  if(pk){ pk.innerHTML = pickersHtml(ACC.origin, ACC.sort);
    pk.addEventListener('change', e => { const k = e.target.dataset.pick; if(k){ ACC[k] = e.target.value; renderAccountList(); } }); }
  $('acc-resend-all').addEventListener('click', resendAllUnconfirmed);
  $('acc-add').addEventListener('click', openAddAccount);
  $('acc-logos').addEventListener('click', openLogoReview);
  const ed = $('acc-editor');
  ed.addEventListener('click', e => { const b = e.target.closest('[data-acc]'); if(b) accAction(b.dataset.acc, b); });
  ed.addEventListener('change', e => { const i = e.target.closest('[data-acc-file]'); if(i) accUpload(i.dataset.accFile, i); });
  /* Save information lights up once a detail is edited (Jacob, 2026-12-26) */
  const dirty = e => { if(!e.target.closest('#acc-details-card')) return;
    const b = ed.querySelector('[data-acc="save-details"]'); if(b){ b.disabled = false; b.textContent = 'Save information'; }
    const m = $('acc-details-msg'); if(m){ m.textContent = 'Unsaved changes'; m.className = 'acc-msg'; } };
  ed.addEventListener('input', dirty); ed.addEventListener('change', dirty);
  ed.addEventListener('change', async e => {
    const s = e.target.closest('[data-acc-origin]'); if(!s) return;
    const id = s.dataset.accOrigin, page = id.startsWith('page:');
    const err = await setOrigin(page ? 'company' : 'account', page ? id.slice(5) : id, s.value);
    if(err){ tell('Could not save: ' + err); return; }
    await loadOrigins(); renderAccountList();
    const ic = s.parentElement.querySelector('.origin'); if(ic) ic.outerHTML = originIcon(s.value);
  });
  ed.addEventListener('keydown', e => { if(e.key === 'Enter' && (e.target.id === 'acc-newkw' || e.target.id === 'acc-newpart')){ e.preventDefault(); accAction(e.target.id === 'acc-newpart' ? 'add-part' : 'add-kw', null); } });
}
/* a profile-only account gets its page the moment staff save something to it */
async function accSlug(a){
  if(a.company_slug) return a.company_slug;
  const r = await adminEnsurePage(a.user_id);
  if(r.error){ tell('Could not make the page: ' + r.error); return null; }
  a.company_slug = r.slug;
  return r.slug;
}
const accToast = t => { if(typeof toast === 'function') toast(t, true); };
async function accAction(act, btn){
  const a = accCur(); if(!a || ACC.busy) return;
  ACC.busy = true; if(btn) btn.disabled = true;
  try{ await accDo(act, a, btn); }
  finally{ ACC.busy = false; if(btn && btn.isConnected) btn.disabled = false; }
}
async function accDo(act, a, btn){
  const name = accName(a);
  if(act === 'delete'){
    await deleteCompanyUI(a.company_slug);
    if(!allCompanies.some(c => c.slug === a.company_slug)){ ACC.sel = null; $('acc-editor').innerHTML = '<div class="acc-empty">Pick an account on the left to manage it.</div>'; }
    await loadAccounts();
    return;
  }
  if(act === 'send-reset'){
    if(!await askConfirm('Send ' + name + ' a password reset email at ' + a.signin_email + '?')) return;
    btn.disabled = true;
    const out = await adminSendReset(a.user_id);
    btn.disabled = false;
    if(out.error){ tell(out.error); return; }
    accToast('Password reset email sent to ' + out.email + '.');
    return;
  }
  if(act === 'copy-claim'){
    const box = $('acc-claim'); box.select();
    try{ await navigator.clipboard.writeText(box.value); accToast('Claim link copied.'); }catch(e){ document.execCommand('copy'); accToast('Claim link copied.'); }
    return;
  }
  if(act === 'resend'){
    const err = await resendConfirmation(a.signin_email, { userId: a.user_id });
    if(err){ tell(err); return; }
    markConfSent(a.user_id);
    accToast('Confirmation email sent to ' + a.signin_email + '.');
    renderAccountList(); await openAccount(a.user_id);
    return;
  }
  if(act === 'suspend' || act === 'reinstate'){
    const off = act === 'suspend';
    const reason = await askText((off ? 'Suspend ' : 'Reinstate ') + name + '.\n\nWhy? (goes in the permanent audit log)');
    if(reason === null) return;
    if(!reason.trim()){ tell('Please give a reason. It goes in the permanent audit log.'); return; }
    const err = a.company_slug ? await suspendCompany(a.company_slug, off, reason.trim()) : await suspendProfile(a.handle, off, reason.trim());
    if(err){ tell('Could not do that: ' + err); return; }
    accToast(name + (off ? ' is suspended.' : ' is reinstated.'));
    await reloadCompanies(); await loadAccounts(true);
    return;
  }
  if(act === 'add-kw' || act === 'approve-kw'){
    const kws = act === 'approve-kw' ? [btn.dataset.kw]
      : accVal('newkw').split(/[,;\n]+/).map(k => k.trim()).filter(k => k.length >= 2);
    if(!kws.length){ tell('Type at least one keyword, two letters or more. Separate several with commas.'); return; }
    const live = ACC.kws.filter(k => k.status === 'Approved').length;
    if(act === 'add-kw' && live + kws.length > KW_FREE
      && !await askConfirm(name + ' has ' + live + ' live keywords. Adding ' + kws.length + ' more goes past the ' + KW_FREE + ' free ones. Add them anyway?', { danger: false })) return;
    const r = await adminAddKeywords(a.user_id, kws, a.page ? a.company_slug : null);
    if(r.error){ tell('Could not add: ' + r.error); return; }
    const added = r.added || [], skipped = r.skipped || [];
    accToast(added.length ? 'Live now: ' + added.join(', ') + '. ' + name + ' has been told.' : 'Nothing new to add.');
    if(skipped.length) tell('Already live, so left as they were: ' + skipped.join(', ') + '.');
    await loadAccounts(true);
    return;
  }
  if(act === 'add-part' || act === 'approve-part'){
    const parts = (act === 'approve-part' ? [btn.dataset.kw] : accVal('newpart').split(/[,;\n]+/))
      .map(cleanPart).filter(p => p.replace(/[^A-Z0-9]/g, '').length >= 2);
    if(!parts.length){ tell('Type at least one part number. Separate several with commas.'); return; }
    const live = ACC.parts.filter(k => k.status === 'Approved').length;
    if(act === 'add-part' && live + parts.length > PART_FREE
      && !await askConfirm(name + ' has ' + live + ' live part numbers. Adding ' + parts.length + ' more goes past the ' + PART_FREE + ' free ones. Add them anyway?', { danger: false })) return;
    const r = await adminAddParts(a.user_id, parts, a.page ? a.company_slug : null);
    if(r.error){ tell('Could not add: ' + r.error); return; }
    const added = r.added || [], skipped = r.skipped || [];
    accToast(added.length ? 'Live now: ' + added.join(', ') + '. ' + name + ' has been told.' : 'Nothing new to add.');
    if(skipped.length) tell('Already live, so left as they were: ' + skipped.join(', ') + '.');
    await loadAccounts(true);
    if(typeof reload === 'function') reload();   // Parts Applications and its count
    return;
  }
  if(act === 'save-details'){
    const f = {
      name: accVal('name'), contact: accVal('contact'), email: accVal('email') || null, phone: accVal('phone') || null,
      website: accVal('website') || null, address: accVal('address') || null, tagline: accVal('tagline') || null,
      founded: accVal('founded') || null, employees: accVal('employees') || null,
      description: accVal('description') || null, title_source: accVal('title_source') || 'company' };
    const bad = !f.name ? 'A name is needed.' : !f.contact ? 'A contact person is needed.'
      : f.email && !isValidEmail(f.email) ? 'Public Email is not an email address.'
      : f.phone && !isValidPhone(f.phone) ? 'Public Phone needs at least 10 digits.'
      : f.website && !isValidWebsite(f.website) ? 'Website needs to be a web address.'
      : f.founded && !isValidYear(f.founded) ? 'Founded needs to be a 4-digit year.' : '';
    const msg = $('acc-details-msg');
    if(bad){ msg.textContent = 'Not saved: ' + bad; msg.className = 'acc-msg bad'; return; }
    const slug = await accSlug(a); if(!slug) return;
    const err = await updateCompany(slug, f);
    if(err){ msg.textContent = 'Not saved: ' + err; msg.className = 'acc-msg bad'; return; }
    const e2 = a.page ? null : await adminUpdateProfile(a.user_id, { display_name: f.contact || f.name });
    if(e2) console.warn('profile mirror', e2);
    accToast(name + ' saved.');
    await loadAccounts(true);
    const m2 = $('acc-details-msg'); if(m2){ m2.textContent = '✓ Saved'; m2.className = 'acc-msg ok'; }
    return;
  }
  if(act === 'rm-logo' || act === 'rm-cover'){
    if(!await askConfirm('Remove the ' + (act === 'rm-logo' ? 'logo' : 'banner') + ' from ' + name + '?')) return;
    const slug = await accSlug(a); if(!slug) return;
    const err = await updateCompany(slug, act === 'rm-logo' ? { logo: null } : { cover_url: null });
    if(err){ tell('Could not remove it: ' + err); return; }
    if(act === 'rm-logo' && !a.page) await adminUpdateProfile(a.user_id, { photo_url: null });
    accToast('Removed.');
    await loadAccounts(true);
    return;
  }
  if(act === 'set-handle'){
    const h = accVal('handle').toLowerCase().replace(/^@/, '').replace(/^(https?:\/\/)?(www\.)?circuits\.com\//, '');
    if(!h || h === a.handle){ tell('Type the new address first.'); return; }
    if(!await askConfirm('Move ' + name + ' from circuits.com/' + a.handle + ' to circuits.com/' + h + '? Any link already printed with the old address stops working.', { danger: false })) return;
    const err = await adminSetHandle(a.user_id, h);
    if(err){ tell('Address not changed: ' + err); return; }
    accToast(name + ' is now at circuits.com/' + h + '.');
    await reloadCompanies(); await loadAccounts(true);
    return;
  }
  if(act === 'set-email'){
    const e = accVal('signin').toLowerCase();
    if(!isValidEmail(e)){ tell('That is not an email address.'); return; }
    if(e === String(a.signin_email || '').toLowerCase()){ tell('That is already the sign-in email.'); return; }
    if(!await askConfirm(name + ' signs in with ' + a.signin_email + '. Change it to ' + e + '? It works at once; the old email stops working for sign-in.', { danger: false })) return;
    const r = await adminSetEmail(a.user_id, e);
    if(r.error){ tell('Sign-in email not changed: ' + r.error); return; }
    if(r.confirmed === false){
      const err = await resendConfirmation(e, { userId: a.user_id });
      if(!err) markConfSent(a.user_id);
      accToast(err ? 'Changed. The confirmation email could not go yet: ' + err : 'Changed, and the confirmation email went to ' + e + '.');
    }else accToast('Sign-in email changed to ' + e + '.');
    await reloadCompanies(); await loadAccounts(true);
  }
}
async function accUpload(kind, input){
  const a = accCur(); const f = input.files && input.files[0]; input.value = '';
  if(!a || !f || ACC.busy) return;
  if(!/^image\/(png|jpeg|webp)$/.test(f.type)){ tell('Use a PNG, JPEG or WebP picture.'); return; }
  if(f.size > 4 * 1024 * 1024){ tell('That picture is over 4 MB.'); return; }
  ACC.busy = true;
  try{
    const slug = await accSlug(a); if(!slug) return;
    const url = kind === 'logo' ? await uploadImage(f) : await uploadCover(f);
    if(!url){ tell('The upload did not go through. Try a smaller picture.'); return; }
    const err = await updateCompany(slug, kind === 'logo' ? { logo: url } : { cover_url: url });
    if(err){ tell('Could not save it: ' + err); return; }
    if(kind === 'logo') await adminUpdateProfile(a.user_id, { photo_url: url });
    accToast(kind === 'logo' ? 'Logo saved.' : 'Banner saved.');
  }finally{ ACC.busy = false; }
  await loadAccounts(true);
}
/* one at a time, a little apart, so the mail service does not throttle us */
async function resendAllUnconfirmed(){
  const todo = ACC.list.filter(a => a.confirmed === false && !a.suspended_at && a.signin_email);
  if(!todo.length || ACC.busy) return;
  if(!await askConfirm('Send the confirmation email again to ' + todo.length + ' unconfirmed account' + (todo.length === 1 ? '' : 's') + '?', { danger: false })) return;
  const btn = $('acc-resend-all');
  ACC.busy = true; btn.disabled = true;
  const failed = [];
  try{
    for(const [i, a] of todo.entries()){
      btn.textContent = 'Sending ' + (i + 1) + ' of ' + todo.length + '…';
      const err = await resendConfirmation(a.signin_email, { userId: a.user_id });
      if(err) failed.push(a.signin_email + ': ' + err); else markConfSent(a.user_id);
      if(i < todo.length - 1) await new Promise(r => setTimeout(r, 1200));
    }
  }finally{ ACC.busy = false; btn.disabled = false; renderAccountList(); }
  if(failed.length) tell('Sent ' + (todo.length - failed.length) + ' of ' + todo.length + '. Not sent:\n' + failed.join('\n'));
  else accToast('Confirmation emails sent again to ' + todo.length + ' accounts.');
}

/* ---- Manage Clubs (Jacob, 2026-10-12): approve and manage club pages ----
   New clubs arrive Pending (the database sets it) and sort first. Approve
   puts the club on the Global Club List and tells its owner; Deny keeps it
   off. Suspend and Delete work the same as on All Profiles. */
let allClubs = [];
async function reloadClubs(){
  const body = $('clubs-body');
  allClubs = await fetchAdminClubs();
  allClubs.forEach(c => { notePic(c.handle, c.logo); notePic(c.slug, c.logo); });
  clubSlugs = new Set(allClubs.map(c => c.slug));
  const order = { Pending: 0, Approved: 1, Denied: 2 };
  allClubs.sort((a, b) => (order[a.club_status] ?? 9) - (order[b.club_status] ?? 9));
  const waiting = allClubs.filter(c => c.club_status === 'Pending').length;
  if($('clubs-hint')) $('clubs-hint').textContent = waiting
    ? waiting + (waiting === 1 ? ' project waiting for approval' : ' projects waiting for approval')
    : 'Every Project Page. Approve To Put A Project On The Global Projects List, Deny To Keep It Off';
  const n = a => (Array.isArray(a) ? a : []).filter(x => x && ((x.name || '').trim() || (x.handle || '').trim())).length;
  if(body) body.innerHTML = allClubs.map(c => `
    <tr class="${c.club_status === 'Pending' ? 'row-waiting' : ''}">
      ${whoCell(c.name, `<a href="/${esc(c.handle || c.slug)}" target="_blank" rel="noopener"><b>${esc(c.name)}</b></a>`, `<span class="cell-muted">circuits.com/${esc(c.handle || c.slug)}</span>`, [c.handle, c.slug], c.logo)}
      <td>${esc(c.college_name || 'none')}</td>
      <td>${esc(c.contact || 'none')}${c.phone ? '<br><span class="cell-muted">' + esc(c.phone) + '</span>' : ''}</td>
      <td class="cell-muted">${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : 'none'}</td>
      <td class="cell-muted">${n(c.members)} team members</td>
      <td>${(c.keywords || []).length ? c.keywords.map(k => `<span class="kw-tag${k.status === 'Approved' ? '' : ' kw-off'}" title="${esc(k.status)}">${esc(k.keyword)}</span>`).join(' ') : '<span class="cell-muted">none yet</span>'}</td>
      <td data-parts-for="${esc(c.slug)}" class="cell-muted">0</td>
      <td class="cell-muted">${new Date(c.created_at).toLocaleDateString()}</td>
      <td>${c.suspended_at ? '<b>Suspended</b>' : c.club_status === 'Pending' ? '<b>Pending</b>' : esc(c.club_status)}</td>
      <td class="row-actions">
        ${c.club_status !== 'Approved' ? `<button class="mini-btn green" onclick="setClubStatusUI('${esc(c.slug)}', 'Approved')">Approve</button>` : ''}
        ${c.club_status !== 'Denied' ? `<button class="mini-btn" onclick="setClubStatusUI('${esc(c.slug)}', 'Denied')">Deny</button>` : ''}
        ${c.suspended_at
          ? `<button class="mini-btn green" onclick="setSuspended('${esc(c.slug)}', false)">Reinstate</button>`
          : `<button class="mini-btn" onclick="setSuspended('${esc(c.slug)}', true)">Suspend</button>`}
        <button class="mini-btn danger" onclick="deleteCompanyUI('${esc(c.slug)}')">Delete</button>
      </td></tr>`).join('');
  if($('clubs-adm-empty')) $('clubs-adm-empty').style.display = allClubs.length ? 'none' : 'block';
  renderDirProjects();
  renderClubApps();
  await renderClubPeople();
  reloadClubProjects();
  paintPics();
  if(allApps.length) renderAll();
  updateReviewBadges();
}
async function setClubStatusUI(slug, status){
  const c = allClubs.find(x => x.slug === slug);
  const name = c ? c.name : 'this club';
  if(status === 'Denied' && !await askConfirm('Deny ' + name + '? It stays off the Global Club List and its owner gets a message saying so. The page itself stays as it is.')) return;
  const err = await setClubStatus(slug, status);
  if(err){ tell('Could not do that: ' + err); return; }
  if(typeof toast === 'function') toast(name + (status === 'Approved' ? ' is approved and on the Global Club List.' : status === 'Denied' ? ' was denied.' : ' is back under review.'), true);
  await reloadClubs();
}

/* Talent Access retired 2026-09-13: Recruiting is free, any signed-in account
   views a recruit's details. companies.talent_access_until stays, unused. */

/* ---- Upgrade Applications: badge / banner / locked position, asked from Listings ----
   A Trust Badge request carries the label and colour the company chose;
   Approve applies exactly that to the listing, Deny closes the request and
   tells the company. Payment is taken outside the site first. */
const UPGRADE_NAMES = { badge: 'Trust Badge', banner: 'Sponsor banner', lock: 'Locked position' };
let openUpgrades = [];
async function reloadUpgrades(){
  const body = $('upgrades-body'); if(!body) return;
  openUpgrades = await fetchUpgradeRequests();
  const mine = openUpgrades.filter(r => !clubSlugs.has(r.company_slug));
  body.innerHTML = mine.map(upgradeRow).join('');
  $('upgrades-empty').style.display = mine.length ? 'none' : 'block';
  renderClubUpgrades();
  updateReviewBadges();
}
function upgradeRow(r){
  return `
    <tr class="row-waiting">
      ${withBot(coCell(r.company || r.company_slug, r.company_handle), r.company_slug, r.company_handle)}
      <td>${esc(r.keyword || 'none')}</td>
      <td><b>${esc(UPGRADE_NAMES[r.kind] || r.kind)}</b></td>
      <td>${r.kind === 'badge' ? `<span class="lb" style="${badgeStyle(r.badge_color)}">${esc(r.badge_text || '')}</span>` : r.kind === 'lock' ? 'Spot chosen on Approve' : 'Exclusive banner'}</td>
      <td class="cell-muted">${new Date(r.created_at).toLocaleDateString()}</td>
      <td class="row-actions">
        <button class="mini-btn green" onclick="approveUpgrade('${esc(r.id)}')">Approve</button>
        <button class="mini-btn danger" onclick="denyUpgrade('${esc(r.id)}')">Deny</button>
      </td></tr>`;
}
async function approveUpgrade(id){
  const r = openUpgrades.find(u => u.id === id); if(!r) return;
  const l = allApps.find(a => a.id === r.application_id);
  if(!l){ tell('That listing is gone.'); return; }
  let fields;
  if(r.kind === 'badge'){
    fields = { badge: { text: (r.badge_text || '').slice(0, 18), color: hexColor(r.badge_color) } };
    if(!fields.badge.text){ tell('This request has no badge label. Deny it and ask the company to request again.'); return; }
  }else if(r.kind === 'banner'){
    if(bannerConflict({ ...l, banner: true })){ tell('Blocked: "' + (l.keyword || '') + '" already has a live Exclusive Sponsor banner. Remove that one first.'); return; }
    fields = { banner: true };
  }else{
    const raw = await askText('Lock ' + l.company + ' to which spot on “' + (l.keyword || '') + '”? (1 = top)', '1');
    if(raw === null) return;
    const n = parseInt(raw, 10);
    if(!(n >= 1 && n <= 99)){ tell('Please enter a number from 1 to 99.'); return; }
    fields = { locked_position: n };
  }
  if(!await askConfirm('Approve this ' + UPGRADE_NAMES[r.kind] + ' for ' + l.company + '? Only do this once payment is taken. It goes live now.')) return;
  if(deciding) return; deciding = true;
  try{ await approveUpgradeNow(id, r, l, fields); } finally { deciding = false; }
}
async function approveUpgradeNow(id, r, l, fields){
  const err = await updateApplication(l.id, fields);
  if(err){
    tell(/duplicate|unique|23505/i.test((err.message || '') + (err.code || ''))
      ? 'That spot on “' + (l.keyword || '') + '” is already locked by another company.'
      : 'Could not apply that: ' + (err.message || err));
    return;
  }
  const derr = await handleUpgradeRequest(id, 'Approved');
  if(derr) tell('Applied, but the request could not be closed: ' + derr);
  await reload(); await reloadUpgrades();
}
async function denyUpgrade(id){
  const r = openUpgrades.find(u => u.id === id); if(!r) return;
  if(!await askConfirm('Deny this ' + UPGRADE_NAMES[r.kind] + ' request? The company is told it was not approved.')) return;
  const err = await handleUpgradeRequest(id, 'Denied');
  if(err){ tell('Could not do that: ' + err); return; }
  await reloadUpgrades();
}

/* ---- send a message: staff-written notification into one or many inboxes ---- */
/* Specific users: one input per person, + adds a row, × removes one (never the last). */
const ntUsers = $('nt-users');
if(ntUsers) ntUsers.addEventListener('click', e => {
  const add = e.target.closest('[data-adduser]'), rm = e.target.closest('[data-rmuser]');
  if(add){
    const row = ntUsers.querySelector('.nt-user').cloneNode(true);
    row.querySelector('input').value = '';
    ntUsers.insertBefore(row, add); row.querySelector('input').focus();
  }
  if(rm){
    const rows = ntUsers.querySelectorAll('.nt-user');
    if(rows.length > 1) rm.closest('.nt-user').remove(); else rows[0].querySelector('input').value = '';
  }
});
function ntUserList(){ return Array.from(document.querySelectorAll('#nt-users .nt-user-in')).map(i => i.value.trim()).filter(Boolean); }
function notifyAudienceUI(){
  const a = $('nt-aud').value;
  $('nt-users-field').style.display = a === 'users' ? '' : 'none';
  $('nt-kw-field').style.display = a === 'keyword' ? '' : 'none';
}
async function sendNotificationUI(){
  const v = id => ($(id).value || '').trim();
  const aud = v('nt-aud'), subject = v('nt-subject'), body = v('nt-body'), link = v('nt-link'), msg = $('nt-msg');
  const to = aud === 'users' ? ntUserList().join(', ') : aud === 'keyword' ? 'keyword:' + v('nt-kw') : aud;
  const label = { users: 'those users', keyword: 'everyone listed under "' + v('nt-kw') + '"', companies: 'every account', individuals: 'every individual account', everyone: 'every user on the site' }[aud];
  if(!subject || !body || to === 'keyword:' || !to){ msg.textContent = 'Recipient, subject and message are all needed.'; return; }
  if(aud !== 'users' && !await askConfirm(`Send "${subject}" to ${label}? This cannot be recalled.`)) return;
  $('nt-send').disabled = true; msg.textContent = 'Sending…';
  const r = await sendNotification(to, subject, body, link);
  $('nt-send').disabled = false;
  if(r.error){ msg.textContent = 'Could not send: ' + r.error; return; }
  const missed = r.unknown.length ? ' Not found: ' + r.unknown.join(', ') + '.' : '';
  if(!r.sent){ msg.textContent = 'Nobody matched.' + (missed || ' Nothing is listed under that keyword yet.'); return; }
  msg.textContent = 'Sent to ' + r.sent + (r.sent === 1 ? ' inbox.' : ' inboxes.') + missed;
  ['nt-subject', 'nt-body', 'nt-link'].forEach(id => { $(id).value = ''; });
  document.querySelectorAll('#nt-users .nt-user').forEach((r, i) => { if(i) r.remove(); else r.querySelector('input').value = ''; });
}

/* ---- recruits (MVP2): people listed on the Talent Board ---- */
let allRecruits = [];
const kwChips = ks => (ks || []).length ? ks.map(k => `<span class="kw-tag${k.enabled === false ? ' kw-off' : ''}">${esc(k.keyword || k)}</span>`).join(' ') : '<span class="cell-muted">none yet</span>';
const recruitActs = r => (r.talent_status !== 'Approved' ? `<button class="mini-btn green" onclick="setRecruitStatus('${esc(r.user_id)}', 'Approved')">Approve</button>` : '')
  + (r.talent_status !== 'Denied' ? `<button class="mini-btn" onclick="setRecruitStatus('${esc(r.user_id)}', 'Denied')">Deny</button>` : '');
const jobActs = j => j.closed_at ? '' : `<button class="mini-btn green" onclick="approveJob('${esc(j.id)}')">Approve (30 days)</button><button class="mini-btn" onclick="closeJob('${esc(j.id)}')">Deny</button>`;
async function reloadRecruits(){
  if(!$('recruits-pend-body') && !$('md-hiring')) return;
  allRecruits = await fetchRecruits();
  /* switched-on and waiting first, then the rest by state */
  const order = { Pending: 0, Approved: 1, Denied: 2 };
  allRecruits.sort((a, b) => (b.talent_listed - a.talent_listed) || ((order[a.talent_status] ?? 9) - (order[b.talent_status] ?? 9)));
  const row = r => `
    <tr>
      ${withBot(whoCell(r.display_name || r.handle, `<a href="/${esc(r.handle)}" target="_blank" rel="noopener">${esc(r.display_name || r.handle)}</a>`, `<span class="cell-muted">circuits.com/${esc(r.handle)}</span>`, [r.handle], r.photo_url), r.user_id)}
      <td>${esc(r.title || 'none')}${r.years == null ? '' : '<br><span class="cell-muted">' + r.years + ' years</span>'}</td>
      <td>${kwChips(r.keywords)}</td>
      <td class="cell-muted">${new Date(r.updated_at).toLocaleDateString()}</td>
      <td class="row-actions">${recruitActs(r)}</td></tr>`;
  const wait = allRecruits.filter(r => r.talent_listed && r.talent_status === 'Pending');
  if($('recruits-pend-body')){ $('recruits-pend-body').innerHTML = wait.map(row).join(''); $('recruits-pend-empty').style.display = wait.length ? 'none' : 'block'; }
  renderDirHiring(); updateReviewBadges();
}
async function setRecruitStatus(userId, status){
  const r = allRecruits.find(x => x.user_id === userId);
  const who = r ? (r.display_name || r.handle) : 'this person';
  if(status === 'Denied' && !await askConfirm('Deny ' + who + '? They leave the Talent Board and get a message saying so. Their profile stays as it is.')) return;
  const err = await setTalentStatus(userId, status);
  if(err){ tell('Could not do that: ' + err); return; }
  await reloadRecruits();
}

/* ---- jobs (MVP2): free; live for 30 days per approval, recorded by staff ---- */
let allJobs = [];
function jobState(j){
  if(j.closed_at) return 'Paused';
  if(j.paid_until && new Date(j.paid_until) > new Date()) return 'Live until ' + new Date(j.paid_until).toLocaleDateString();
  if(j.paid_until) return 'Expired';
  return 'Awaiting approval';
}
async function reloadJobs(){
  if(!$('jobs-pend-body') && !$('md-hiring')) return;
  allJobs = await fetchAllJobs();
  const row = j => `
    <tr>
      ${withBot(whoCell(j.company_name, `<a href="/${esc(j.company_handle || j.company_slug)}" target="_blank" rel="noopener">${esc(j.company_name)}</a>`, `<span class="cell-muted">${j.company_handle ? 'circuits.com/' + esc(j.company_handle) : 'no username yet'}</span>`, [j.company_handle, j.company_slug], j.company_logo), j.company_slug, j.company_handle)}
      <td><b>${esc(j.title)}</b>${j.location ? '<br><span class="cell-muted">' + esc(j.location) + '</span>' : ''}</td>
      <td class="cell-muted">${esc((j.keywords || []).join(', ') || 'none')}</td>
      <td class="cell-muted">${new Date(j.created_at).toLocaleDateString()}</td>
      <td class="row-actions">${jobActs(j)}</td></tr>`;
  const wait = allJobs.filter(j => jobState(j) === 'Awaiting approval');
  if($('jobs-pend-body')){ $('jobs-pend-body').innerHTML = wait.map(row).join(''); $('jobs-pend-empty').style.display = wait.length ? 'none' : 'block'; }
  renderDirHiring(); updateReviewBadges();
}
async function approveJob(id){
  const j = allJobs.find(x => x.id === id);
  const from = Math.max(Date.now(), j && j.paid_until ? new Date(j.paid_until).getTime() : 0);
  const err = await updateJob(id, { paid_until: new Date(from + 30 * 864e5).toISOString() });
  if(err){ tell('Could not do that: ' + err); return; }
  await reloadJobs();
}
async function closeJob(id){
  const j = allJobs.find(x => x.id === id);
  if(!await askConfirm('Deny ' + (j ? '"' + j.title + '"' : 'this job') + '? It is paused, comes off the Job Board, and the company gets a message. They can switch it back to Live from their dashboard.')) return;
  const err = await updateJob(id, { closed_at: new Date().toISOString() });
  if(err){ tell('Could not do that: ' + err); return; }
  await reloadJobs();
}

/* Deletion is final: the company row, its listings, jobs, reviews and requests
   all go. Typing the exact name is the confirmation; a reason goes in the log. */
async function deleteCompanyUI(slug){
  const co = allCompanies.find(c => c.slug === slug) || allClubs.find(c => c.slug === slug);
  const name = co ? co.name : slug;
  const typed = await askText('Delete ' + name + ' for good? This removes the company page, every keyword listing, job post, review and request it has. The owner keeps their sign-in.\n\nType the company name exactly to confirm:');
  if(typed === null) return;
  if(typed.trim() !== name.trim()){ tell('The name did not match. Nothing was deleted.'); return; }
  const reason = await askText('Reason (goes in the permanent audit log):');
  if(reason === null) return;
  const err = await deleteCompany(slug, reason);
  if(err){ tell('Could not delete: ' + err); return; }
  if(typeof toast === 'function') toast(name + ' was deleted.', true);
  await reloadCompanies(); await reloadClubs(); reload();
}

async function setSuspended(slug, suspend){
  const co = allCompanies.find(c => c.slug === slug) || allClubs.find(c => c.slug === slug);
  const name = co ? co.name : slug;
  /* A reason is required going in, because the audit entry is permanent and a
     bare "suspended" tells nobody anything six months later. */
  const reason = await askText(
    (suspend ? 'Suspend ' : 'Reinstate ') + name + '.\n\n'
    + (suspend
        ? 'This hides the listing from the directory and from search, and blocks the owner from editing it. Nothing is deleted.\n\nWhy?'
        : 'This puts the listing back in the directory.\n\nWhy?'));
  if(reason === null) return;
  if(!reason.trim()){ tell('Please give a reason. It goes in the permanent audit log.'); return; }
  const err = await suspendCompany(slug, suspend, reason.trim());
  if(err){ tell('Could not do that: ' + err); return; }
  if(typeof toast === 'function') toast(name + (suspend ? ' is suspended.' : ' is reinstated.'), true);
  await reloadCompanies();
  await reloadClubs();
  await reloadAudit();
}

/* ---- audit log ---- */
async function reloadAudit(){
  const rows = await fetchSecurityLog(100);
  $('audit-body').innerHTML = rows.map(r => `
    <tr>
      <td class="cell-muted nowrap">${new Date(r.at).toLocaleString()}</td>
      <td class="cell-muted">${esc(r.actor || 'system')}</td>
      <td><b>${esc(r.action)}</b></td>
      <td class="cell-muted">${esc(r.target || '')}</td>
      <td class="cell-muted" style="max-width:320px">${esc(
        r.detail && r.detail.reason ? r.detail.reason
          : r.detail ? JSON.stringify(r.detail) : '')}</td>
    </tr>`).join('');
  $('audit-empty').style.display = rows.length ? 'none' : 'block';
}

/* ---- where accounts are (Jacob, 2026-12-21) ----
   A world map shaded by how many accounts each country holds. Accounts have
   no country column, so each is placed from its clues, best first: the place
   it typed, the country of the IP it signs in from, its phone's country code,
   a country web or email domain. The map file (assets/world-map.json, from
   tools/build-world-map.js) loads only when the panel scrolls into view.
   ponytail: word and prefix tests; add a country column if staff start
   correcting them by hand. */
const MAP = { data: null, rows: [], jailed: false, pick: null };
const US_STATES = 'alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma oregon pennsylvania tennessee texas utah vermont virginia washington wisconsin wyoming'.split(' ');
const US_CODES = 'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' ');
const PLACE_ALIASES = [['united states', 'US'], ['usa', 'US'], ['u.s.a', 'US'], ['america', 'US'], ['new york', 'US'], ['united kingdom', 'GB'], ['uk', 'GB'], ['england', 'GB'], ['scotland', 'GB'], ['wales', 'GB'],
  ['south korea', 'KR'], ['korea', 'KR'], ['viet nam', 'VN'], ['vietnam', 'VN'], ['turkiye', 'TR'], ['türkiye', 'TR'], ['turkey', 'TR'], ['russia', 'RU'], ['uae', 'AE'], ['dubai', 'AE'], ['taiwan', 'TW'], ['hong kong', 'HK'], ['macau', 'MO']];
const GENERIC_TLD = new Set(['io', 'co', 'ai', 'me', 'tv', 'cc', 'to', 'fm', 'gg', 'ly', 'sh', 'ws', 'la', 'so', 'is', 'it', 'am', 'im', 'xyz']);

function placeAccount(r, d){
  const t = ' ' + (r.place || '').toLowerCase().replace(/[^a-z\u00c0-\u024f.]+/g, ' ') + ' ';
  if(t.trim()){
    // longest names first, so "Hong Kong" wins over "China" and "Niger" never matches "Nigeria"
    const names = (d.byName = d.byName || PLACE_ALIASES.concat(Object.entries(d.names).map(([c, n]) => [n.toLowerCase(), c])).sort((a, b) => b[0].length - a[0].length));
    for(const [n, c] of names) if(t.includes(' ' + n + ' ')) return [c, 'address'];
    if(US_STATES.some(s => t.includes(' ' + s + ' '))) return ['US', 'address'];
    const m = (r.place || '').match(/,\s*([A-Z]{2})\b/);
    if(m && US_CODES.includes(m[1])) return ['US', 'address'];
  }
  if(r.ip_country && d.names[r.ip_country]) return [r.ip_country, 'IP'];
  const ph = (r.phone || '').trim();
  if(/^(\+|00)/.test(ph)){
    const digits = ph.replace(/^00/, '').replace(/\D/g, '');
    for(let k = 4; k >= 1; k--) if(d.dial[digits.slice(0, k)]) return [d.dial[digits.slice(0, k)], 'phone'];
  }
  for(const host of [r.web_host, r.email_domain]){
    const tld = (host || '').split('.').pop();
    if(tld && tld.length === 2 && !GENERIC_TLD.has(tld)){ const c = tld === 'uk' ? 'GB' : tld.toUpperCase(); if(d.names[c]) return [c, 'domain']; }
  }
  return [null, null];
}

async function reloadAccountMap(){
  const box = $('acct-map'); if(!box) return;
  try {
    if(!MAP.data){ const res = await fetch('/assets/world-map.json'); MAP.data = await res.json(); }
  } catch(e){ box.innerHTML = '<div class="empty-line">The map could not load.</div>'; return; }
  MAP.rows = (await fetchAccountMap()).map(r => { const [code, how] = placeAccount(r, MAP.data); return { ...r, code, how }; });
  drawAccountMap();
}

function drawAccountMap(){
  const d = MAP.data, box = $('acct-map'), list = $('acct-map-list'), note = $('acct-map-note');
  const rows = MAP.rows.filter(r => MAP.jailed || r.status !== 'jailed');
  const count = {}, how = {};
  for(const r of rows){ if(r.code) count[r.code] = (count[r.code] || 0) + 1; how[r.how || 'unknown'] = (how[r.how || 'unknown'] || 0) + 1; }
  const max = Math.max(1, ...Object.values(count));
  // one hue, light to dark; log so one big country does not wash out the rest
  const RAMP = ['#e4efcf', '#c5dd9b', '#9cc35e', '#6f9d2c', '#4a7410', '#2f4a00'];
  const fill = n => !n ? '#eceff2' : max === 1 ? RAMP[RAMP.length - 1] : RAMP[Math.round(Math.log(n) / Math.log(max) * (RAMP.length - 1))];
  const label = c => `${esc(d.names[c] || c)}: ${count[c] || 0} account${count[c] === 1 ? '' : 's'}`;
  box.innerHTML = `<svg viewBox="0 0 ${d.w} ${d.h}" role="img" aria-label="World map of accounts by country">
    ${Object.entries(d.paths).map(([c, p]) => `<path d="${p}" fill="${fill(count[c])}" data-cc="${c}" class="${MAP.pick === c ? 'on' : ''}"><title>${label(c)}</title></path>`).join('')}
    ${Object.entries(d.dots).filter(([c]) => count[c]).map(([c, [x, y]]) => `<circle cx="${x}" cy="${y}" r="5" fill="${fill(count[c])}" data-cc="${c}" class="${MAP.pick === c ? 'on' : ''}"><title>${label(c)}</title></circle>`).join('')}
  </svg>
  <div class="amap-legend"><span>1</span><i style="background:linear-gradient(90deg,${RAMP.join(',')})"></i><span>${max}</span><span class="cell-muted">accounts</span></div>`;
  const ranked = Object.entries(count).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  list.innerHTML = ranked.map(([c, n]) => `<button type="button" class="amap-row${MAP.pick === c ? ' on' : ''}" data-cc="${c}">
      <span class="amap-name">${flag(c)}${esc(d.names[c] || c)}</span><span class="amap-bar"><i style="width:${Math.max(4, n / max * 100)}%"></i></span><b>${n}</b></button>`).join('')
    + (how.unknown ? `<div class="amap-row amap-unknown"><span class="amap-name">Unknown</span><span class="amap-bar"></span><b>${how.unknown}</b></div>` : '');
  const who = MAP.pick ? rows.filter(r => r.code === MAP.pick) : [];
  note.innerHTML = `${rows.length} accounts${MAP.jailed ? '' : ' (jailed left out)'}. Placed by address ${how.address || 0}, sign-in IP ${how.IP || 0}, phone ${how.phone || 0}, web domain ${how.domain || 0}; unknown ${how.unknown || 0}.`
    + (MAP.pick ? `<div class="amap-who"><b>${esc(d.names[MAP.pick] || MAP.pick)}:</b> ${who.map(r => r.handle ? `<a href="/${encodeURIComponent(r.handle)}" target="_blank" rel="noopener">${esc(r.handle)}</a> <span class="cell-muted">(${esc(r.how)})</span>` : '').filter(Boolean).join(', ')}</div>` : '');
}

document.addEventListener('click', e => {
  const t = e.target.closest('#acct-map [data-cc], #acct-map-list [data-cc]');
  if(!t) return;
  MAP.pick = MAP.pick === t.dataset.cc ? null : t.dataset.cc;
  drawAccountMap();
});
document.addEventListener('change', e => {
  if(e.target.id !== 'acct-map-jailed') return;
  MAP.jailed = e.target.checked; drawAccountMap();
});

/* ---- demand: what people looked for ----
   The whole reason for logging searches. A list of terms nobody could be sold
   is the sales list. (The "buyers waiting" list went with the capture form,
   2026-09-01.) */
let searchView = { days: 30, missedOnly: false };

async function reloadSearches(){
  const rows = await fetchTopSearches(searchView.days, searchView.missedOnly);
  $('searches-body').innerHTML = rows.map(r => `
    <tr>
      <td><b>${esc(r.term)}</b></td>
      <td>${r.searches}</td>
      <td>${r.misses > 0 ? '<b>' + r.misses + '</b>' : '0'}</td>
      <td class="cell-muted nowrap">${new Date(r.last_seen).toLocaleDateString()}</td>
      <td><a class="mini-btn" href="/results?q=${encodeURIComponent(r.term)}" target="_blank" rel="noopener">See it</a></td>
    </tr>`).join('');
  $('searches-empty').style.display = rows.length ? 'none' : 'block';
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-searches]');
  if(!b) return;
  searchView.missedOnly = b.dataset.searches === 'missed';
  document.querySelectorAll('[data-searches]').forEach(x => x.classList.toggle('active', x === b));
  reloadSearches();
});
document.addEventListener('change', e => {
  if(e.target.id !== 's-days') return;
  searchView.days = +e.target.value || 30;
  reloadSearches();
});

function syncControls(){ document.querySelectorAll('.list-controls').forEach(bar=>{ const p = panels[bar.dataset.panel]; if(!p) return; /* the searches bar keeps its own controls */ bar.querySelectorAll('.sort-btn').forEach(b=>b.classList.toggle('active', b.dataset.sort===p.sort)); const l = bar.querySelector('.lc-limit'); if(l) l.value = p.limit; }); } /* Opened from the Admin tab in the portal, not on page load: a company owner
   who is not staff never runs any of this, and never fetches any of it. */
/* Sub-tabs: one room at a time (Listings / Upgrades / Companies / Employment /
   Messages / Activity). Data still loads for every panel; only what is on screen changes. */
/* Profiles Admin / Club Admin (2026-10-19): a sub-tab belongs to one side,
   marked adm-club for the club side. Showing a sub-tab shows its side too. */
/* three groups since 2026-12-21: To Review, Directory (data-group profiles), Insights (activity) */
/* a panel with no sub-tab of its own (Send a notification) opens in whichever group is showing */
const sideOf = g => { const b = document.querySelector(`.adm-tab[data-adm="${g}"]`); return (b && b.dataset.group) || adminMode || 'profiles'; };
/* Patch notes (Jacob, 2026-12-31): each merged pull request is one update,
   so the list fills itself on every merge. The repository is public; GitHub
   allows 60 reads an hour per visitor without a key, plenty for staff.
   ponytail: newest 100 merges; page further if the list ever needs older ones. */
const PATCHES = { loaded: false };
async function loadPatchNotes(){
  const box = $('patch-list');
  try{
    const res = await fetch('https://api.github.com/repos/yurrjacob/circuits-directory/pulls?state=closed&sort=updated&direction=desc&per_page=100');
    if(!res.ok) throw new Error(res.status);
    const prs = (await res.json()).filter(p => p.merged_at).sort((a, b) => b.merged_at.localeCompare(a.merged_at));
    /* the PR write-up, minus its headings and the generated-by footer: lists, bold and code only */
    const md = t => esc(String(t || '').split(/\n(?:---|🤖)/)[0]).split('\n').filter(l => l.trim() && !/^#+\s/.test(l) && !/^https:\/\/claude\.ai\//.test(l.trim()))
      .map(l => l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>'))
      .map(l => /^\s*[-*] /.test(l) ? '<li>' + l.replace(/^\s*[-*] /, '') + '</li>' : '<p>' + l + '</p>').join('').replace(/((?:<li>.*?<\/li>)+)/g, '<ul>$1</ul>');
    /* one line per update, the newest open; click a line for its notes */
    box.innerHTML = prs.length ? prs.map((p, i) => `<details class="patch"${i ? '' : ' open'}>
        <summary><span class="patch-date">${new Date(p.merged_at).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span><b>${esc(p.title)}</b></summary>
        <div class="patch-body">${md(p.body)}<p><a class="patch-n" href="${esc(p.html_url)}" target="_blank" rel="noopener">Pull request #${p.number}</a></p></div></details>`).join('') : '<p class="empty-line">No updates yet.</p>';
  }catch(e){
    PATCHES.loaded = false;
    box.innerHTML = '<p class="empty-line">Patch notes did not load (GitHub may be busy). Open the tab again in a minute.</p>';
  }
}
function showAdminMode(mode){
  document.querySelectorAll('.adm-mode-btn').forEach(b => { const on = b.dataset.mode === mode; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
  const tab = document.getElementById('tab-admin'); if(tab){ tab.dataset.admMode = mode; tab.classList.toggle('adm-clubs', adminClub); }
  if(adminMode !== mode){ adminMode = mode; renderStats(); }
}
document.querySelectorAll('.adm-mode-btn').forEach(b => b.addEventListener('click', () => {
  const mode = b.dataset.mode;
  let last = ''; try{ last = localStorage.getItem('cx_admin_group_' + mode) || ''; }catch(e){}
  const first = document.querySelector(`.adm-tab[data-group="${mode}"]`);
  showAdminGroup(last && sideOf(last) === mode && document.querySelector(`.adm-tab[data-adm="${last}"]`) ? last : first.dataset.adm, true);
}));
/* old sub-tab names still open the tab that holds them now (links in
   notifications and bookmarks), since the 3-tab layout (Jacob, 2026-12-21) */
const ADM_MOVED = { accounts: 'companies', clubkw: 'clubapps', clubppl: 'clubs', clubproj: 'clubs', clubup: 'clubs' };
function showAdminGroup(g, fromClick){
  g = ADM_MOVED[g] || g;
  const club = g === 'clubs' || g === 'clubapps';
  if(club !== adminClub){ adminClub = club; renderStats(); }
  showAdminMode(sideOf(g));
  try{ localStorage.setItem('cx_admin_group_' + sideOf(g), g); }catch(e){}
  document.querySelectorAll('.adm-tab').forEach(b => b.classList.toggle('active', b.dataset.adm === g));
  document.querySelectorAll('#tab-admin .panel[data-adm]').forEach(p => p.classList.toggle('adm-on', p.dataset.adm === g));
  if(g === 'map' && !MAP.loaded){ MAP.loaded = true; reloadAccountMap(); }
  if(g === 'patches' && !PATCHES.loaded){ PATCHES.loaded = true; loadPatchNotes(); }
  if(g === 'companies') loadAccounts(true);
  if(g === 'stats') loadStats();
  try{ localStorage.setItem('cx_admin_group', g); }catch(e){}
  /* a reload stays on this sub-tab (Jacob, 2026-09-15): it rides in the
     address as #admin:<group>, the way the dashboard tabs do */
  if(fromClick){ try{ history.replaceState(null, '', '#admin:' + g); }catch(e){} }
}
window.showAdminGroup = showAdminGroup;
window.ADM_MOVED = ADM_MOVED;
document.querySelectorAll('.adm-tab').forEach(b => b.addEventListener('click', () => showAdminGroup(b.dataset.adm, true)));
let remembered = 'companies';
try{ remembered = localStorage.getItem('cx_admin_group') || remembered; }catch(e){}
showAdminGroup(document.querySelector(`.adm-tab[data-adm="${remembered}"]`) ? remembered : 'companies');

let started = false;
/* Review counts (Jacob, 2026-12-13): a red number on To Review and on each
   of its sub-tabs, counting what is waiting for a decision. Redrawn whenever
   any of the data behind them reloads, so approving one takes it off. */
function reviewCounts(){
  return {
    applications: pendingNew().length,
    rkw: pendingMore().length,
    upgrades: openUpgrades.filter(r => !clubSlugs.has(r.company_slug)).length,
    parts: partsPending().length,
    employment: allJobs.filter(j => jobState(j) === 'Awaiting approval').length
      + allRecruits.filter(r => r.talent_listed && r.talent_status === 'Pending').length,
    clubapps: allClubs.filter(c => c.club_status === 'Pending').length + allClubs.filter(c => c.program && !c.program_ok).length,
    rjail: jailWaiting().length
  };
}
function setCountBadge(btn, n, label){
  if(!btn) return;
  let b = btn.querySelector('.adm-count');
  if(!n){ if(b) b.remove(); return; }
  if(!b){ b = document.createElement('span'); b.className = 'adm-count'; btn.appendChild(b); }
  b.textContent = n > 99 ? '99+' : String(n);
  b.setAttribute('aria-label', n + ' ' + label);
}
function updateReviewBadges(){
  if(typeof document === 'undefined' || !document.querySelector) return;
  const c = reviewCounts();
  let total = 0;
  for(const [g, n] of Object.entries(c)){
    total += n;
    setCountBadge(document.querySelector(`.adm-tab[data-adm="${g}"]`), n, 'waiting');
  }
  setCountBadge(document.querySelector('.adm-mode-btn[data-mode="review"]'), total, 'waiting for review');
  /* the top-bar Admin button shows the same total (app.js) */
  if(typeof paintReviewCount === 'function') paintReviewCount(total);
  tidyReview();
}
/* To Review shows only what waits (2026-12-21): a panel with no rows hides,
   and a tab with nothing at all says so once */
function tidyReview(){
  for(const g of ['applications', 'rkw', 'upgrades', 'parts', 'employment', 'clubapps', 'rjail']){
    const ps = [...document.querySelectorAll(`#tab-admin .panel[data-adm="${g}"]`)];
    if(!ps.length) continue;
    ps.forEach(p => { p.classList.toggle('adm-idle', !p.querySelector('tbody tr, .rq-card')); });
    let none = document.querySelector(`#tab-admin .adm-none[data-adm="${g}"]`);
    if(!none){ none = document.createElement('div'); none.className = 'panel adm-none'; none.dataset.adm = g; none.innerHTML = '<div class="panel-body"><div class="empty-line">Nothing waiting here.</div></div>'; ps[ps.length - 1].after(none); }
    none.classList.toggle('adm-idle', ps.some(p => !p.classList.contains('adm-idle')));
    none.classList.toggle('adm-on', ps[0].classList.contains('adm-on'));
  }
}

/* ---- Directory browsers (2026-12-21) ----
   Listings, Parts and Projects work like Manage Accounts: search and filter
   on the left, pick one, manage it on the right. The right side reuses the
   row builders the old full tables used, so every button does what it did.
   To Review keeps only what waits for a decision. */
const MD = {};
const MD_SEARCH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
function mdSetup(id, cfg){
  const host = $(id); if(!host) return;
  let st = MD[id];
  if(!st){
    st = MD[id] = { q: '', filter: cfg.start || 'all', sel: null, origin: '', sort: (cfg.sorts && cfg.sorts[0][0]) || 'new' };
    host.innerHTML = `<div class="acc-bar"><div class="acc-search">${MD_SEARCH}<input type="search" placeholder="${esc(cfg.placeholder)}" aria-label="${esc(cfg.placeholder)}" autocomplete="off" data-md-q></div>
      <div class="acc-picks">${pickersHtml('', st.sort, cfg.sorts)}</div>
      <div class="acc-filters" role="group" aria-label="Filter" data-md-filters></div></div>
      <div class="acc-wrap"><div class="acc-list" role="listbox" aria-label="${esc(cfg.placeholder)}" data-md-list></div><div class="acc-editor" data-md-ed></div></div>`;
    host.querySelector('[data-md-q]').addEventListener('input', e => { st.q = e.target.value; mdRender(id); });
    host.querySelector('.acc-picks').addEventListener('change', e => { const k = e.target.dataset.pick; if(k){ st[k] = e.target.value; mdRender(id); } });
    host.querySelector('[data-md-filters]').addEventListener('click', e => { const b = e.target.closest('[data-md-f]'); if(b){ st.filter = b.dataset.mdF; mdRender(id); } });
    host.querySelector('[data-md-list]').addEventListener('click', e => { const b = e.target.closest('[data-md-open]'); if(b){ st.sel = b.dataset.mdOpen; mdRender(id); } });
  }
  Object.assign(st, cfg);
  mdRender(id);
}
function mdRender(id){
  const st = MD[id], host = $(id); if(!st || !host) return;
  const items = st.items().filter(i => !st.origin || i.origin === st.origin), q = st.q.trim().toLowerCase();
  const f = st.filters.find(x => x[0] === st.filter) || st.filters[0];
  const shown = sortItems(items.filter(f[2]).filter(i => !q || i.text.toLowerCase().includes(q)), st.sort, i => i.name, i => i.at, st.sorts);
  host.querySelector('[data-md-filters]').innerHTML = st.filters.map(([k, label, fn]) =>
    `<button type="button" class="acc-chip${f[0] === k ? ' on' : ''}" data-md-f="${k}" aria-pressed="${f[0] === k}">${label} <b>${items.filter(fn).length}</b></button>`).join('');
  host.querySelector('[data-md-list]').innerHTML = shown.length ? shown.map(i => `<button type="button" class="acc-item${i.key === st.sel ? ' on' : ''}${i.off ? ' off' : ''}" data-md-open="${esc(i.key)}" role="option" aria-selected="${i.key === st.sel}">
      ${avatarHtml(i.name, i.picKeys, i.pic)}<span class="acc-who"><b>${flag(i.cc)}${esc(i.name)}</b><span>${esc(i.sub || '')}</span><span class="acc-tags">${i.tags || ''}</span></span></button>`).join('')
    : '<div class="acc-empty">Nothing matches.</div>';
  const cur = items.find(i => i.key === st.sel);
  host.querySelector('[data-md-ed]').innerHTML = cur ? st.detail(cur) : `<div class="acc-empty">${esc(st.pick)}</div>`;
  paintPics();
}
/* the right side: a header, then titled tables */
const mdHead = (i, href, acts) => `<div class="acc-head">${avatarHtml(i.name, i.picKeys, i.pic).replace('acc-av', 'acc-av acc-av-lg')}
    <div class="acc-head-t"><h3>${flag(i.cc)}${esc(i.name)}</h3>${href ? `<p><a class="web-link" href="${esc(href)}" target="_blank" rel="noopener">circuits.com${esc(href)} &#8599;</a></p>` : ''}<div class="acc-tags">${i.tags || ''}</div></div>
    <div class="acc-head-acts">${acts || ''}</div></div>`;
const mdTable = (title, note, heads, rows, empty) => `<section class="acc-card"><h4>${title}${note ? ' <span class="cell-muted">' + note + '</span>' : ''}</h4>
    ${rows.length ? `<div class="table-scroll"><table class="dash-table"><thead><tr>${heads.map(h => '<th>' + h + '</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="cell-muted">${empty}</p>`}</section>`;
const tag = (t, cls) => `<span class="acc-tag ${cls || ''}">${t}</span>`;
function groupBy(rows, keyOf){
  const m = new Map();
  rows.forEach(r => { const k = keyOf(r); if(!m.has(k)) m.set(k, []); m.get(k).push(r); });
  return m;
}

/* Directory, Listings: one entry per company with live keywords */
const listingRow = l => `<tr class="${l.paused ? 'row-paused' : ''}"><td class="kw">${esc(l.keyword) || 'none'}</td><td>${esc(appPriceLabel(l))}</td>
    <td>${l.banner ? '<span class="badge sponsored">Yes</span>' : 'No'}</td><td>${badgeTag(l.badge)}</td>
    <td>${l.locked_position ? '<span class="badge sponsored">#' + l.locked_position + '</span>' : 'no'}</td>${actionsCell(l)}</tr>`;
function companyItems(rows, what){
  return [...groupBy(rows, r => r.company_slug || r.company).entries()].map(([key, list]) => {
    const l = list[0], n = list.length;
    return { key, rows: list, origin: originForSlug(l.company_slug), at: list.map(x => x.created_at).sort()[0], name: l.company || key, sub: l.company_handle ? 'circuits.com/' + l.company_handle : 'no username yet', handle: l.company_handle,
      picKeys: [l.company_handle, l.company_slug], pic: l.logo,
      tags: tag(n + ' ' + what + (n === 1 ? '' : 's'), 'ok') + (list.some(x => x.banner) ? tag('Banner', 'new') : '') + (list.some(x => x.badge) ? tag('Badge', 'new') : '')
        + (list.some(x => x.locked_position) ? tag('Locked', 'warn') : '') + (list.some(x => x.paused) ? tag('Paused', 'bad') : ''),
      text: [l.company, l.company_handle, l.email, ...list.map(x => x.keyword)].join(' ') };
  });
}
function renderDirListings(){
  mdSetup('md-listings', {
    placeholder: 'Search company or keyword', pick: 'Pick a company on the left to manage its keywords.',
    items: () => companyItems(approved(), 'keyword'),
    filters: [['all', 'All', () => true], ['banner', 'Banner', i => i.rows.some(x => x.banner)], ['badge', 'Badge', i => i.rows.some(x => x.badge)],
      ['locked', 'Locked', i => i.rows.some(x => x.locked_position)], ['paused', 'Paused', i => i.rows.some(x => x.paused)]],
    detail: i => mdHead(i, i.handle ? '/' + i.handle : '') + mdTable('Keywords', i.rows.length + ' live', ['Keyword', 'Fee', 'Banner', 'Badge', 'Lock', 'Actions'],
      sortRows(i.rows, 'keyword').map(listingRow), 'No live keywords.')
  });
}
/* Directory, Parts: one entry per company with live part numbers */
const partRow = l => `<tr class="${l.paused ? 'row-paused' : ''}"><td class="kw part-no">${esc(l.keyword) || 'none'}</td>
    <td class="cell-muted">${l.created_at ? new Date(l.created_at).toLocaleDateString() : ''}</td>
    <td class="row-actions"><button class="mini-btn" onclick="editListing('${l.id}')">Edit</button>
      <button class="mini-btn" onclick="togglePause('${l.id}')">${l.paused ? 'Unpause' : 'Pause'}</button>
      <button class="mini-btn danger" onclick="removeListing('${l.id}')">Remove</button></td></tr>`;
function renderDirParts(){
  mdSetup('md-parts', {
    placeholder: 'Search company or part number', pick: 'Pick a company on the left to manage its part numbers.',
    items: () => companyItems(partsApproved(), 'part'),
    filters: [['all', 'All', () => true], ['paused', 'Paused', i => i.rows.some(x => x.paused)]],
    detail: i => mdHead(i, i.handle ? '/' + i.handle : '') + mdTable('Part numbers', i.rows.length + ' live', ['Part number', 'Added', 'Actions'],
      sortRows(i.rows, 'keyword').map(partRow), 'No live part numbers.')
  });
}
/* Directory, Projects: every project page, with its details, badge,
   keywords, team and showcase on the right */
const showcaseRow = p => {
  const parts = (Array.isArray(p.parts) ? p.parts : []).filter(x => x && (x.name || '').trim()).length;
  return `<tr class="${p.published === false ? 'row-paused' : ''}"><td><a href="/${esc(clubHandle(p.company_slug) || p.company_slug)}#project-${esc(String(p.id))}" target="_blank" rel="noopener"><b>${esc(p.title)}</b></a>${p.year ? ` <span class="cell-muted">${esc(p.year)}</span>` : ''}</td>
    <td><b>${parts}</b></td><td>${p.published === false ? 'Hidden' : 'Shown'}</td>
    <td class="row-actions"><button class="mini-btn" onclick="toggleProjectUI('${esc(String(p.id))}')">${p.published === false ? 'Show' : 'Hide'}</button>
      <button class="mini-btn danger" onclick="deleteProjectUI('${esc(String(p.id))}')">Delete</button></td></tr>`;
};
function projectDetail(i){
  const c = i.c, s = esc(c.slug);
  const acts = (c.club_status !== 'Approved' ? `<button class="mini-btn green" onclick="setClubStatusUI('${s}', 'Approved')">Approve</button>` : '')
    + (c.club_status !== 'Denied' ? `<button class="mini-btn" onclick="setClubStatusUI('${s}', 'Denied')">Deny</button>` : '')
    + (c.suspended_at ? `<button class="mini-btn green" onclick="setSuspended('${s}', false)">Reinstate</button>` : `<button class="mini-btn" onclick="setSuspended('${s}', true)">Suspend</button>`)
    + `<button class="mini-btn danger" onclick="deleteCompanyUI('${s}')">Delete</button>`;
  const kws = allApps.filter(a => isClubApp(a) && a.company_slug === c.slug && a.status === 'Approved');
  const team = clubPeopleRows().filter(r => r.c.slug === c.slug);
  const builds = allProjects.filter(p => p.company_slug === c.slug);
  return mdHead(i, '/' + (c.handle || c.slug), acts)
    + `<section class="acc-card"><h4>Details</h4><dl class="acc-facts">
        <div><dt>Organization</dt><dd>${esc(c.college_name || 'none')}</dd></div>
        <div><dt>Contact</dt><dd>${esc(c.contact || 'none')}${c.phone ? '<br>' + esc(c.phone) : ''}</dd></div>
        <div><dt>Email</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : 'none'}</dd></div>
        <div><dt>Created</dt><dd>${new Date(c.created_at).toLocaleDateString()}</dd></div></dl>
        ${c.club_status === 'Approved' ? '' : '<p class="acc-note">Waiting for a decision. Its full application is in To Review, Projects.</p>'}</section>`
    + (c.club_status === 'Approved' ? mdTable('Edit details', '', ['Organization', 'Circuits URL', 'Contact', 'Email', 'Phone', 'Website', 'Applied', 'Project Badge', 'State', 'Actions'], [clubAppRow(c, false)], '') : '')
    + mdTable('Badge', '', ['Project', 'Badge', 'Preview', 'Status', 'Actions'], [projectBadgeRow(c)], '')
    + mdTable('Keywords', kws.length + ' live', ['Project', 'Keyword', 'Banner', 'Badge', 'Lock', 'Actions'], sortRows(kws, 'keyword').map(extrasRow), 'No live keywords.')
    + mdTable('Team members', team.length + '', ['Organization', 'Name', 'Role', 'Email', 'Confirmed', 'Actions'], team.map(r => personRow(r, false)), 'No team members yet.')
    + mdTable('Showcase', builds.length + ' build' + (builds.length === 1 ? '' : 's'), ['Build', '# of Parts', 'Shown', 'Actions'], builds.map(showcaseRow), 'No showcase builds yet.');
}
function renderDirProjects(){
  mdSetup('md-projects', {
    placeholder: 'Search project, organization or email', pick: 'Pick a project on the left to manage it.',
    items: () => allClubs.map(c => {
      const b = (c.club_badge || {}).text;
      return { key: c.slug, c, origin: originForSlug(c.slug), at: c.created_at, name: c.name || c.slug, sub: c.college_name || 'circuits.com/' + (c.handle || c.slug), picKeys: [c.handle, c.slug], pic: c.logo, off: !!c.suspended_at,
        tags: (c.suspended_at ? tag('Suspended', 'bad') : c.club_status === 'Approved' ? tag('Live', 'ok') : c.club_status === 'Denied' ? tag('Denied', 'bad') : tag('Pending', 'warn')) + (b ? tag(esc(b), 'new') : ''),
        text: [c.name, c.handle, c.college_name, c.contact, c.email].join(' ') };
    }),
    filters: [['all', 'All', () => true], ['live', 'Live', i => i.c.club_status === 'Approved' && !i.c.suspended_at], ['pending', 'Pending', i => i.c.club_status === 'Pending'],
      ['denied', 'Denied', i => i.c.club_status === 'Denied'], ['suspended', 'Suspended', i => !!i.c.suspended_at]],
    detail: projectDetail
  });
}

/* Directory, Hiring (2026-12-21): Talent Board people and job posts in one
   pick list. Waiting ones also show in To Review, Job posts. */
const TALENT_STATE = { Approved: ['Listed', 'ok'], Pending: ['Waiting', 'warn'], Denied: ['Denied', 'bad'] };
function renderDirHiring(){
  mdSetup('md-hiring', {
    placeholder: 'Search person, company, job or keyword', pick: 'Pick a person or a job on the left.',
    items: () => allRecruits.map(r => {
      const [st, cls] = r.talent_listed ? (TALENT_STATE[r.talent_status] || [r.talent_status, '']) : ['Not switched on', ''];
      return { key: 'p:' + r.user_id, r, origin: originOf(r.user_id), at: r.updated_at, name: r.display_name || r.handle, sub: r.title || 'circuits.com/' + r.handle, picKeys: [r.handle], pic: r.photo_url,
        off: !r.talent_listed, tags: tag('Talent Board') + tag(st, cls), text: [r.display_name, r.handle, r.title, ...(r.keywords || []).map(k => k.keyword)].join(' ') };
    }).concat(allJobs.map(j => {
      const st = jobState(j);
      return { key: 'j:' + j.id, j, origin: originForSlug(j.company_slug), at: j.created_at, name: j.title, sub: j.company_name, picKeys: [j.company_handle, j.company_slug], pic: j.company_logo, off: !!j.closed_at,
        tags: tag('Job') + tag(st.replace(/ until .*/, ''), st.startsWith('Live') ? 'ok' : st === 'Awaiting approval' ? 'warn' : 'bad'), text: [j.title, j.company_name, j.location, ...(j.keywords || [])].join(' ') };
    })),
    filters: [['all', 'All', () => true], ['talent', 'Talent Board', i => !!i.r], ['jobs', 'Jobs', i => !!i.j],
      ['wait', 'Waiting', i => i.r ? i.r.talent_listed && i.r.talent_status === 'Pending' : jobState(i.j) === 'Awaiting approval']],
    detail: i => i.r
      ? mdHead(i, '/' + i.r.handle, recruitActs(i.r)) + `<section class="acc-card"><h4>Talent Board</h4><dl class="acc-facts">
          <div><dt>Title</dt><dd>${esc(i.r.title || 'none')}</dd></div><div><dt>Years</dt><dd>${i.r.years == null ? 'none' : i.r.years}</dd></div>
          <div><dt>Listing</dt><dd>${i.r.talent_listed ? 'Switched on' : 'Not switched on yet'}</dd></div><div><dt>Updated</dt><dd>${new Date(i.r.updated_at).toLocaleDateString()}</dd></div></dl>
          <p>${kwChips(i.r.keywords)}</p></section>`
      : mdHead(i, '/' + (i.j.company_handle || i.j.company_slug), jobActs(i.j)) + `<section class="acc-card"><h4>Job</h4><dl class="acc-facts">
          <div><dt>Company</dt><dd>${esc(i.j.company_name)}</dd></div><div><dt>Location</dt><dd>${esc(i.j.location || 'none')}</dd></div>
          <div><dt>Posted</dt><dd>${new Date(i.j.created_at).toLocaleDateString()}</dd></div><div><dt>State</dt><dd>${esc(jobState(i.j))}</dd></div></dl>
          <p class="cell-muted">${esc((i.j.keywords || []).join(', ') || 'No keywords')}</p></section>`
  });
}

/* ---- Jail (Jacob, 2026-12-21) ----
   Every account the safety score or the sanctions check flagged, as a pick list
   in Directory like Accounts. Jailed means suspended and hidden until staff
   release it. Buttons use data-jail so nothing here needs a window export. */
const JAIL = { list: [], wired: false };
const JAIL_STATUS = { jailed: ['Jailed', 'bad'], watch: ['Watch', 'warn'], flagged: ['Low flags', ''], released: ['Released', 'ok'] };
/* accounts staff suspended by hand (not jailed by the safety score) */
function suspendedItems(){
  const jailed = new Set(JAIL.list.filter(r => r.status === 'jailed').map(r => r.user_id));
  return ACC.list.filter(a => a.suspended_at && !jailed.has(a.user_id)).map(a => ({ key: 'sus:' + a.user_id, a, origin: originOf(a.user_id, a.company_slug, a.page), at: a.created_at, name: accName(a),
    sub: a.signin_email || 'circuits.com/' + (a.handle || ''), picKeys: [a.handle, a.company_slug], pic: a.logo,
    cc: geoCc(a.user_id), shared: geoShared(a.user_id),
    tags: tag('Suspended', 'bad') + (a.page ? tag('No account') : '') + (geoShared(a.user_id).length ? tag('Shared IP', 'warn') : ''), text: [accName(a), a.handle, a.signin_email].join(' ') }));
}
const suspendedDetail = i => mdHead(i, i.a.handle ? '/' + i.a.handle : '', `<button type="button" class="mini-btn green" data-jail="reinstate" data-user="${esc(i.a.user_id)}">Reinstate</button>`)
  + `<section class="acc-card"><h4>Suspended by staff</h4><dl class="acc-facts">
      <div><dt>Since</dt><dd>${new Date(i.a.suspended_at).toLocaleDateString()}</dd></div><div><dt>Email</dt><dd>${esc(i.a.signin_email || 'none')}</dd></div>
      <div><dt>Joined</dt><dd>${new Date(i.a.created_at).toLocaleDateString()}</dd></div></dl>
      <p class="cell-muted">Hidden from the site. The reason is in the Log.</p></section>` + sharedIpCard(i.shared);
/* sign-in IPs this account shares with other accounts, and who (2026-12-25) */
const sharedIpCard = sh => !(sh && sh.length) ? '' : `<section class="acc-card"><h4>Shared sign-in IPs <span class="cell-muted">used by more than one account</span></h4>
    <ul class="acc-ips">${sh.map(x => `<li><code>${esc(x.ip)}</code> ${x.country ? flag(x.country) + esc(ccName(x.country)) : 'not placed yet'}: also ${(x.others || []).map(h => `<a href="/${esc(h)}" target="_blank" rel="noopener">${esc(h)}</a>`).join(', ')}</li>`).join('')}</ul></section>`;
async function reloadJail(){
  const host = $('md-jail'); if(!host) return;
  [JAIL.list, JAIL.pages] = await Promise.all([fetchFlaggedAccounts(), fetchFlaggedPages()]);
  if(!JAIL.wired){
    JAIL.wired = true;
    host.addEventListener('click', e => { const b = e.target.closest('[data-jail]'); if(b) jailAction(b.dataset.jail, b.dataset.user); });
    $('jail-rescan').addEventListener('click', rescanUI);
  }
  const jailed = JAIL.list.filter(r => r.status === 'jailed').length;
  setCountBadge(document.querySelector('.adm-tab[data-adm="jail"]'), jailed, 'in jail');
  renderJailReview(); updateReviewBadges();
  mdSetup('md-jail', {
    start: 'jailed', placeholder: 'Search name, email or reason', pick: 'Pick an account on the left to see why it was flagged.',
    items: () => JAIL.list.filter(r => r.status !== 'clear').map(r => {
      const [label, cls] = JAIL_STATUS[r.status] || [r.status, ''];
      const shared = geoShared(r.user_id);
      return { key: r.user_id, r, shared, cc: geoCc(r.user_id), origin: originOf(r.user_id), at: r.created_at, name: r.company_name || r.display_name || r.handle || 'No name', sub: r.email || '', picKeys: [r.handle],
        tags: tag('Safety ' + safe(r.score), safeLvl(r.score)) + tag(label, cls) + (r.sanctions ? tag('Sanctions', 'bad') : '') + (shared.length ? tag('Shared IP', 'warn') : ''),
        text: [r.company_name, r.display_name, r.handle, r.email, ...(r.reasons || []), r.sanctions].join(' ') };
    }).concat(suspendedItems(), (JAIL.pages || []).map(pg => ({ key: 'page:' + pg.slug, pg, origin: originForSlug(pg.slug), at: pg.created_at, name: pg.name || pg.slug, sub: 'circuits.com/' + (pg.handle || pg.slug), picKeys: [pg.handle, pg.slug],
      tags: tag('Safety ' + safe(pg.score), safeLvl(pg.score)) + tag('No account') + (pg.sanctions ? tag(pg.sanctions_hold ? 'Sanctions hold' : 'Sanctions', 'bad') : '') + (pg.suspended ? tag('Hidden', 'bad') : ''),
      text: [pg.name, pg.slug, pg.handle, ...(pg.reasons || []), pg.sanctions].join(' ') }))),
    sorts: [['score', 'Lowest safety first', (a, b) => (b.r ? b.r.score : b.pg ? b.pg.score : -1) - (a.r ? a.r.score : a.pg ? a.pg.score : -1)]],
    /* worst first: hidden (jailed, suspended), then by safety level, then by reason, then pages, then all */
    filters: [['jailed', 'Jailed', i => i.r && i.r.status === 'jailed'], ['suspended', 'Suspended', i => !!i.a],
      ['watch', 'Watch', i => i.r && i.r.status === 'watch'], ['low', 'Low flags', i => i.r && i.r.status === 'flagged'],
      ['sanctions', 'Sanctions', i => (i.r && !!i.r.sanctions) || (i.pg && !!i.pg.sanctions)], ['sharedip', 'Shared IP', i => !!(i.shared && i.shared.length)],
      ['pages', 'Pages', i => !!i.pg], ['all', 'All', () => true]],
    detail: i => {
      if(i.a) return suspendedDetail(i);
      if(i.pg){ const pg = i.pg, hold = /^hold:/.test(pg.sanctions || '');
        return mdHead(i, '/' + (pg.handle || pg.slug), '')
          + `<section class="acc-card"><h4>Safety score ${safe(pg.score)} <span class="cell-muted">page with no account, checked ${new Date(pg.checked_at).toLocaleDateString()}</span></h4>
              ${(pg.reasons || []).length ? `<ul class="jail-reasons">${pg.reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="cell-muted">No website warnings.</p>'}
              ${pg.sanctions ? `<p class="jail-sanc${hold ? ' hold' : ''}"><b>Sanctions ${hold ? 'hold' : 'review'}:</b> ${esc(pg.sanctions.replace(/^(hold|review): /, ''))}</p>` : ''}
              <p class="cell-muted">${pg.suspended ? 'Hidden from the site. Reinstate it from the Suspended filter.' : 'Live on the site. To hide it, suspend it in Directory, Accounts.'}</p></section>`; }
      const r = i.r, hold = /^hold:/.test(r.sanctions || ''), u = esc(r.user_id);
      const acts = r.status === 'jailed'
        ? `<button type="button" class="mini-btn green" data-jail="release" data-user="${u}">Release</button><button type="button" class="mini-btn danger" data-jail="delete" data-user="${u}">Delete</button>`
        : `<button type="button" class="mini-btn" data-jail="jail" data-user="${u}">Jail</button>`;
      return mdHead(i, r.handle ? '/' + r.handle : '', acts)
        + `<section class="acc-card"><h4>Safety score ${safe(r.score)} <span class="cell-muted">out of 100, 100 is clean, jail at 30 or below</span></h4>
            ${(r.reasons || []).length ? `<ul class="jail-reasons">${r.reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="cell-muted">No bot signals.</p>'}
            ${r.sanctions ? `<p class="jail-sanc${hold ? ' hold' : ''}"><b>Sanctions ${hold ? 'hold' : 'review'}:</b> ${esc(r.sanctions.replace(/^(hold|review): /, ''))}</p>` : ''}</section>${sharedIpCard(i.shared)}
          <section class="acc-card"><h4>Account</h4><dl class="acc-facts">
            <div><dt>Email</dt><dd>${esc(r.email || 'none')}</dd></div><div><dt>Joined</dt><dd>${new Date(r.created_at).toLocaleDateString()}</dd></div>
            <div><dt>Confirmed</dt><dd>${r.confirmed === false ? 'No' : 'Yes'}</dd></div><div><dt>Status</dt><dd>${(JAIL_STATUS[r.status] || [r.status])[0]}</dd></div></dl></section>`;
    }
  });
}
/* To Review > Jail (2026-12-22): only jailings nobody has decided on yet.
   Keep in jail, Release or Delete takes one off; Directory > Jail has all. */
const jailWaiting = () => (JAIL.list || []).filter(r => r.status === 'jailed' && !r.reviewed_at);
function renderJailReview(){
  const body = $('rj-body'); if(!body) return;
  const list = jailWaiting();
  body.innerHTML = list.map(r => {
    const name = r.company_name || r.display_name || r.handle || 'No name', u = esc(r.user_id);
    return `<tr class="row-waiting">
      ${withBot(whoCell(name, r.handle ? `<a href="/${esc(r.handle)}" target="_blank" rel="noopener">${esc(name)}</a>` : esc(name), `<span class="cell-muted">${esc(r.email || '')}</span>`, [r.handle]), r.user_id)}
      <td class="cell-muted">${(r.reasons || []).slice(0, 3).map(esc).join('<br>') || 'No bot signals'}${r.sanctions ? '<br><b>Sanctions:</b> ' + esc(r.sanctions.replace(/^(hold|review): /, '')) : ''}</td>
      <td class="cell-muted nowrap">${new Date(r.created_at).toLocaleDateString()}</td>
      <td class="row-actions"><button type="button" class="mini-btn" data-jail="keep" data-user="${u}">Keep in jail</button>
        <button type="button" class="mini-btn green" data-jail="release" data-user="${u}">Release</button>
        <button type="button" class="mini-btn danger" data-jail="delete" data-user="${u}">Delete</button></td></tr>`;
  }).join('');
  $('rj-empty').style.display = list.length ? 'none' : 'block';
  if(!body.dataset.wired){ body.dataset.wired = '1'; body.addEventListener('click', e => { const b = e.target.closest('[data-jail]'); if(b) jailAction(b.dataset.jail, b.dataset.user); }); }
}
async function jailAction(kind, userId){
  if(kind === 'keep'){
    const err = await keepJailed(userId);
    if(err){ tell('Could not do that: ' + err); return; }
    if(typeof toast === 'function') toast('Kept in jail. It stays in Directory, Jail.', true);
    await reloadJail(); return;
  }
  if(kind === 'reinstate'){
    const a = ACC.list.find(x => x.user_id === userId); if(!a) return;
    const reason = await askText('Reinstate ' + accName(a) + '.\n\nWhy? (goes in the permanent audit log)');
    if(reason === null) return;
    if(!reason.trim()){ tell('Please give a reason. It goes in the permanent audit log.'); return; }
    const err = a.company_slug ? await suspendCompany(a.company_slug, false, reason.trim()) : await suspendProfile(a.handle, false, reason.trim());
    if(err){ tell('Could not do that: ' + err); return; }
    if(typeof toast === 'function') toast(accName(a) + ' is reinstated.', true);
    await reloadCompanies(); await loadAccounts();
    return;
  }
  const r = JAIL.list.find(x => x.user_id === userId); if(!r) return;
  const name = r.company_name || r.display_name || r.handle || r.email;
  if(kind === 'delete'){
    const typed = await askText('Delete ' + name + ' for good? The sign-in, the profile and every company page only this account owns are removed. This cannot be undone.\n\nType DELETE to confirm:');
    if(typed === null) return;
    if(typed.trim() !== 'DELETE'){ tell('Nothing was deleted.'); return; }
  }
  const reason = await askText((kind === 'jail' ? 'Jail ' : kind === 'release' ? 'Release ' : 'Delete ') + name + '.\n\nWhy? (goes in the permanent audit log)');
  if(reason === null) return;
  const err = kind === 'delete' ? await deleteJailedAccount(userId, reason) : await setJailed(userId, kind === 'jail', reason);
  if(err){ tell('Could not do that: ' + err); return; }
  if(typeof toast === 'function') toast(name + (kind === 'jail' ? ' is in jail.' : kind === 'release' ? ' is released and live again.' : ' was deleted.'), true);
  await reloadJail(); reloadCompanies();
}
async function rescanUI(){
  const b = $('jail-rescan'); b.disabled = true; b.textContent = 'Rescanning…';
  const err = await rescanAccounts();
  if(err) tell('Could not rescan: ' + err);
  await reloadJail(); b.disabled = false; b.textContent = 'Rescan all';
}

window.initAdmin = async function(){
  if(started) return;
  if(!(await checkStaff())) return;        // belt and braces; the database is the real gate
  started = true;
  await loadBotScores();   // scores before any To Review row draws, Projects included
  await reloadClubs();   // the club set first, so Directory Admin never shows a club row
  reloadCompanies(); reloadAudit(); reloadSearches(); reloadRecruits(); reloadJobs(); reloadUpgrades(); reloadJail();
  const nb = $('adm-notify'); if(nb) nb.addEventListener('click', () => showAdminGroup('messages', true));
  const saved = await loadPrefs('admin');
  if(saved) for(const k in panels){
    if(saved[k] && saved[k].sort) panels[k].sort = saved[k].sort;
    if(saved[k] && saved[k].limit) panels[k].limit = saved[k].limit;
  }
  syncControls(); reload();
};

/* The table rows are built as HTML strings with onclick="..." on each button,
   and an inline handler is evaluated in global scope, so wrapping this file
   put every row button out of its own reach. Anything a row calls has to be
   published deliberately; everything else stays private to this file.
   tools/check.js fails if a new onclick appears without being listed here. */
Object.assign(window, {
  badgePreview,
  editListing, editBadge, removeListing, togglePause, lockListing,
  approveApp, rejectApp, setSuspended, approveJob, closeJob, approveUpgrade, denyUpgrade, sendNotificationUI, notifyAudienceUI, setRecruitStatus, deleteCompanyUI, setClubStatusUI, toggleProjectUI, deleteProjectUI, setProfileSuspendedUI,
  approvePersonUI, denyPersonUI, removePersonUI, projectBadgePreview, pickProjectBadgeColor, saveProjectBadgeUI, removeProjectBadgeUI, setProgramUI, saveClubAppUI, approveClubAppUI
});
})();
