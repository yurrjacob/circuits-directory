/* ===== Circuits.com, Supabase-backed data store =====
   Real persistence shared across all clients and devices.
   Requires the Supabase JS client (loaded from CDN) before this file.
   The URL and publishable key below are PUBLIC by design (safe to embed);
   all access is enforced server-side by Row Level Security. */

const SUPABASE_URL = 'https://ghpruernzhjwsgsezdyn.supabase.co';
const SUPABASE_KEY = 'sb_publishable_zmOQinynNkuWdHUeHrFdDA_y6UnLyL4';
/* Cloudflare Turnstile site key (public by design). Empty = off: no widget,
   every auth form behaves as before. Set it, deploy, THEN switch CAPTCHA on
   under Supabase Authentication > Attack Protection (Turnstile, the secret
   key). In that order, or sign-in breaks for everyone in between. The
   widget's token rides along on sign-up, sign-in and password reset; the
   `auth` edge function forwards it for username sign-in. (2026-09-14, after
   a bot filled the register form 136 times with harvested addresses.) */
const TURNSTILE_SITE_KEY = '0x4AAAAAAEy8h6qBXwfowa4S';

const sb = (window.supabase && window.supabase.createClient)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

/* Column lists for the PUBLIC (logged-out) reads. Anonymous visitors are
   granted SELECT on every column EXCEPT the private account email
   (applications.owner_email / reviews.author_email), which is why these reads
   must NOT use select('*'), `*` references the ungranted column and Postgres
   denies the whole query, which once made every listing vanish for logged-out
   visitors. Signed-in reads (portal, admin) keep select('*'); they have the
   full grant. Keep these in sync with the table columns. */
const APP_PUBLIC_COLS = 'id, is_part, created_at, company, contact, email, phone, website, logo, keywords, banner, badge, message, terms, fee, status, keyword, paused, listing_price, banner_price, badge_price, locked_position, docs, description, company_slug, company_handle, requested_handle, keyword_norm, certifications, team, gallery, reviews_enabled';
const REVIEW_PUBLIC_COLS = 'id, company_slug, application_id, author_name, rating, body, reply, status, created_at';

/* ---- pricing ----
   Beta rates. Original owners keep these for as long as their subscription
   stays active, so these numbers are a floor we honour, not a list price.
   Yearly works out to ten months, i.e. two months free. */
/* Listings are free (2026-09-03). The extras: monthly, or yearly with roughly
   two months off. */
const BASE_FEE = 0, BANNER_FEE = 399, BADGE_FEE = 49, LOCK_FEE = 199;
const BASE_FEE_YEAR = 0, BANNER_FEE_YEAR = 3999, BADGE_FEE_YEAR = 399, LOCK_FEE_YEAR = 1999;
function effPrice(v, fallback){
  return (v==null || v==='' || isNaN(Number(v))) ? fallback : Number(v);
}
function appPrice(a){
  let p = effPrice(a && a.listing_price, BASE_FEE);
  if(a && a.banner) p += effPrice(a.banner_price, BANNER_FEE);
  if(a && a.badge)  p += effPrice(a.badge_price, BADGE_FEE);
  if(a && a.locked_position) p += LOCK_FEE;
  return p;
}
/* the same extras billed yearly (list prices; a hand-entered monthly price has no yearly twin) */
function appPriceYear(a){
  return (a && a.banner ? BANNER_FEE_YEAR : 0) + (a && a.badge ? BADGE_FEE_YEAR : 0) + (a && a.locked_position ? LOCK_FEE_YEAR : 0);
}
function appPriceLabel(a){ return (a && a.fee) ? a.fee : (appPrice(a) ? '$' + appPrice(a) + '/mo' : 'Free'); }

/* ---- read ---- */
/* The database hands back at most 1000 rows per request (PostgREST
   max-rows), so a list that can pass that reads in pages. Applications passed
   1000 on 2026-12-23 and the newest requests went missing from To Review.
   build() must return a fresh query, ordered so the pages do not overlap. */
async function allRows(build){
  const out = [];
  for(let from = 0; ; from += 1000){
    const { data, error } = await build().range(from, from + 999);
    if(error) return { data: out, error };
    out.push(...(data || []));
    if(!data || data.length < 1000) return { data: out, error: null };
  }
}
async function fetchApplications(){
  if(!sb) return [];
  // oldest first, new listings join at the BOTTOM of the list
  // (earlier claims keep the higher permanent position)
  // secondary sort by id keeps rows from jumping when timestamps tie
  const { data, error } = await allRows(() => sb.from('applications').select('*')
    .order('created_at', { ascending:true }).order('id', { ascending:true }));
  if(error){ console.error('fetchApplications', error); return data || []; }
  return data || [];
}
async function fetchApproved(){
  if(!sb) return [];
  /* club keywords live in Search Clubs, never in the Directory (2026-10-28) */
  const { data, error } = await allRows(() => sb.from('applications').select('*').eq('status','Approved').eq('is_club', false).eq('is_part', false)
    .order('created_at', { ascending:true }).order('id', { ascending:true }));
  if(error){ console.error('fetchApproved', error); return []; }
  return data || [];
}
/* ===== Keyword matching ruleset =====
   1. Lowercase everything.
   2. Strip every non-letter/digit (hyphens, spaces, punctuation), "semi-conductors" == "semi conductors" == "semiconductors".
   3. Fold the plural tail, so singular and plural meet (2026-11-23 list):
      "sensors" == "sensor", "switches" == "switch", "batteries" == "battery",
      and since 2026-11-27 also "ICs" == "IC", "processes" == "process",
      "lenses" == "lens", "caches" == "cache", "movies" == "movie".
      The key is not always a real word ("lens" -> "len"); it only has to be
      the same for both forms.
   4. Keys are compared whole. The main search bar matches every typed word
      against the start of a word in a company name or keyword
      (search_listing_ids in tools/search-plurals.sql), the Global Directory rule.
   5. Blank/empty keywords never match anything. */
/* singularize() is for DISPLAY only: cleanKw() uses it to store a tidy
   singular keyword. Matching uses normKw(). */
function singularize(n){
  if(n.length>4 && n.endsWith('ies')) return n.slice(0,-3)+'y';   // batteries -> battery
  if(n.length>4 && n.endsWith('sses')) return n.slice(0,-2);       // processes -> process
  if(n.length>3 && /(?:x|z|ch|sh)es$/.test(n)) return n.slice(0,-2); // switches -> switch, boxes -> box
  if(n.length>3 && n.endsWith('s') && !n.endsWith('ss')) return n.slice(0,-1); // sensors -> sensor, fuses -> fuse
  return n;
}
/* the JavaScript twin of norm_kw() in tools/search-plurals.sql; tools/check.js
   holds both to the same table of words, so change them together */
function normKw(s){
  s = String(s || '');
  const t = s.toLowerCase().replace(/[^a-z0-9]/g,'');
  const last = (s.match(/([A-Za-z0-9]+)[^A-Za-z0-9]*$/) || [])[1] || '';
  if(last.length >= 3 && /^[A-Z0-9]*[A-Z][A-Z0-9]*s$/.test(last)) return t.slice(0,-1);   // ICs -> ic
  let u = t;
  if(t.length>4 && t.endsWith('ies')) u = t.slice(0,-3)+'y';
  else if(t.length>3 && /(?:xes|zes|ches|shes)$/.test(t)) u = t.slice(0,-2);
  else if(t.length>3 && t.endsWith('s') && !t.endsWith('ss')) u = t.slice(0,-1);
  let v = u;
  if(u.length>4 && u.endsWith('ie')) v = u.slice(0,-2)+'y';
  else if(u.length>3 && u.endsWith('che')) v = u.slice(0,-1);
  else if(u.length>3 && u.endsWith('se')) v = u.slice(0,-1);
  if(v.length>3 && v.endsWith('s') && !v.endsWith('ss') && u.endsWith('se')) v = v.slice(0,-1);
  return v;
}
/* Programme showcases (Jacob, 2026-12-26): membership is a badge, not a
   keyword. The owner asks (companies.program), staff approve
   (companies.program_ok, tools/collections.sql), and an approved project
   wears the blue badge everywhere it is listed and appears in the showcase,
   the Global Project Directory narrowed to it. ponytail: one programme; the
   next is one more row here and one more value in the SQL check. */
/* live: false is test mode (Jacob, 2026-12-26): only staff and the account
   that runs the alvexistech page see the Challenge page, the showcase, the
   badge and the Join offer (program_preview_ok, tools/collections.sql).
   Set live: true, put the page back in the sitemap, and everyone sees it. */
const PROGRAMS = { alvexis: { badge: 'ALVEXIS AI Challenge', showcase: 'ALVEXIS Showcase',
  page: '/alvexis-edge-ai-challenge', list: '/alvexis-edge-ai-challenge#showcase', live: false } };
const programOf = co => co && co.program_ok && PROGRAMS[co.program] || null;
const programBadgeHtml = co => { const p = programOf(co); return p ? `<a class="prog-badge" href="${p.list}" title="${escapeHtml(p.showcase)}">${escapeHtml(p.badge)}</a>` : ''; };
let programPreview;
async function programPreviewOk(){
  if(PROGRAMS.alvexis.live) return true;
  if(programPreview !== undefined) return programPreview;
  if(!sb) return false;
  const { data: s } = await sb.auth.getSession();
  if(!s || !s.session) return (programPreview = false);
  const { data, error } = await sb.rpc('program_preview_ok');
  return (programPreview = !error && !!data);
}
/* the owner asks to join (or, with null, leaves); the database drops any
   approval when this changes, so asking again waits for staff */
async function requestProgram(slug, program){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('companies').update({ program }).eq('slug', slug).select('slug');
  if(error) return error.message;
  return data && data.length ? '' : 'That change was refused.';
}
/* Approval-level cleanup for stored keywords: lowercase, no hyphens, no plurals. */
function cleanKw(s){
  let v = (s||'').toLowerCase().replace(/-+/g,' ').replace(/[^a-z0-9 ]/g,'').replace(/\s+/g,' ').trim();
  return v.replace(/([a-z0-9]+)$/, w => singularize(w));
}
/* A part number as filed (2026-12-13): uppercase, single-spaced, letters,
   digits and the marks part numbers use (- / . # +), at most 40. Never
   singularised: CR324CXDS is not the plural of anything. */
function cleanPart(s){
  return String(s || '').toUpperCase().replace(/[^A-Z0-9\-\/.#+ ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}
/* One live listing per company for a search (skips paused ones). Every word
   typed must start a word of the company name or keyword, singular and plural
   alike: the Global Directory rule (2026-11-23 list). Postgres does the
   matching (search_listing_ids, tools/search-plurals.sql) and returns ids, so
   the rows are still read through anon's column grants. Listings under the
   searched keyword itself come first and carry exact = true; inside each
   group, earlier claims first. */
async function fetchApprovedByKeyword(keyword){
  /* No client (CDN blocked, offline) is a FAILED lookup, not an empty one, returning [] here showed "no one is listed" for keywords already sold. */
  if(!sb) throw new Error('no connection');
  if(!normKw(keyword)) return [];
  const hit = await sb.rpc('search_listing_ids', { p_q: String(keyword).slice(0, 200) });
  /* Throw, don't return []. An empty array here means "nobody owns this
     keyword", which the results page turns into a pitch to buy it. If the
     request merely failed we would be offering a keyword somebody already
     owns, and could sell it twice. Callers must tell the two apart. */
  if(hit.error){ console.error('fetchApprovedByKeyword', hit.error); throw hit.error; }
  const exact = new Map((hit.data || []).map(r => [r.id, !!r.exact]));
  if(!exact.size) return [];
  /* is_club and status again here: the function already filters, but the
     Directory must never show a project keyword even if it changes */
  const { data, error } = await sb.from('applications').select(APP_PUBLIC_COLS).in('id', [...exact.keys()])
    .eq('status', 'Approved').eq('paused', false).eq('is_club', false).eq('is_part', false)
    .order('created_at', { ascending:true }).order('id', { ascending:true });
  if(error){ console.error('fetchApprovedByKeyword', error); throw error; }
  const rows = (data || []).map(a => Object.assign(a, { exact: exact.get(a.id) === true }));
  rows.sort((a, b) => (b.exact - a.exact));   // stable: keeps oldest-first inside each group
  /* every matching keyword is its own row, as on the Global Directory
     (Jacob, 2026-11-27); a company with six PCB keywords shows six times */
  return rows;
}

/* An approved company or project whose name is exactly what was typed: any
   search bar sends the visitor straight to its circuits.com page (2026-11-23
   list). Case, spacing and punctuation do not matter. kind 'club' looks among
   projects, anything else among companies. A failed lookup is just "no". */
async function companyPageFor(q, kind){
  const want = String(q || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if(!sb || want.length < 2) return '';
  try{
    const like = String(q).trim().replace(/[\\%_]/g, m => '\\' + m).replace(/[^A-Za-z0-9\\%_]+/g, '%');
    let req = sb.from('companies').select('handle, name, kind, club_status').ilike('name', like)
      .eq('published', true).is('suspended_at', null).limit(10);
    req = kind === 'club' ? req.eq('kind', 'club').eq('club_status', 'Approved') : req.or('kind.is.null,kind.neq.club');   // NULL kind is a company
    const { data, error } = await req;
    if(error) return '';
    const hit = (data || []).find(c => c.handle && String(c.name || '').toLowerCase().replace(/[^a-z0-9]/g, '') === want);
    return hit ? hit.handle : '';
  }catch(e){ return ''; }
}

/* ---- what people look for ----
   Logged for every search, found or not. Deliberately anonymous: the term, the
   number of hits and the time, nothing that ties it to a person. The value is
   the aggregate, which keywords are wanted and which ones we cannot answer.

   Never awaited and never surfaced: a failure to log must not slow a search
   down or show the searcher an error about our own bookkeeping. */
function logSearch(term, hits){
  if(!sb) return;
  const q = (term || '').trim().slice(0, 120);
  if(!q) return;
  try{
    sb.from('searches').insert({ q, q_norm: normKw(q).slice(0, 120), hits: hits | 0 })
      .then(({ error }) => { if(error) console.warn('logSearch', error.message); });
  }catch(err){ console.warn('logSearch failed', err); }
}

/* A buyer who found nothing, asking to be told when somebody lists. This one
   the caller DOES wait on, because they are owed an answer. */
async function registerWanted(keyword, email, note){
  if(!sb) return 'No connection';
  const { error } = await sb.from('wanted').insert({
    keyword: (keyword || '').trim().slice(0, 120),
    email: (email || '').trim().slice(0, 320),
    note: (note || '').trim().slice(0, 1000) || null
  });
  if(error){ console.error('registerWanted', error); return error.message; }
  return '';
}

/* Related listings when the exact keyword has none: split what they typed and
   look for a listing on any single word of it, so "crystal oscillator" reaches
   the company listed under "oscillators". Clearly labelled as related in the
   page, an exact keyword is what companies pay for and must not be diluted. */
async function fetchRelatedByKeyword(keyword){
  if(!sb) return [];
  const words = (keyword || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
  const terms = [...new Set(words.map(normKw))].filter(Boolean).slice(0, 6);
  if(!terms.length) return [];
  const { data, error } = await sb.from('applications').select(APP_PUBLIC_COLS)
    .eq('status','Approved').eq('paused', false).eq('is_club', false).eq('is_part', false).in('keyword_norm', terms)
    .order('created_at', { ascending:true }).order('id', { ascending:true });
  if(error){ console.warn('fetchRelatedByKeyword', error.message); return []; }
  const seen = new Set(), out = [];
  for(const a of (data || [])){ if(seen.has(a.company)) continue; seen.add(a.company); out.push(a); }
  return out;
}

/* ---- company logo storage (Supabase Storage, public bucket "logos") ---- */
async function uploadLogo(file){
  if(!sb || !file) return '';
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g,'');
  const path = Date.now() + '-' + Math.random().toString(36).slice(2,8) + '.' + ext;
  const { error } = await sb.storage.from('logos').upload(path, file, { contentType: file.type, cacheControl: '31536000' });
  if(error){ console.error('uploadLogo', error); return ''; }
  return sb.storage.from('logos').getPublicUrl(path).data.publicUrl;
}
/* the banner behind the logo on a profile (Jacob, 2026-09-03): same public
   bucket, its own prefix, no crop, the image is shown wide as it was given */
async function uploadCover(file){
  if(!sb || !file) return '';
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g,'');
  const path = 'covers/' + Date.now() + '-' + Math.random().toString(36).slice(2,8) + '.' + ext;
  const { error } = await sb.storage.from('logos').upload(path, file, { contentType: file.type, cacheControl: '31536000' });
  if(error){ console.error('uploadCover', error); return ''; }
  return sb.storage.from('logos').getPublicUrl(path).data.publicUrl;
}
function isLogoUrl(s){ return /^https?:\/\//i.test(s||''); }

/* Field-format validators. app.js declares the same three (contact and index
   load app.js without store.js); keep both copies identical. Here so pages
   that load only store.js, the admin dashboard, can gate their saves too. */
function isValidEmail(s){ return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test((s||'').trim()); }
function isValidPhone(s){ const d=(s||'').replace(/\D/g,''); return d.length>=10 && d.length<=15; }
function isValidWebsite(s){ return /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}([\/?#]\S*)?$/i.test((s||'').trim()); }
function isValidYear(s){ return /^(18|19|20)\d{2}$/.test((s||'').trim()); }

/* ---- listing documentation storage (Supabase Storage, public bucket "docs") ---- */
async function uploadDoc(file){
  if(!sb || !file) return null;
  const ext = (file.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g,'');
  const path = Date.now() + '-' + Math.random().toString(36).slice(2,8) + '.' + ext;
  const { error } = await sb.storage.from('docs').upload(path, file, { contentType: file.type, cacheControl: '31536000' });
  if(error){ console.error('uploadDoc', error); return null; }
  return { name: file.name, url: sb.storage.from('docs').getPublicUrl(path).data.publicUrl };
}

/* A project video uploaded from the dashboard (2026-10-28): its own public
   bucket, MP4, WebM or MOV up to 50 MB. The club page plays these in a
   <video> player; only this bucket's URLs are trusted to play that way. */
async function uploadVideo(file){
  if(!sb || !file) return null;
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g,'');
  const path = Date.now() + '-' + Math.random().toString(36).slice(2,8) + '.' + ext;
  const { error } = await sb.storage.from('videos').upload(path, file, { contentType: file.type, cacheControl: '31536000' });
  if(error){ console.error('uploadVideo', error); return null; }
  return { name: file.name, url: sb.storage.from('videos').getPublicUrl(path).data.publicUrl };
}
const UPLOADED_VIDEO_RE = /^https:\/\/ghpruernzhjwsgsezdyn\.supabase\.co\/storage\/v1\/object\/public\/videos\/[A-Za-z0-9._-]+\.(mp4|webm|mov)$/i;

/* ---- write ---- */
/* Join form: one submission becomes one row per keyword. */
async function addApplicationKeywords(base, keywords){
  if(!sb) throw new Error('No connection');
  const list = (keywords && keywords.length) ? keywords.map(cleanKw) : [''];
  const rows = list.map(kw => Object.assign({}, base, {
    keyword: kw, keywords: kw ? [kw] : [], status: base.status || 'Pending'
  }));
  const { error } = await sb.from('applications').insert(rows);
  if(error){ console.error('addApplicationKeywords', error); throw error; }
  return rows;
}
/* One insert for a whole request, each row already carrying its keyword and
   its own extras. The database tells staff once per INSERT statement
   (notify_applications_batch), so everything asked for at once is one message
   in the admin inbox, and a keyword added later is its own. */
async function addApplicationRows(rows){
  if(!sb) throw new Error('No connection');
  const out = rows.map(r => {
    const kw = r.is_part ? cleanPart(r.keyword) : cleanKw(r.keyword);   // a part number keeps its dashes and case
    /* is_part on every row: a mixed insert sends every key on every row, and
       a keyword row without it hit is_part's not-null as null (2026-12-23) */
    return Object.assign({}, r, { keyword: kw, keywords: kw ? [kw] : [], status: r.status || 'Pending', is_part: !!r.is_part });
  });
  const { error } = await sb.from('applications').insert(out);
  if(error){ console.error('addApplicationRows', error); throw error; }
  return out;
}
async function updateAppStatus(id, status){
  if(!sb) return null;
  const { error } = await sb.from('applications').update({ status }).eq('id', id);
  if(error) console.error('updateAppStatus', error);
  return error || null;
}
/* Approve every keyword row for a company (Add Listing dropdown). */
async function approveCompany(company){
  if(!sb) return;
  const { error } = await sb.from('applications').update({ status:'Approved', paused:false }).eq('company', company);
  if(error) console.error('approveCompany', error);
}
/* Returns null on a real change, or a truthy value when nothing changed.
   A row that RLS refuses comes back as an UPDATE affecting zero rows with NO
   error (a PostgREST/Postgres quirk), so a plain "no error" check reported
   success on a change that never happened, e.g. a suspended listing. Asking
   for the changed row back and checking it is the only reliable signal. */
async function setPaused(id, paused){
  if(!sb) return { message: 'No connection' };
  const { data, error } = await sb.from('applications').update({ paused }).eq('id', id).select('id');
  if(error){ console.error('setPaused', error); return error; }
  if(!data || !data.length){ console.warn('setPaused changed no rows (blocked?)', id); return { message: 'not-updated' }; }
  return null;
}
async function updateApplication(id, fields){
  if(!sb) return null;
  if('keyword' in fields){ fields.keyword = cleanKw(fields.keyword); fields.keywords = fields.keyword ? [fields.keyword] : []; }
  const { error } = await sb.from('applications').update(fields).eq('id', id);
  if(error) console.error('updateApplication', error);
  return error || null;
}
/* What a supplier may change on their own listing.
   The database already enforces this, applications_lock_billing() silently
   reverts keyword, banner, badge, price, fee and status for anyone who is not
   staff. That silence is the danger: a form offering those fields would appear
   to save and quietly change nothing. So the allowed set is named here too, and
   anything else is dropped before the request rather than after.

   Commercial terms stay with staff because they are what the company is billed
   for. Its own words and its own datasheets are not. */
const LISTING_OWNER_FIELDS = ['description', 'docs', 'certifications', 'team', 'gallery', 'reviews_enabled'];

async function updateMyListing(id, fields){
  if(!sb) return 'No connection';
  const clean = {};
  for(const k of LISTING_OWNER_FIELDS) if(k in fields) clean[k] = fields[k];
  if(!Object.keys(clean).length) return null;
  if(typeof clean.description === 'string'){
    clean.description = clean.description.trim().slice(0, 300);   // matches the CHECK constraint
    if(!clean.description) clean.description = null;
  }
  const { error } = await sb.from('applications').update(clean).eq('id', id);
  if(error){ console.error('updateMyListing', error); return error.message; }
  return null;
}

async function deleteApplication(id){
  if(!sb) return;
  const { error } = await sb.from('applications').delete().eq('id', id);
  if(error) console.error('deleteApplication', error);
  return error || null;
}

/* ---- auth (staff) ---- */
async function currentUser(){ if(!sb) return null; const { data } = await sb.auth.getUser(); return data ? data.user : null; }
async function checkStaff(){ if(!sb) return false; const { data, error } = await sb.rpc('is_staff'); if(error){ console.error('is_staff', error); return false; } return !!data; }
/* Sign in with an email OR a Circuits.com username.
   Supabase only knows emails, so a username has to become one. That
   resolution used to happen in the browser via email_for_login(), which
   handed anyone who knew a handle the account's email, a harvesting oracle.
   It now happens inside the `auth` edge function (service role): the function
   resolves the handle, performs the password grant, and returns only the
   session, the address never comes back to the page. A wrong username and a
   wrong password are answered identically, so the endpoint still cannot be
   used to discover who is registered. */
async function signIn(identifier, password, captchaToken){
  const id = (identifier || '').trim();
  if(!sb) return { error: { message: 'We could not reach the sign-in service. Check your connection and try again.' } };
  if(id && !id.includes('@')){
    try{
      const res = await fetch(SUPABASE_URL + '/functions/v1/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
        body: JSON.stringify({ action: 'signin', identifier: id, password, captchaToken: captchaToken || undefined })
      });
      if(res.status >= 500) return { error: { message: 'We could not reach the sign-in service. Check your connection and try again.' } };
      const out = await res.json().catch(() => ({}));
      if(out && out.session && out.session.access_token){
        const { error } = await sb.auth.setSession({
          access_token: out.session.access_token,
          refresh_token: out.session.refresh_token
        });
        return { error };
      }
      return { error: (out && out.error) ? out.error : { message: 'Invalid login credentials' } };
    }catch(e){
      console.warn('username sign-in failed', e);
      return { error: { message: 'We could not reach the sign-in service. Check your connection and try again.' } };
    }
  }
  return sb.auth.signInWithPassword({ email: id, password, options: { captchaToken: captchaToken || undefined } });
}
/* The confirmation link lands on /welcome, the on-boarding page: the session in
   the URL is picked up there and the new account chooses what to do first
   (Jacob, 2026-09-17). It used to land straight in the dashboard, which is a
   lot of tabs to meet on your first second. Before that it fell back to
   whatever page the project's Site URL points at, which was the password-reset
   sheet, alarming for someone who just set a password.
   If the address below is not in the project's allowed redirect URLs, Supabase
   ignores it and falls back to the Site URL, so /portal and /reset both send a
   signup link on to /welcome themselves. */
async function signUp(email, password){
  if(!sb) return { error: { message: 'We could not reach the sign-up service. Check your connection and try again.' } };
  const out = await sb.auth.signUp({ email, password,
    options: { emailRedirectTo: location.origin + '/welcome' } });
  logSignupIp(out && out.data && out.data.user);
  return out;
}
/* the new account's IP, read by the database from the request, never sent
   by us; for the Admin map (tools/ip-log.sql, 2026-12-21). Best effort. */
function logSignupIp(user){
  if(sb && user && user.id) sb.rpc('log_signup_ip', { p_user: user.id }).then(() => {}, () => {});
}

/* ---- password reset ----
   Accepts an email OR a username, the same as signing in. Always reports
   success: telling someone "no account with that email" turns this form into
   a way to discover who is registered. */
async function requestPasswordReset(identifier, captchaToken){
  if(!sb) return 'No connection';
  let email = (identifier || '').trim();
  if(email && !email.includes('@')){
    /* A username is resolved and the recovery email sent server-side, so the
       address is never exposed. The answer is always the same whether or not
       the username exists, see the `auth` edge function. */
    /* an outage is not a secret: say it, rather than send them to an inbox
       that will stay empty (audit, 2026-09-15) */
    const down = 'We could not reach the reset service. Check your connection and try again.';
    try{
      const res = await fetch(SUPABASE_URL + '/functions/v1/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
        body: JSON.stringify({ action: 'reset', identifier: email, captchaToken: captchaToken || undefined })
      });
      if(!res.ok) return down;
    }catch(e){ console.warn('username reset lookup failed', e); return down; }
    return '';
  }
  if(email.includes('@')){
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: location.origin + '/reset',
      captchaToken: captchaToken || undefined
    });
    if(error){
      console.warn('resetPasswordForEmail', error.message);
      /* Whether the send FAILED is not a secret, it says nothing about who is
         registered, and swallowing it is worse than useless: the visitor is
         told to check an inbox that will never receive anything. The account's
         existence stays hidden; the outage does not. */
      const status = error.status || error.code;
      if(status === 429 || /rate limit/i.test(error.message || '')){
        /* Two different limits arrive as 429: a short per-address wait after a
           request that DID send, and the project-wide hourly cap. Telling
           someone to wait an hour when it is really 45 seconds sends them away
           for no reason, so use the wait the server actually reports. */
        const secs = (/after (\d+) seconds?/i.exec(error.message || '') || [])[1];
        if(secs){
          return 'A reset link was just sent. If it has not arrived, you can ask for another in '
               + secs + ' seconds.';
        }
        return 'Too many reset emails have been sent from Circuits.com in the last hour. '
             + 'Please try again shortly, or email support@circuits.com and we will reset it for you.';
      }
      return 'We could not send the reset email just now. Please try again in a few minutes, '
           + 'or email support@circuits.com.';
    }
  }
  return '';
}
/* Called on /reset. Supabase puts a recovery session in the URL, which the
   client picks up on load, so this is just a password change. */
async function setNewPassword(password){
  if(!sb) return 'No connection';
  const { error } = await sb.auth.updateUser({ password });
  return error ? error.message : '';
}
async function signOut(){ try{ localStorage.removeItem('cx_staff'); }catch(e){} if(sb) await sb.auth.signOut(); }
/* Ends every session on every device, not just this browser. What you want
   after a shared laptop or a lost phone. */
async function signOutEverywhere(){
  if(!sb) return 'Not connected.';
  const { error } = await sb.auth.signOut({ scope: 'global' });
  if(error){ console.error('signOutEverywhere', error); return error.message; }
  return '';
}
/* Returns 'deleted', or 'still_owns_listing' when the account manages a live
   listing, see delete_own_account() for why that case is refused. */
async function deleteOwnAccount(){
  if(!sb) return 'error';
  const { data, error } = await sb.rpc('delete_own_account');
  if(error){ console.error('delete_own_account', error); return 'error'; }
  return data;
} async function loadPrefs(page){ if(!sb) return null; const { data, error } = await sb.from('admin_prefs').select('prefs').eq('page', page).maybeSingle(); if(error){ console.error('loadPrefs', error); return null; } return data ? data.prefs : null; } async function savePrefs(page, prefs){ if(!sb) return; const { data } = await sb.auth.getUser(); if(!data || !data.user) return; const { error } = await sb.from('admin_prefs').upsert({ user_id: data.user.id, page, prefs, updated_at: new Date().toISOString() }, { onConflict: 'page' }); if(error) console.error('savePrefs', error); }

/* ===================================================================
   Company profiles
   =================================================================== */

/* Must stay identical to the SQL slugify() in the database. */
function slugify(s){
  return (s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
}
/* A company's public address is its handle, straight off the root:
   circuits.com/zzzelec, short enough to put on an advert. */
function profileUrl(handle){
  return handle ? '/' + handle : '';
}
/* Must match handle_ok() in the database. */
function handleFormatOk(h){
  return /^[a-z0-9]([a-z0-9_-]*[a-z0-9])?$/.test(h||'')
      && h.length >= 3 && h.length <= 32
      && !/--|__|_-|-_/.test(h);
}
/* Is this handle free? Returns '' if available, or the reason it is not.
   circuits.com/<name> is one namespace shared by listings and profiles, so the
   database answers this, the same function the insert triggers use. */
const HANDLE_WHY = {
  format:   '3–32 characters: letters, numbers, and single hyphens or underscores between them.',
  reserved: 'That name is reserved by Circuits.com.',
  company:  'This username is already in use.',
  profile:  'Taken by another profile.'
};
async function handleAvailable(handle, ownSlug, ownUser){
  const h = (handle||'').toLowerCase().trim();
  if(!handleFormatOk(h)) return HANDLE_WHY.format;
  if(!sb) return 'No connection';
  const { data, error } = await sb.rpc('handle_taken',
    { p_handle: h, p_user: ownUser || null, p_slug: ownSlug || null });
  if(error){ console.error('handle_taken', error); return 'Could not check that name right now.'; }
  return HANDLE_WHY[data] || '';
}

/* Is a real account behind this listing? Nothing calls this since the Unclaimed
   chip came off profiles (Jacob, 2026-09-03); kept because the company_claimed
   RPC is still in the database and staff tooling may want the answer. */
async function companyClaimed(slug){
  if(!sb || !slug) return true;   // fail closed: never label a listing unclaimed by mistake
  const { data, error } = await sb.rpc('company_claimed', { p_slug: slug });
  if(error){ console.error('company_claimed', error); return true; }
  return !!data;
}

/* A profile run by a Circuits.com admin carries our own mark. Fail closed the
   other way round from companyClaimed: if we cannot tell, do not award the
   badge, wrongly claiming a listing is ours is worse than missing one. */
async function companyRunByStaff(slug){
  if(!sb || !slug) return false;
  const { data, error } = await sb.rpc('company_run_by_staff', { p_slug: slug });
  if(error){ console.error('company_run_by_staff', error); return false; }
  return !!data;
}

/* Same mark, same rule, for a PERSON profile: an admin's own page carries the
   Circuits.com badge. Decided by the database, and fails closed. */
async function profileRunByStaff(handle){
  if(!sb || !handle) return false;
  const { data, error } = await sb.rpc('profile_run_by_staff', { p_handle: handle });
  if(error){ console.error('profile_run_by_staff', error); return false; }
  return !!data;
}

/* ---- profiles: a person, separate from any company listing ---- */
/* Only these columns are readable by visitors: email, phone and resume_path are
   private (talent marketplace, 2026-09-02) and leave the table solely through
   my_profile() for the owner and talent_contact() for subscribed companies. */
const PROFILE_PUBLIC_COLS = 'user_id, handle, display_name, created_at, updated_at, suspended_at, title, years, bio, talent_listed, talent_hidden, talent_status, account_type, credentials, photo_url, location, skills, show_clubs';
async function fetchProfileByHandle(handle){
  if(!sb || !handle) return null;
  const { data, error } = await sb.from('profiles').select(PROFILE_PUBLIC_COLS)
    .ilike('handle', (handle||'').trim()).maybeSingle();
  // same reasoning as fetchCompanyByHandle: never invent a free address
  if(error){ console.error('fetchProfileByHandle', error); throw error; }
  return data;
}
async function myProfile(){
  if(!sb) return null;
  const { data, error } = await sb.rpc('my_profile');
  if(error){ console.error('my_profile', error); throw error; }   // an outage must not look like a new account
  return (data && data[0]) || null;
}
/* An account from before profiles existed (staff, early owners) has no row.
   The portal creates one on first save instead of sending them to /register. */
async function createMyProfile(handle, displayName){
  if(!sb) return 'No connection';
  const u = await currentUser();
  if(!u) return 'Not signed in';
  const { error } = await sb.from('profiles')
    .insert({ user_id: u.id, handle, display_name: displayName || null, email: u.email });
  return error ? error.message : '';
}
/* Every account's own companies row, created on its first portal visit; it
   shares the profile's address and is what listings, job posts and Talent
   Access hang off (register_company() is idempotent: it returns the slug it
   already owns). */
async function registerCompany(){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('register_company');
  if(error) return { error: error.message };
  return { slug: data };
}
/* Account settings: a new sign-in email. Supabase mails a confirmation link
   to the new address and only switches once it is clicked. */
async function changeEmail(email){
  if(!sb) return 'No connection';
  const { error } = await sb.auth.updateUser({ email }, { emailRedirectTo: location.origin + '/portal' });
  return error ? error.message : '';
}
/* Listings tab: searches per keyword in the last 30 days (owner or staff). */
async function listingSearchCounts(slug){
  if(!sb || !slug) return {};
  const { data, error } = await sb.rpc('listing_search_counts', { p_slug: slug });
  if(error){ console.error('listing_search_counts', error); return {}; }
  const out = {};
  for(const r of (data || [])) out[r.keyword_norm] = Number(r.searches) || 0;
  return out;
}
/* Paid upgrades (badge, banner, locked position) are recorded by staff; the
   owner raises a request here and staff see it in the console. */
async function requestUpgrade(applicationId, slug, kind, note, badge){
  if(!sb) return 'No connection';
  const { error } = await sb.from('upgrade_requests')
    .insert({ application_id: applicationId, company_slug: slug, kind, note: note || null,
              badge_text: badge ? badge.text : null, badge_color: badge ? badge.color : null });
  return error ? error.message : '';
}
async function myUpgradeRequests(slug){
  if(!sb || !slug) return [];
  const { data, error } = await sb.from('upgrade_requests').select('id, application_id, kind, badge_text, badge_color, created_at, handled_at')
    .eq('company_slug', slug).is('handled_at', null);
  if(error){ console.error('myUpgradeRequests', error); return []; }
  return data || [];
}
async function fetchUpgradeRequests(){
  if(!sb) return [];
  const { data, error } = await sb.from('upgrade_requests')
    .select('id, application_id, company_slug, kind, note, badge_text, badge_color, created_at, handled_at, applications(keyword, company, company_handle)')
    .is('handled_at', null).order('created_at', { ascending: true });
  if(error){ console.error('fetchUpgradeRequests', error); return []; }
  return (data || []).map(r => ({ ...r, keyword: r.applications ? r.applications.keyword : '', company: r.applications ? r.applications.company : r.company_slug,
    company_handle: r.applications ? r.applications.company_handle : null }));
}
async function handleUpgradeRequest(id, decision){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('upgrade_requests').update({ handled_at: new Date().toISOString(), decision: decision || null }).eq('id', id).select('id');
  if(error) return error.message;
  if(!data || !data.length) return 'That change was refused.';
  return '';
}
async function updateMyProfile(fields){
  if(!sb) return 'No connection';
  const u = await currentUser();
  if(!u) return 'Not signed in';
  const { data, error } = await sb.from('profiles').update(fields).eq('user_id', u.id).select('user_id');   // credentials, title, years, bio... column grants decide
  if(error) return error.message;
  if(!data || !data.length) return 'That change was refused.';
  return '';
}

/* ---- talent marketplace (MVP2): a profile that opts in to the Talent Board ---- */
/* the keywords the owner wants to be found under; the database normalises,
   de-duplicates and caps them at ten */
/* keywords with their on/off switches, same order; the RPC dedupes and caps at 10 */
async function setTalentKeywords(keywords, enabled){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('set_talent_keywords', { p_keywords: keywords || [], p_enabled: enabled || null });
  if(error) return { error: /keyword_limit/.test(error.message) ? 'Ten keywords is the limit.' : error.message };
  return { keywords: data || [] };
}
/* the resume: one PDF per person at <user_id>/resume.pdf in the private bucket */
async function uploadResume(file){
  if(!sb || !file) return { error: 'No file' };
  const u = await currentUser(); if(!u) return { error: 'Not signed in' };
  const path = u.id + '/resume.pdf';
  const { error } = await sb.storage.from('resumes').upload(path, file, { contentType: 'application/pdf', upsert: true });
  if(error) return { error: error.message };
  const err = await updateMyProfile({ resume_path: path });
  return err ? { error: err } : { path };
}
async function removeResume(){
  if(!sb) return 'No connection';
  const u = await currentUser(); if(!u) return 'Not signed in';
  await sb.storage.from('resumes').remove([u.id + '/resume.pdf']);
  return updateMyProfile({ resume_path: null });
}
/* A short-lived link to a resume: the owner, a company that got an application,
   and any signed-in account on the Talent Board (free since 2026-09-13).
   Fifteen minutes rather than five, because the Talent Board now reads the PDF
   in the page and a five minute link died mid-read (Jacob, 2026-09-17). */
async function resumeLink(path){
  if(!sb || !path) return '';
  const { data, error } = await sb.storage.from('resumes').createSignedUrl(path, 900);
  if(error){ console.warn('resumeLink', error.message); return ''; }
  return data.signedUrl;
}
/* The same link, asking storage to send the file as a download rather than
   render it. Storage reads ?download= off the signed URL, so one round trip
   serves both buttons. */
function resumeDownloadLink(url, filename){
  if(!url) return '';
  return url + (url.includes('?') ? '&' : '?') + 'download=' + encodeURIComponent(filename || 'resume.pdf');
}
/* the directory: public metadata only, never a name or a handle */
async function talentSearch(keyword){
  if(!sb) throw new Error('no connection');
  const { data, error } = await sb.rpc('talent_search', { p_keyword: keyword || '' });
  if(error) throw error;
  return data || [];
}
/* the resume and contact details: any signed-in account, the owner, or staff
   (free since 2026-09-13; the Talent Access subscription is retired) */
async function talentContact(userId){
  if(!sb) return null;
  const { data, error } = await sb.rpc('talent_contact', { p_user: userId });
  if(error) return null;
  return (data && data[0]) || null;
}
async function fetchTalentKeywords(userId){
  if(!sb || !userId) return [];
  const { data, error } = await sb.from('talent_keywords').select('keyword').eq('user_id', userId).order('keyword');
  if(error){ console.warn('fetchTalentKeywords', error.message); return []; }
  return (data || []).map(r => r.keyword);
}
/* ---- notifications inbox: the bell in the header ---- */
/* Profile and Admin (2026-11-27): audience says whose news a notice is. The
   staff queue is 'admin' (notify_staff marks it); everything else, an admin's
   own account included, is 'profile'. Each audience gets its own latest 50,
   so hundreds of staff alerts never push a person's own notices out. */
async function fetchNotifications(){
  if(!sb) return [];
  const q = aud => sb.from('notifications')
    .select('id, sender_name, sender_avatar, subject, body, link, read_at, created_at, audience')
    .eq('audience', aud).order('created_at', { ascending: false }).limit(50);
  const [p, a] = await Promise.all([q('profile'), q('admin')]);
  if(p.error || a.error){ console.error('fetchNotifications', p.error || a.error); return []; }
  return [...(p.data || []), ...(a.data || [])].sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
}
async function markNotificationRead(id){
  if(!sb) return;
  const { error } = await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).is('read_at', null);
  if(error) console.error('markNotificationRead', error);
}
async function markAllNotificationsRead(audience){
  if(!sb) return;   // RLS scopes this to the signed-in user's own rows
  let q = sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null);
  if(audience) q = q.eq('audience', audience);   // Mark all read acts on the open tab only
  const { error } = await q;
  if(error) console.error('markAllNotificationsRead', error);
}
async function deleteNotification(id){
  if(!sb) return;
  const { error } = await sb.from('notifications').delete().eq('id', id);
  if(error) console.error('deleteNotification', error);
}
/* Staff only (the RPC refuses everyone else). to: a list of handles/emails,
   'keyword:<kw>', or everyone / individuals / companies. Resolves to
   { sent, unknown[] }, unknown lists the names that matched nobody. */
async function sendNotification(to, subject, body, link){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('send_notification', { p_to: to, p_subject: subject, p_body: body, p_link: link || null });
  if(error){ console.error('sendNotification', error); return { error: error.message }; }
  return { sent: (data && data.sent) || 0, unknown: (data && data.unknown) || [] };
}

/* ---- jobs (MVP2): posted by a company owner, free, live once staff approve it ---- */
async function postJob(slug, fields){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.from('jobs')
    .insert({ company_slug: slug, title: fields.title, location: fields.location || null,
              description: fields.description || null, apply_email: fields.apply_email || null,
              years_experience: fields.years_experience == null ? null : fields.years_experience,
              docs: Array.isArray(fields.docs) ? fields.docs : [] })
    .select('id').single();
  if(error) return { error: error.message };
  return { id: data.id };
}
/* Delete a posted job for good (Jacob, 2026-09-15). The database's delete
   policy is the guard: the owning company or staff, nobody else. Applications
   on it go with it (on delete cascade). */
async function deleteJob(id){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('jobs').delete().eq('id', id).select('id');
  if(error) return error.message;
  if(!data || !data.length) return 'That change was refused.';
  return '';
}
async function updateJob(id, fields){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('jobs').update(fields).eq('id', id).select('id');
  if(error) return error.message;
  if(!data || !data.length) return 'That change was refused.';
  return '';
}
async function setJobKeywords(id, keywords){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('set_job_keywords', { p_job: id, p_keywords: keywords || [] });
  if(error) return { error: /keyword_limit/.test(error.message) ? 'Ten keywords is the limit.' : error.message };
  return { keywords: data || [] };
}
/* a company's own jobs, with their keywords; owners see them live or not */
async function myJobs(slug){
  if(!sb || !slug) return [];
  const { data, error } = await sb.from('jobs').select('*, job_keywords(keyword)')
    .eq('company_slug', slug).order('created_at', { ascending: false });
  if(error){ console.error('myJobs', error); return null; }
  return (data || []).map(j => ({ ...j, keywords: (j.job_keywords || []).map(k => k.keyword).sort() }));
}
/* the live jobs one company has posted, for its public page (Jacob,
   2026-09-03). Live means approved and open; the read policy already limits an
   anonymous reader to exactly that, the filter here keeps the owner's own
   view of the page honest too. */
async function fetchCompanyJobs(slug){
  if(!sb || !slug) return [];
  const { data, error } = await sb.from('jobs').select('id, title, location, created_at, job_keywords(keyword)')
    .eq('company_slug', slug).is('closed_at', null).gt('paid_until', new Date().toISOString())
    .order('created_at', { ascending: false });
  if(error){ console.error('fetchCompanyJobs', error); return []; }
  return (data || []).map(j => ({ ...j, keywords: (j.job_keywords || []).map(k => k.keyword).sort() }));
}
/* ---- college clubs and projects (Jacob's hiring brief, 2026-09-29) ----
   A club is a companies row with kind = 'club'; its projects are their own
   rows. Both are public reads under RLS, so the column lists are explicit. */
const PROJECT_COLS = 'id, company_slug, title, year, summary, cover_url, pics, docs, videos, other_docs, team, parts, published, created_at';
/* every project on one club page, newest first (the owner also sees unpublished ones) */
async function fetchProjects(slug){
  if(!sb || !slug) return [];
  const { data, error } = await sb.from('projects').select(PROJECT_COLS)
    .eq('company_slug', slug).order('created_at', { ascending: false });
  if(error){ console.warn('fetchProjects', error.message); return []; }
  return data || [];
}
/* the projects a person is tagged on, with the club they belong to: the
   source of the Project badges on that person's page */
async function fetchProjectsForHandle(handle){
  if(!sb || !handle) return [];
  const { data, error } = await sb.from('projects')
    .select('id, company_slug, title, year, cover_url, team, companies(name, handle, logo, kind, college_name)')
    .eq('published', true).contains('team', [{ handle: handle.toLowerCase() }])
    .order('created_at', { ascending: false });
  if(error){ console.warn('fetchProjectsForHandle', error.message); return []; }
  return data || [];
}
/* the club pages that list this person: officers (team) earn a Leadership
   badge, members (members) a Member badge. Two reads, merged, one entry per
   club with the higher of the two. */
async function fetchClubRoles(handle){
  if(!sb || !handle) return [];
  const h = handle.toLowerCase();
  const cols = 'name, handle, logo, college_name, team, members';
  const [a, b] = await Promise.all([
    sb.from('companies').select(cols).eq('kind', 'club').eq('published', true).contains('team', [{ handle: h }]),
    sb.from('companies').select(cols).eq('kind', 'club').eq('published', true).contains('members', [{ handle: h }])]);
  if(a.error) console.warn('fetchClubRoles', a.error.message);
  if(b.error) console.warn('fetchClubRoles', b.error.message);
  /* only an approved person carries the badge (2026-10-28; people from
     before approvals have no status and count as approved). Its text and
     colour are what staff set, else the officer's title or the club's name. */
  /* and, since 2026-12-01, only once they accepted the invite (confirmed false = not yet) */
  const live = p => p && (!p.status || p.status === 'Approved') && p.confirmed !== false;
  const color = p => (p && p.badge && /^#[0-9a-f]{6}$/i.test(p.badge.color || '')) ? p.badge.color : '';
  const find = (list, k) => (Array.isArray(list) ? list : []).find(t => t && String(t.handle || '').toLowerCase() === k);
  const out = new Map();
  /* officers (team) and their Leadership badges are gone since 2026-11-27:
     a project has Team Members only */
  for(const c of (b.data || [])){
    const me = find(c.members, h);
    if(out.has(c.handle) || !live(me)) continue;
    out.set(c.handle, { name: c.name, handle: c.handle, logo: c.logo, college_name: c.college_name, kind: 'member', role: 'Member',
      badge: (me.badge && String(me.badge.text || '').trim()) || c.name, color: color(me) });
  }
  return [...out.values()];
}
/* a second page for the club, owned by the signed-in account; the database
   checks the address and the name and refuses a sixth club */
async function createClubPage(handle, name, college){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('create_club_page', { p_handle: handle, p_name: name, p_college: college || null });
  if(error){
    const m = error.message || '';
    return { error: /handle_taken/.test(m) ? 'That address is taken.' : /handle_format/.test(m) ? 'That address is not allowed. Use 3 to 32 letters, numbers, dashes or underscores.'
      : /club_limit/.test(m) ? 'Five club pages is the limit for one account.' : /club_name/.test(m) ? 'The club needs a name.'
      : /club_college/.test(m) ? 'Which college or university is the club at?' : m };
  }
  return { slug: data };
}
/* ---- club invite links (2026-10-05) ----
   The owner gets one link per role; anyone holding a link can read which
   club it is for; a signed-in account accepts it and is added to the club. */
const INVITE_OK = t => /^[a-f0-9]{32,64}$/.test(String(t || ''));
async function clubInviteLink(slug, role){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('club_invite_link', { p_slug: slug, p_role: role || 'member' });
  if(error) return { error: /not_a_club/.test(error.message) ? 'Only a club page has invite links.' : error.message };
  return { token: data, url: 'https://circuits.com/register?club=' + data };
}
async function revokeClubInvite(slug, role){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('revoke_club_invite', { p_slug: slug, p_role: role || 'member' });
  return error ? error.message : '';
}
async function clubInviteInfo(token){
  if(!sb || !INVITE_OK(token)) return null;
  const { data, error } = await sb.rpc('club_invite_info', { p_token: token });
  if(error){ console.warn('club_invite_info', error.message); return null; }
  return (data && data[0]) || null;
}
async function acceptClubInvite(token){
  if(!sb) return { error: 'No connection' };
  if(!INVITE_OK(token)) return { error: 'That invite link is not valid.' };
  const { data, error } = await sb.rpc('accept_club_invite', { p_token: token });
  if(error) return { error: /bad_invite/.test(error.message) ? 'That invite link has expired or was reset.' : /no_profile/.test(error.message) ? 'Finish creating your account first.' : error.message };
  return { handle: data };
}
/* Members & Officers emails (2026-10-28): private, readable by the club's
   owner and staff only, keyed '<club slug>:<person id>'. */
async function fetchClubEmails(slugs){
  if(!sb || !slugs || !slugs.length) return {};
  const { data, error } = await sb.from('club_emails').select('company_slug, person_id, email').in('company_slug', slugs);
  if(error){ console.warn('fetchClubEmails', error.message); return {}; }
  const out = {};
  (data || []).forEach(r => { out[r.company_slug + ':' + r.person_id] = r.email; });
  return out;
}
/* the whole set for one club: rows given are written, any other row goes */
/* Team invites (2026-12-01): the projects that invited the signed-in person,
   and Accept or Decline. The database finds the person from the session. */
/* the synonym list the search uses (2026-12-01), readable by anyone */
async function fetchSynonyms(){
  if(!sb) return [];
  const { data, error } = await sb.from('search_synonyms').select('group_id, words');
  if(error){ console.warn('fetchSynonyms', error.message); return []; }
  return data || [];
}
async function fetchTeamInvites(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('my_team_invites');
  if(error){ console.warn('fetchTeamInvites', error.message); return []; }
  return data || [];
}
async function respondTeamInvite(slug, accept){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('respond_team_invite', { p_slug: slug, p_accept: !!accept });
  return error ? (/no_invite/.test(error.message) ? 'That invite is no longer open.' : error.message) : '';
}
async function saveClubEmails(slug, list){
  if(!sb) return 'No connection';
  const keep = (list || []).filter(x => x && x.person_id && x.email);
  if(keep.length){
    const { error } = await sb.from('club_emails').upsert(keep.map(x => ({ company_slug: slug, person_id: x.person_id, email: x.email })));
    if(error) return error.message;
  }
  let q = sb.from('club_emails').delete().eq('company_slug', slug);
  if(keep.length) q = q.not('person_id', 'in', '(' + keep.map(x => x.person_id).join(',') + ')');
  const { error } = await q;
  return error ? error.message : '';
}
/* staff: approve, deny or badge the people on a club page (the database lets
   only staff change status and badge) */
async function updateClubPeople(slug, fields){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('companies').update(fields).eq('slug', slug).select('slug');
  if(error) return error.message;
  return data && data.length ? '' : 'That change was refused.';
}
/* the invite a visitor arrived with, kept until an account accepts it */
const INVITE_KEY = 'cx_club_invite';
function rememberInvite(t){ try{ if(INVITE_OK(t)) localStorage.setItem(INVITE_KEY, t); }catch(e){} }
function pendingInvite(){ try{ const t = localStorage.getItem(INVITE_KEY) || ''; return INVITE_OK(t) ? t : ''; }catch(e){ return ''; } }
function forgetInvite(){ try{ localStorage.removeItem(INVITE_KEY); }catch(e){} }
/* every live Directory keyword with its company, for the Global Directory
   List at circuits.com/global (Jacob, 2026-10-28). Public columns only, no
   club keywords. */
async function fetchGlobalDirectory(){
  if(!sb) throw new Error('no connection');
  const { data, error } = await allRows(() => sb.from('applications').select('company, company_slug, company_handle, logo, keyword')
    .eq('status', 'Approved').eq('paused', false).eq('is_club', false).eq('is_part', false).order('id'));
  if(error) throw error;
  return (data || []).filter(r => r.keyword);
}
/* every live Parts Keyword with its company, for the Global Parts Directory
   at circuits.com/parts (Jacob, 2026-12-13: Parts is its own platform).
   Public columns only. */
async function fetchGlobalParts(){
  if(!sb) throw new Error('no connection');
  const { data, error } = await allRows(() => sb.from('applications').select('id, company, company_slug, company_handle, logo, keyword, website, phone, email, contact, description, badge, docs')
    .eq('status', 'Approved').eq('paused', false).eq('is_part', true).order('id'));
  if(error) throw error;
  return (data || []).filter(r => r.keyword);
}
/* every approved club page, for the Global Club List at circuits.com/clubs
   (Jacob, 2026-10-12: Search Clubs is its own index, like the Directory).
   Staff approve a club under Admin, Manage Clubs before it is listed. Each
   club carries its approved Club Keywords so the list can be searched. */
async function fetchClubs(){
  if(!sb) return [];
  const { data, error } = await sb.from('companies').select('slug, name, handle, logo, email, college_name, college_logo, tagline, description, team, members, program, program_ok')
    .eq('kind', 'club').eq('club_status', 'Approved').eq('published', true).is('suspended_at', null).order('name');
  if(error){ console.warn('fetchClubs', error.message); return []; }
  const rows = data || [];
  const slugs = rows.map(r => r.slug);
  const kw = slugs.length ? await sb.from('applications').select('company_slug, keyword').in('company_slug', slugs).eq('status', 'Approved').eq('is_club', true) : { data: [] };
  const by = {};
  (kw.data || []).forEach(k => { if(k.keyword) (by[k.company_slug] = by[k.company_slug] || []).push(k.keyword); });
  rows.forEach(r => { r.keywords = by[r.slug] || []; });
  return rows;
}
/* owner writes; RLS refuses anyone who does not own the club page */
async function saveProject(p){
  if(!sb) return { error: 'No connection' };
  const row = { company_slug: p.company_slug, title: p.title, year: p.year || null, summary: p.summary || null,
    cover_url: p.cover_url || null, pics: p.pics || [], docs: p.docs || [], videos: p.videos || [], other_docs: p.other_docs || [],
    team: p.team || [], parts: p.parts || [], published: p.published !== false };
  const q = p.id ? sb.from('projects').update(row).eq('id', p.id) : sb.from('projects').insert(row);
  const { data, error } = await q.select('id');
  if(error) return { error: error.message };
  if(!data || !data.length) return { error: 'That change was refused.' };
  return { id: data[0].id };
}
/* staff: every project in every club showcase, for Club Admin, Projects */
async function fetchAllProjects(slugs){
  if(!sb || !slugs || !slugs.length) return [];
  const { data, error } = await sb.from('projects').select(PROJECT_COLS)
    .in('company_slug', slugs).order('created_at', { ascending: false });
  if(error){ console.warn('fetchAllProjects', error.message); return []; }
  return data || [];
}
/* staff (or the club's owner): show or hide one project on the club page */
async function setProjectPublished(id, published){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('projects').update({ published }).eq('id', id).select('id');
  if(error) return error.message;
  if(!data || !data.length) return 'That change was refused.';
  return '';
}
async function deleteProject(id){
  if(!sb) return 'No connection';
  const { error } = await sb.from('projects').delete().eq('id', id);
  return error ? error.message : '';
}

/* the public board: live jobs under a keyword, or every live job when blank */
async function jobSearch(keyword){
  if(!sb) throw new Error('no connection');
  const { data, error } = await sb.rpc('job_search', { p_keyword: keyword || '' });
  if(error) throw error;
  return data || [];
}
async function myApplications(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('my_applications');
  if(error) return [];
  return data || [];
}
/* apply once; the employer is emailed by the notify function afterwards */
async function applyToJob(jobId, note){
  if(!sb) return 'No connection';
  const u = await currentUser(); if(!u) return 'Not signed in';
  const { error } = await sb.from('job_applications').insert({ job_id: jobId, user_id: u.id, note: (note || '').trim() || null });
  if(error) return /duplicate|unique/i.test(error.message) ? 'You already applied to this job.' : error.message;
  try{
    const { data: s } = await sb.auth.getSession();
    const jwt = s && s.session && s.session.access_token;
    await fetch(SUPABASE_URL + '/functions/v1/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + jwt },
      body: JSON.stringify({ kind: 'job-apply', job_id: jobId })
    });
  }catch(e){ console.warn('employer not notified', e); }
  return '';
}
async function jobApplicants(jobId){
  if(!sb) return [];
  const { data, error } = await sb.rpc('job_applicants', { p_job: jobId });
  if(error){ console.error('jobApplicants', error); return null; }
  return data || [];
}

/* ---- staff: recruits and job approvals ---- */
/* Everyone who has switched their listing on, plus anyone who has started
   (a position or keywords saved) but not switched it on yet, so staff can see
   what is coming and approve ahead of time (Jacob, 2026-09-09: "I don't see
   them populating the recruiting applications"). Keywords ride along. */
async function fetchRecruits(){
  if(!sb) return [];
  const { data, error } = await sb.from('profiles')
    .select('user_id, handle, display_name, title, years, talent_listed, talent_hidden, talent_status, updated_at, photo_url')
    .or('talent_listed.eq.true,title.not.is.null').order('updated_at', { ascending: false }).limit(500);
  if(error){ console.error('fetchRecruits', error); return []; }
  const rows = data || [];
  const ids = rows.map(r => r.user_id);
  const kw = ids.length ? await sb.from('talent_keywords').select('user_id, keyword, enabled').in('user_id', ids).order('keyword') : { data: [] };
  const byUser = {};
  (kw.data || []).forEach(k => { (byUser[k.user_id] = byUser[k.user_id] || []).push(k); });
  rows.forEach(r => { r.keywords = byUser[r.user_id] || []; });
  return rows;
}
/* Staff decide who appears on the Talent Board: Pending, Approved or
   Denied. The guard trigger silently reverts anyone else's change. */
async function setTalentStatus(userId, status){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('profiles').update({ talent_status: status }).eq('user_id', userId).select('user_id');
  if(error) return error.message;
  if(!data || !data.length) return 'That change was refused.';
  return '';
}
/* staff: the Jail tab (tools/bot-jail.sql). Every account with a bot or
   sanctions flag; jail, release and delete are checked against the staff
   table in the database. */
/* staff: each account's location clues for the Activity map (tools/account-map.sql) */
async function fetchAccountMap(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_account_map');
  if(error){ console.error('fetchAccountMap', error); return []; }
  return data || [];
}
async function fetchFlaggedAccounts(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_flagged_accounts');
  if(error){ console.error('fetchFlaggedAccounts', error); return []; }
  return data || [];
}
/* staff: the safety score for every account, keyed by user id, company slug and handle (tools/jail-review.sql) */
async function fetchBotScores(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_bot_scores');
  if(error){ console.error('fetchBotScores', error); return []; }
  return data || [];
}
/* staff: pages with no account that the safety checks flagged (tools/safety-checks.sql) */
/* staff: an account's sign-in IPs with their countries (tools/staff-emails.sql) */
/* staff: each account's sign-in countries and shared IPs (tools/staff-emails.sql) */
async function fetchAccountGeo(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_account_geo');
  if(error){ console.error('fetchAccountGeo', error); return []; }
  return data || [];
}
/* staff: hold the admin alerts during an import, then send one summary (tools/staff-emails.sql) */
async function adminBulkStart(){ if(sb) await sb.rpc('admin_bulk_start'); }
async function adminBulkEnd(subject, body){ if(sb) await sb.rpc('admin_bulk_end', { p_subject: subject, p_body: body }); }
/* staff: an account's record: past sign-in emails, every IP, what happened (tools/account-records.sql) */
async function fetchAccountRecord(userId){
  if(!sb) return null;
  const { data, error } = await sb.rpc('admin_account_record', { p_user: userId });
  if(error){ console.error('fetchAccountRecord', error); return null; }
  return data;
}
/* owner: delete a project page by typing its name (tools/project-delete.sql) */
async function deleteOwnProject(slug, name){
  if(!sb) return 'Not connected.';
  const { error } = await sb.rpc('delete_own_project', { p_slug: slug, p_name: name });
  return error ? error.message : null;
}
async function setCompanyPublished(slug, published){
  if(!sb) return 'Not connected.';
  const { error } = await sb.from('companies').update({ published }).eq('slug', slug);
  return error ? error.message : null;
}
async function fetchAccountIps(userId){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_account_ips', { p_user: userId });
  if(error){ console.error('fetchAccountIps', error); return []; }
  return data || [];
}
async function fetchFlaggedPages(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_flagged_pages');
  if(error){ console.error('fetchFlaggedPages', error); return []; }
  return data || [];
}
async function keepJailed(userId){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('admin_keep_jailed', { p_user: userId });
  return error ? error.message : '';
}
async function setJailed(userId, jail, reason){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('admin_set_jailed', { p_user: userId, p_jail: !!jail, p_reason: reason || null });
  return error ? error.message : '';
}
async function deleteJailedAccount(userId, reason){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('admin_delete_account', { p_user: userId, p_reason: reason || null });
  return error ? error.message : '';
}
async function rescanAccounts(){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('admin_rescan_accounts');
  return error ? error.message : '';
}
/* the owner's own jail status: the portal says "under review" (2026-12-21) */
async function fetchMyReviewStatus(){
  if(!sb) return null;
  const { data } = await sb.rpc('my_review_status');
  return data || null;
}
/* Staff only. Removes the company and everything hanging off it (listings,
   jobs, reviews, requests); the owner's sign-in and personal profile stay. */
async function deleteCompany(slug, reason){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('delete_company', { p_slug: slug, p_reason: reason || null });
  if(error){ console.error('deleteCompany', error); return error.message; }
  return '';
}
async function setTalentAccess(slug, untilIso){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('companies').update({ talent_access_until: untilIso }).eq('slug', slug).select('slug');
  if(error) return error.message;
  if(!data || !data.length) return 'That change was refused.';
  return '';
}
async function fetchAllJobs(){
  if(!sb) return [];
  const { data, error } = await sb.from('jobs').select('*, job_keywords(keyword), companies(name, handle, logo)')
    .order('created_at', { ascending: false }).limit(500);
  if(error){ console.error('fetchAllJobs', error); return []; }
  return (data || []).map(j => ({ ...j, keywords: (j.job_keywords || []).map(k => k.keyword).sort(),
    company_name: j.companies ? j.companies.name : j.company_slug, company_handle: j.companies ? j.companies.handle : null,
    company_logo: j.companies ? j.companies.logo : null }));
}
async function hasTalentAccess(){
  if(!sb) return false;
  const { data } = await sb.rpc('has_talent_access');
  return !!data;
}
/* Register: the account and the circuits.com address are created together.
   The handle rides along as signup metadata because email confirmation means
   there is no session yet, a trigger turns it into the profile row, so the
   address is held from the moment the account exists. */
async function registerProfile(email, password, handle, displayName, captchaToken, inviteToken, keywords, formMs){
  if(!sb) return 'No connection';
  /* a club invite rides along to the welcome page, which enrols the new
     account once the email is confirmed (Jacob, 2026-10-05) */
  const back = location.origin + '/welcome' + (inviteToken && /^[a-f0-9]{32,64}$/.test(inviteToken) ? '?club=' + inviteToken : '');
  const { data: made, error } = await sb.auth.signUp({
    email, password,
    options: {
      /* keywords at sign-up (2026-10-30): filed as requests on confirmation */
      data: { handle: (handle||'').toLowerCase().trim(), display_name: displayName || '',
              keywords: (keywords || []).map(cleanKw).filter(k => k && k.length >= 2).slice(0, 10),
              /* how long the form was open; the bot score reads it, and its
                 absence marks a sign-up that skipped the form (bot-jail.sql) */
              form_ms: Math.max(0, Math.round(formMs || 0)) },
      emailRedirectTo: back,   // confirming lands on the on-boarding page (Jacob, 2026-09-20; was Get Listed from 2026-09-03)
      captchaToken: captchaToken || undefined
    }
  });
  if(!error) logSignupIp(made && made.user);
  return error ? error.message : '';
}

/* ---- public reads ---- */
async function fetchCompany(slug){
  if(!sb || !slug) return null;
  const { data, error } = await sb.from('companies').select('*').eq('slug', slug).maybeSingle();
  if(error){ console.error('fetchCompany', error); return null; }
  return data;
}
/* Public pages address a company by its handle, not its internal slug. */
async function fetchCompanyByHandle(handle){
  if(!sb || !handle) return null;
  const { data, error } = await sb.from('companies')
    .select('*').eq('handle', (handle||'').toLowerCase()).maybeSingle();
  // null means "this address is free"; a failed lookup must not claim that
  if(error){ console.error('fetchCompanyByHandle', error); throw error; }
  return data;
}
/* Live keywords for a company, in the permanent order they were claimed. */
async function fetchCompanyKeywords(slug){
  if(!sb || !slug) return [];
  const { data, error } = await sb.from('applications').select(APP_PUBLIC_COLS)
    .eq('company_slug', slug).eq('status','Approved')
    .order('created_at', { ascending:true });
  if(error){ console.error('fetchCompanyKeywords', error); return []; }
  return (data||[]).filter(r => !r.paused && r.keyword);
}
async function fetchReviews(slug){
  if(!sb || !slug) return [];
  const { data, error } = await sb.from('reviews').select(REVIEW_PUBLIC_COLS)
    .eq('company_slug', slug).eq('status','Approved')
    .order('created_at', { ascending:false });
  if(error){ console.error('fetchReviews', error); return []; }
  return data || [];
}
/* ---- public writes ---- */
async function submitReview(slug, r){
  if(!sb) throw new Error('No connection');
  const { error } = await sb.from('reviews').insert({
    company_slug: slug, application_id: r.application_id || null, author_name: r.name, author_email: r.email,
    rating: r.rating, body: r.body, status: 'Pending'
  });
  if(error){ console.error('submitReview', error); throw error; }
}
/* Returns { id, token }. The token is the buyer's only way back to this
   conversation, they have no account, by design, and anon cannot read the
   table. It goes in their confirmation email and nowhere else. */
async function submitInquiry(slug, q){
  if(!sb) throw new Error('No connection');
  const { data, error } = await sb.rpc('create_inquiry', {
    p_slug: slug, p_name: q.name, p_email: q.email, p_company: q.company || null,
    p_phone: q.phone || null, p_subject: q.subject || null, p_body: q.body,
    p_quantity: q.quantity || null, p_part_number: q.part_number || null
  });
  if(error){ console.error('submitInquiry', error); throw error; }
  return data || null;
}

/* ---- the buyer's side of the conversation ----
   No account: the token in their emailed link is the credential. It reaches a
   SECURITY DEFINER function that returns one thread and nothing else, so the
   tables stay closed to anon. */
async function fetchThreadByToken(token){
  if(!sb || !token) return null;
  const { data, error } = await sb.rpc('thread_by_token', { p_token: token });
  if(error){ console.error('thread_by_token', error); throw error; }
  return data || null;
}
async function postBuyerMessage(token, body){
  if(!sb) return 'no-connection';
  const { data, error } = await sb.rpc('post_buyer_message', { p_token: token, p_body: body });
  if(error){ console.error('post_buyer_message', error); return error.message; }
  return data;                       // 'ok' | 'empty' | 'closed' | 'rate-limited' | 'not-found'
}

/* Tells the buyer a reply is waiting. The supplier must be signed in: the
   function checks they own the thread before it will email anyone. */
async function notifyBuyerOfReply(inquiryId, body){
  try{
    const { data: s } = await sb.auth.getSession();
    const jwt = s && s.session && s.session.access_token;
    if(!jwt) return false;
    const res = await fetch(SUPABASE_URL + '/functions/v1/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + jwt },
      body: JSON.stringify({ kind: 'reply', inquiry_id: inquiryId, body: body })
    });
    const out = await res.json().catch(() => null);
    if(!out || !out.ok) console.warn('buyer not notified:', out && out.error);
    return !!(out && out.ok);
  }catch(err){ console.warn('buyer notification failed', err); return false; }
}

/* Tells a supplier their listing was approved or denied. Staff only, checked
   server-side against the staff table, not asked politely here. */
async function notifyDecision(applicationId, reason){
  try{
    const { data: s } = await sb.auth.getSession();
    const jwt = s && s.session && s.session.access_token;
    if(!jwt) return false;
    const res = await fetch(SUPABASE_URL + '/functions/v1/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + jwt },
      body: JSON.stringify({ kind: 'decision', application_id: applicationId, reason: reason || '' })
    });
    const out = await res.json().catch(() => null);
    if(!out || !out.ok) console.warn('decision not sent:', out && out.error);
    return !!(out && out.ok);
  }catch(err){ console.warn('decision email failed', err); return false; }
}

/* ---- analytics ----
   visitor id is a random string kept in localStorage so repeat page loads by
   the same browser collapse into one unique hit at query time.

   Only set once the visitor has accepted analytics, see analytics.js, which
   owns the cx_consent key. Decline and we still record the view so the company
   sees its traffic; the row just carries no identifier, so it cannot be tied
   to anything or anyone. */
function visitorId(){
  try{
    if(localStorage.getItem('cx_consent') !== 'yes'){
      localStorage.removeItem('cx_v');      // clean up if they change their mind
      return null;
    }
    let v = localStorage.getItem('cx_v');
    if(!v){ v = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('cx_v', v); }
    return v;
  }catch(e){ return null; }
}
function trackEvent(slug, kind, keyword){
  if(!sb || !slug) return;
  // fire and forget: analytics must never block or break the page
  sb.from('profile_events').insert({
    company_slug: slug, kind, keyword: keyword || null, visitor: visitorId()
  }).then(null, e => console.warn('trackEvent', e));
}

/* ---- owner reads/writes (RLS decides what is visible) ---- */
/* The page picker (Jacob, 2026-10-12): the person's own page first, then the
   clubs they run, each with its kind and contact. Falls back to
   my_companies() if the newer function is missing. */
async function myPages(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('my_pages');
  if(error){ console.warn('myPages', error.message); return myCompanies(); }
  return data || [];
}
async function myCompanies(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('my_companies');
  if(error){ console.error('myCompanies', error); throw error; }
  return data || [];
}
/* A row-level-security refusal is NOT an error in PostgREST, a blocked update
   returns success with zero rows touched. Selecting the row back is the only
   way to tell "saved" from "silently discarded". */
async function updateCompany(slug, fields){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('companies').update(fields).eq('slug', slug).select('slug');
  if(error){ console.error('updateCompany', error); return error.message; }
  if(!data || !data.length) return 'nothing was saved. This account does not have permission to edit this company.';
  return null;
}
async function fetchMyListings(slug){
  if(!sb) return [];
  const { data, error } = await sb.from('applications').select('*')
    .eq('company_slug', slug).order('created_at', { ascending:true });
  if(error){ console.error('fetchMyListings', error); return null; }
  return data || [];
}
async function fetchMyReviews(slug){
  if(!sb) return [];
  const { data, error } = await sb.from('reviews').select('*')
    .eq('company_slug', slug).order('created_at', { ascending:false });
  if(error){ console.error('fetchMyReviews', error); return []; }
  return data || [];
}
async function replyToReview(id, reply){
  if(!sb) return;
  const { error } = await sb.from('reviews').update({ reply }).eq('id', id);
  if(error) console.error('replyToReview', error);
}
async function fetchInquiries(slug){
  if(!sb) return [];
  const { data, error } = await sb.from('inquiries').select('*')
    .eq('company_slug', slug).order('created_at', { ascending:false });
  if(error){ console.error('fetchInquiries', error); return []; }
  return data || [];
}
async function setInquiryStatus(id, status){
  if(!sb) return;
  const { error } = await sb.from('inquiries').update({ status }).eq('id', id);
  if(error) console.error('setInquiryStatus', error);
}
async function fetchThread(inquiryId){
  if(!sb) return [];
  const { data, error } = await sb.from('inquiry_messages').select('*')
    .eq('inquiry_id', inquiryId).order('created_at');
  if(error){ console.error('fetchThread', error); return []; }
  return data || [];
}
async function postMessage(inquiryId, body){
  if(!sb) return 'No connection';
  const { error } = await sb.from('inquiry_messages').insert({ inquiry_id: inquiryId, body, author: 'supplier' });
  if(error){ console.error('postMessage', error); return error.message; }
  return null;
}
/* Views over a window, bucketed to suit it. Returns [{bucket, hits}]. */
async function companyViews(slug, fromIso, toIso, bucket){
  if(!sb || !slug) return [];
  const { data, error } = await sb.rpc('company_views',
    { p_slug: slug, p_from: fromIso, p_to: toIso, p_bucket: bucket || 'day' });
  if(error){ console.error('companyViews', error); return []; }
  return data || [];
}
async function companyStats(slug, days){
  if(!sb) return [];
  const { data, error } = await sb.rpc('company_stats', { p_slug: slug, p_days: days || 30 });
  if(error){ console.error('companyStats', error); return []; }
  return data || [];
}

/* ---- claiming ---- */
/* No account required: accounts are only created through Get Listed, so a
   claim is a request that staff verify and fulfil in the admin console. */
async function submitClaim(slug, c){
  if(!sb) return 'No connection';
  const user = await currentUser();
  const { error } = await sb.from('claims').insert({
    company_slug: slug, user_id: user ? user.id : null,
    email: c.email || (user && user.email) || '',
    name: c.name || null, role_title: c.role_title || null,
    evidence: c.evidence || null, status: 'Pending'
  });
  if(error){ console.error('submitClaim', error); return error.message; }
  return null;
}
async function fetchClaims(){
  if(!sb) return [];
  const { data, error } = await sb.from('claims').select('*').order('created_at', { ascending:false });
  if(error){ console.error('fetchClaims', error); return []; }
  return data || [];
}
/* Whoever gets a claim approved receives that listing's quote requests, so the
   question staff are really answering is "is this person actually from this
   company". Until now they had only the claimant's own typed justification.
   This compares the email domain against the company's website and its listed
   contact address, in the database, so a claimant cannot influence the answer.
   It never decides anything: it hands staff the one cheap fact worth knowing. */
async function claimEvidence(slug, email){
  if(!sb) return null;
  const { data, error } = await sb.rpc('claim_evidence', { p_slug: slug, p_email: email || '' });
  if(error){ console.error('claim_evidence', error); return null; }
  return (data && data[0]) || null;
}
/* Staff approval of a claim is what actually grants access. The claimant has no
   account when they ask, so approval attaches the login by email, create it in
   Supabase Auth first if it does not exist yet. */
async function decideClaim(claim, approve){
  if(!sb) return;
  if(approve){
    const { data, error } = await sb.rpc('attach_company_user',
      { p_slug: claim.company_slug, p_email: claim.email });
    if(error){ console.error('decideClaim attach', error); return error.message; }
    if(data === 'no-account'){
      /* No login yet, the notify function invites one (Supabase Auth sends
         that email itself, so this works before Resend is configured) and
         attaches the company to it. Staff-checked server-side. */
      const out = await inviteClaimant(claim.id);
      if(!out.ok){
        return 'No login exists for ' + claim.email + ' and the automatic invitation failed'
          + (out.error ? ' (' + out.error + ')' : '') + '. Create that user in Supabase Auth, then approve again.';
      }
    }
  }
  const { error } = await sb.from('claims').update({ status: approve ? 'Approved' : 'Denied' }).eq('id', claim.id);
  if(error){ console.error('decideClaim', error); return error.message; }
  return null;
}

/* ---- staff moderation ---- */
async function fetchAllReviews(){
  if(!sb) return [];
  const { data, error } = await sb.from('reviews').select('*').order('created_at', { ascending:false });
  if(error){ console.error('fetchAllReviews', error); return []; }
  return data || [];
}
async function setReviewStatus(id, status){
  if(!sb) return;
  const { error } = await sb.from('reviews').update({ status }).eq('id', id);
  if(error) console.error('setReviewStatus', error);
}

/* Current window, the window before it, and the view->contact->quote funnel,
   in one round trip. Returns null on failure rather than zeros, so the portal
   can say "unavailable" instead of quietly reporting a bad month. */
async function companyInsights(slug, days){
  if(!sb || !slug) return null;
  const { data, error } = await sb.rpc('company_insights', { p_slug: slug, p_days: days || 30 });
  if(error){ console.error('company_insights', error); return null; }
  return (data && data[0]) || null;
}

/* Emails the supplier that a quote request has arrived.
   The recipient is decided server-side from the company slug, this call
   cannot name an address, or the site would be an open spam relay.
   Never throws: the request is already saved in the database and visible in
   the supplier's portal, so a failed notification must not fail the form. */
async function notifySupplier(slug, quote, token){
  try{
    const res = await fetch(SUPABASE_URL + '/functions/v1/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
      /* the token lets the confirmation email link the buyer back to the
         thread; without it they get a copy of their request and no way back */
      body: JSON.stringify({ kind: 'quote', company_slug: slug, quote: quote, token: token || '' })
    });
    const out = await res.json().catch(() => null);
    if(!out || !out.ok) console.warn('supplier not notified:', out && out.error);
    return !!(out && out.ok);
  }catch(err){ console.warn('supplier notification failed', err); return false; }
}

/* Get Listed / Get another listing: the rows are saved, this asks the notify
   function to email the applicant a copy and the staff an alert, both from
   notifications@circuits.com. The function finds the rows by email + company
   and acknowledges each row once, so this can never mail anyone else.
   Never throws: the request is already in the database either way. */
async function notifyListingRequest(email, company){
  const tok = await (async () => { try{ const { data } = await sb.auth.getSession(); return data && data.session ? data.session.access_token : ''; }catch(e){ return ''; } })();
  try{
    const res = await fetch(SUPABASE_URL + '/functions/v1/notify', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', apikey: SUPABASE_KEY }, tok ? { Authorization: 'Bearer ' + tok } : {}),
      body: JSON.stringify({ kind: 'listing-request', email: email, company: company })
    });
    const out = await res.json().catch(() => null);
    if(!out || !out.ok) console.warn('listing request not acknowledged by email:', out && out.error);
    return !!(out && out.ok);
  }catch(err){ console.warn('listing request email failed', err); return false; }
}

/* One call to the notify function (audit item 7, 2026-09-21). The session
   token rides along when there is one. Every kind looks its addresses up in
   database rows, so nothing in the payload names where mail goes. Returns the
   function's JSON, or an {ok:false, error} of its own when the network failed. */
async function notifyFunction(kind, payload){
  let tok = '';
  if(sb){ try{ const { data } = await sb.auth.getSession(); tok = data && data.session ? data.session.access_token : ''; }catch(e){ tok = ''; } }
  try{
    const res = await fetch(SUPABASE_URL + '/functions/v1/notify', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', apikey: SUPABASE_KEY }, tok ? { Authorization: 'Bearer ' + tok } : {}),
      body: JSON.stringify(Object.assign({ kind: kind }, payload || {}))
    });
    const out = await res.json().catch(() => null);
    return out || { ok: false, error: 'no_response' };
  }catch(err){ console.warn('notify ' + kind + ' failed', err); return { ok: false, error: 'network' }; }
}

/* Every company, including suspended ones, staff only, enforced by the
   companies_read policy rather than by asking nicely here. */
/* staff: every club page with its owner's name and its Club Keywords, for
   Admin, Manage Clubs (Jacob, 2026-10-12) */
async function fetchAdminClubs(){
  if(!sb) return [];
  const { data, error } = await sb.from('companies')
    .select('slug, name, handle, email, contact, phone, website, logo, college_name, club_status, club_badge, program, program_ok, created_at, suspended_at, team, members')
    .eq('kind', 'club').order('created_at', { ascending: false });
  if(error){ console.error('fetchAdminClubs', error); return []; }
  const rows = data || [];
  const slugs = rows.map(r => r.slug);
  if(slugs.length){
    const kw = await sb.from('applications').select('company_slug, keyword, status').in('company_slug', slugs);
    const by = {};
    (kw.data || []).forEach(k => { if(k.keyword) (by[k.company_slug] = by[k.company_slug] || []).push(k); });
    rows.forEach(r => { r.keywords = by[r.slug] || []; });
  }
  return rows;
}
/* staff only: the guard trigger keeps anyone else's change from landing */
async function setClubStatus(slug, status){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('companies').update({ club_status: status }).eq('slug', slug).select('slug, club_status');
  if(error) return error.message;
  if(!data || !data.length || data[0].club_status !== status) return 'That change was refused.';
  return '';
}
/* staff: every profile URL with when it was made and whether its email is
   confirmed, plus company pages no profile owns (Jacob, 2026-10-28) */
/* staff: the contact details the sanctions check reads (Admin review lists,
   2026-12-14). Explicit columns, never select('*'). */
async function fetchCompanyContacts(slugs){
  if(!sb || !slugs.length) return [];
  const { data, error } = await sb.from('companies').select('slug, address, phone, website, email').in('slug', slugs);
  if(error){ console.warn('fetchCompanyContacts', error.message); return []; }
  return data || [];
}
async function fetchAdminProfiles(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_profiles');
  if(error){ console.error('fetchAdminProfiles', error); return []; }
  return data || [];
}
/* ---- Manage Accounts (Jacob, 2026-10-30) ----
   Staff only: every function here is refused by the database (or by the
   auth edge function) for anyone who is not staff. */
/* staff: where each account or company came from (tools/record-origin.sql) */
async function fetchOrigins(){
  if(!sb) return [];
  const { data, error } = await sb.from('record_origin').select('kind,ref,origin,note');
  if(error){ console.error('fetchOrigins', error); return []; }
  return data || [];
}
async function setOrigin(kind, ref, origin){
  if(!sb) return 'No connection';
  const { error } = origin === 'natural'
    ? await sb.from('record_origin').delete().match({ kind, ref })
    : await sb.from('record_origin').upsert({ kind, ref, origin, set_by: 'admin', set_at: new Date().toISOString() });
  return error ? error.message : '';
}
async function fetchAdminAccounts(){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_accounts');
  if(error){ console.error('fetchAdminAccounts', error); return []; }
  return data || [];
}
/* staff: everything the Stats page shows, in one call (2026-10-30) */
async function fetchAdminStats(days){
  if(!sb) return null;
  const { data, error } = await sb.rpc('admin_stats', { p_days: days });
  if(error){ console.error('fetchAdminStats', error); return null; }
  return data;
}
/* staff: per company, profile views and clicks on website, phone, email,
   documents and quote requests (Jake's short list, 2026-12-07) */
async function fetchCompanyClicks(days){
  if(!sb) return null;
  const { data, error } = await sb.rpc('admin_company_clicks', { p_days: days });
  if(error){ console.error('fetchCompanyClicks', error); return null; }
  return data || [];
}
/* staff: the logos of pages, by slug, for the pictures on All Profiles */
async function fetchCompanyLogos(slugs){
  if(!sb || !slugs || !slugs.length) return {};
  const { data, error } = await sb.from('companies').select('slug, logo').in('slug', slugs);
  if(error){ console.warn('fetchCompanyLogos', error.message); return {}; }
  const out = {};
  (data || []).forEach(r => { if(r.logo) out[r.slug] = r.logo; });
  return out;
}
/* a profile-only account gets its page, the way its owner's first save would */
async function adminEnsurePage(userId){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('admin_ensure_page', { p_user: userId });
  return error ? { error: error.message } : { slug: data };
}
/* live at once; the owner gets one notice, on the site and by email */
/* a page with no account passes its slug instead (tools/page-listings.sql) */
/* Add account with no email: a page the company claims later */
async function adminCreatePage(name, handle){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('admin_create_page', { p_name: name, p_handle: handle });
  return error ? { error: error.message } : { slug: data };
}
async function adminAddKeywords(userId, keywords, slug){
  if(!sb) return { error: 'No connection' };
  const { data, error } = await sb.rpc('admin_add_keywords', slug ? { p_user: null, p_keywords: keywords, p_slug: slug } : { p_user: userId, p_keywords: keywords });
  return error ? { error: error.message } : (data || {});
}
/* Manage Accounts' Parts box (2026-12-14): part numbers go live at once,
   cleaned the same way the parts form cleans them (tools/parts.sql) */
async function adminAddParts(userId, parts, slug){
  if(!sb) return { error: 'No connection' };
  const clean = parts.map(cleanPart).filter(Boolean);
  const { data, error } = await sb.rpc('admin_add_parts', slug ? { p_user: null, p_parts: clean, p_slug: slug } : { p_user: userId, p_parts: clean });
  return error ? { error: error.message } : (data || {});
}
async function adminSetHandle(userId, handle){
  if(!sb) return 'No connection';
  const { error } = await sb.rpc('admin_set_handle', { p_user: userId, p_handle: handle });
  if(!error) return '';
  const m = error.message || '';
  return /handle_reserved/.test(m) ? 'That address is reserved for a page of the site.'
    : /handle_format/.test(m) ? 'Use 3 to 32 letters, numbers, dashes or underscores.'
    : /handle_(company|profile)/.test(m) ? 'Another account already has that address.' : m;
}
async function adminUpdateProfile(userId, fields){
  if(!sb) return 'No connection';
  const { data, error } = await sb.from('profiles').update(fields).eq('user_id', userId).select('user_id');
  if(error) return error.message;
  return data && data.length ? '' : 'That change was refused.';
}
/* the sign-in email lives in Supabase Auth, so the auth edge function changes
   it, after checking the caller is staff */
async function adminSetEmail(userId, email){
  if(!sb) return { error: 'No connection' };
  const { data: s } = await sb.auth.getSession();
  const token = s && s.session && s.session.access_token;
  if(!token) return { error: 'Sign in again first.' };
  try{
    const res = await fetch(SUPABASE_URL + '/functions/v1/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token },
      body: JSON.stringify({ action: 'admin_set_email', user_id: userId, email })
    });
    const out = await res.json().catch(() => ({}));
    if(!res.ok || out.error) return { error: (out && out.error) || 'The change did not go through.' };
    return out;
  }catch(e){ return { error: 'Could not reach the server. Try again.' }; }
}
/* staff: send an account its password-reset email */
async function adminSendReset(userId){
  if(!sb) return { error: 'No connection' };
  const { data: s } = await sb.auth.getSession();
  const token = s && s.session && s.session.access_token;
  if(!token) return { error: 'Sign in again first.' };
  try{
    const res = await fetch(SUPABASE_URL + '/functions/v1/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token },
      body: JSON.stringify({ action: 'admin_send_reset', user_id: userId })
    });
    const out = await res.json().catch(() => ({}));
    if(!res.ok || out.error) return { error: (out && out.error) || 'The email did not go out.' };
    return out;
  }catch(e){ return { error: 'Could not reach the server. Try again.' }; }
}
/* staff: add an account; the auth function invites the person by email */
/* invites queued by Upload many: how many wait, and when the last goes */
async function adminInviteQueue(){
  if(!sb) return null;
  const { data, error } = await sb.rpc('admin_invite_queue');
  return error || !data ? null : (Array.isArray(data) ? data[0] : data);
}
async function adminCreateAccount(fields){
  if(!sb) return { error: 'No connection' };
  const { data: s } = await sb.auth.getSession();
  const token = s && s.session && s.session.access_token;
  if(!token) return { error: 'Sign in again first.' };
  try{
    const res = await fetch(SUPABASE_URL + '/functions/v1/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token },
      body: JSON.stringify(Object.assign({ action: 'admin_create_account' }, fields))
    });
    const out = await res.json().catch(() => ({}));
    if(!res.ok || out.error) return { error: (out && out.error) || 'The account was not made.' };
    return out;
  }catch(e){ return { error: 'Could not reach the server. Try again.' }; }
}
async function fetchAllCompanies(){
  if(!sb) return [];
  const { data, error } = await sb.from('companies')
    .select('slug, name, handle, email, kind, published, suspended_at, created_at, talent_access_until')
    .order('name');
  if(error){ console.error('fetchAllCompanies', error); return []; }
  return data || [];
}

/* Staff reads for the demand data. Both are refused by the database for
   anybody who is not staff, so this is convenience, not the control. */
async function fetchTopSearches(days, missedOnly){
  if(!sb) return [];
  const { data, error } = await sb.rpc('top_searches',
    { p_days: days || 30, p_missed_only: !!missedOnly });
  if(error){ console.error('top_searches', error); return []; }
  return data || [];
}
async function fetchWanted(){
  if(!sb) return [];
  const { data, error } = await sb.from('wanted').select('*')
    .order('at', { ascending:false }).limit(200);
  if(error){ console.error('fetchWanted', error); return []; }
  return data || [];
}
async function setWantedHandled(id, handled){
  if(!sb) return 'Not connected.';
  const { error } = await sb.from('wanted').update({ handled: !!handled }).eq('id', id);
  if(error){ console.error('setWantedHandled', error); return error.message; }
  return '';
}

/* The staff audit trail. Append-only in the database, so this is a faithful
   record of what was done and by whom, including by us. */
async function fetchSecurityLog(limit){
  if(!sb) return [];
  const { data, error } = await sb.from('security_log')
    .select('*').order('at', { ascending:false }).limit(limit || 100);
  if(error){ console.error('fetchSecurityLog', error); return []; }
  return data || [];
}

/* ---- suspension ----
   Deliberately not deletion. A suspended company keeps every row it had, so a
   dispute can be reversed and a returning customer picks up where they left
   off. The database does the enforcing: a suspended listing disappears from
   the directory and from keyword results, and its owner can neither edit it
   nor lift the suspension. See set_company_suspended() in the migration. */
async function suspendCompany(slug, suspend, reason){
  if(!sb) return 'Not connected.';
  const { error } = await sb.rpc('set_company_suspended',
    { p_slug: slug, p_suspend: !!suspend, p_reason: reason || null });
  if(error){ console.error('set_company_suspended', error); return error.message; }
  return '';
}
async function suspendProfile(handle, suspend, reason){
  if(!sb) return 'Not connected.';
  const { error } = await sb.rpc('set_profile_suspended',
    { p_handle: handle, p_suspend: !!suspend, p_reason: reason || null });
  if(error){ console.error('set_profile_suspended', error); return error.message; }
  return '';
}

/* ---- logo + gallery image storage (public bucket "logos") ---- */
async function uploadImage(file){ return uploadLogo(file); }

/* Send anyone who is not a signed-in admin back to the portal. There is one
   sign-in for the whole site now; admin is a property of the account. */
async function requireStaff(){
  const user = await currentUser();
  if(!user){ location.href = 'portal'; return false; }
  const staff = await checkStaff();
  if(!staff){
    document.body.innerHTML = '<div style="max-width:520px;margin:80px auto;font-family:Arial,sans-serif;text-align:center;color:#1a1a1a">'
      + '<h2>Not authorized</h2><p style="color:#5f6368">This account isn’t on the Circuits.com staff list. '
      + 'Sign in with an account that has admin.</p><p><a href="portal" style="color:#5f9b00;font-weight:600">Back to your profile</a></p></div>';
    return false;
  }
  return true;
}

/* ===================================================================
   Added 2026-08-20: keyword index (Browse + search suggestions),
   confirmation resend, claim invitations, unanswered-request report.
   =================================================================== */

/* Every live keyword, deduped on the same normalization search uses, with how
   many companies hold it. The sample fixture never leaves the database here, fake companies must not appear as suggestions or on Browse. Cached for the
   page's lifetime: the list changes when staff approve something, not mid-visit. */
let KW_INDEX = null;
async function fetchKeywordIndex(){
  if(KW_INDEX) return KW_INDEX;
  if(!sb) return [];
  try{
    const { data, error } = await allRows(() => sb.from('applications')
      .select('keyword, keyword_norm, company_slug, company')
      .eq('status', 'Approved').eq('paused', false).eq('is_club', false).eq('is_part', false).order('id'));
    if(error) throw error;
    const byNorm = new Map();
    for(const r of (data || [])){
      if(!r.keyword || !r.keyword_norm) continue;
      if(r.keyword_norm === 'sample' || /^sample-/.test(r.company_slug || '')) continue;
      const cur = byNorm.get(r.keyword_norm) || { keyword: r.keyword, norm: r.keyword_norm, companies: new Set() };
      cur.companies.add(r.company);
      byNorm.set(r.keyword_norm, cur);
    }
    KW_INDEX = [...byNorm.values()]
      .map(k => ({ keyword: k.keyword, norm: k.norm, companies: k.companies.size }))
      .sort((a, b) => a.keyword.localeCompare(b.keyword));
  }catch(err){
    console.warn('fetchKeywordIndex', err);
    return [];   // a failed load must not break search; suggestions just stay off
  }
  return KW_INDEX;
}

/* The confirmation email goes out once at sign-up; a typo or a spam filter
   used to be a dead end. Always reports success the same way, whether an
   account exists behind an address is not this button's to reveal. */
/* 2026-11-27: with Turnstile switched on, Supabase refused every resend that
   carried no CAPTCHA token, so "send it again" quietly sent nothing (2026-11-23
   list). Now: staff (opts.userId) and a signed-in owner (opts.self) go through
   the notify function, which mails the account's own address a one-time link;
   a visitor on the sign-in form sends the form's Turnstile token along. */
async function resendConfirmation(email, opts){
  if(!sb) return 'No connection';
  opts = opts || {};
  if(opts.userId || opts.self){
    try{
      const { data: s } = await sb.auth.getSession();
      const jwt = s && s.session && s.session.access_token;
      if(!jwt) return 'Sign in first, then try again.';
      const res = await fetch(SUPABASE_URL + '/functions/v1/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + jwt },
        body: JSON.stringify({ kind: 'confirm_resend', user_id: opts.userId || undefined })
      });
      const out = await res.json().catch(() => null);
      if(out && out.ok) return '';
      const e = out && out.error;
      if(e === 'already_confirmed') return 'That email is already confirmed. Just sign in.';
      if(e === 'wait') return 'An email was sent a moment ago. You can ask for another in a minute.';
      if(e === 'staff_only') return 'Only Circuits.com staff can send that.';
      return 'We could not send the email just now. Please try again in a few minutes.';
    }catch(err){ console.warn('resendConfirmation', err); return 'We could not send the email just now. Please try again in a few minutes.'; }
  }
  const addr = (email || '').trim();
  if(!addr.includes('@')) return 'That does not look like an email address.';
  const { error } = await sb.auth.resend({ type: 'signup', email: addr,
    options: { emailRedirectTo: location.origin + '/welcome', captchaToken: opts.captchaToken || undefined } });   // the same landing as the first email
  if(error){
    console.warn('resendConfirmation', error.message);
    const secs = (/after (\d+) seconds?/i.exec(error.message || '') || [])[1];
    if(secs) return 'An email was sent recently. You can ask for another in ' + secs + ' seconds.';
    if(error.status === 429 || /rate limit/i.test(error.message || '')){
      return 'Too many emails have gone out in the last hour. Please try again shortly.';
    }
    /* "already confirmed" arrives as an error, but it is good news */
    if(/already confirmed/i.test(error.message || '')) return 'That email is already confirmed. Just sign in.';
    if(/captcha/i.test(error.message || '')) return 'Please finish the check above the Sign In button, then send it again.';
    return 'We could not send the email just now. Please try again in a few minutes.';
  }
  return '';
}

/* Staff only, checked server-side: asks the notify function to invite the
   claimant (Supabase Auth sends the invitation, not Resend) and attach the
   company to the new login. Returns { ok, invited?, error? }. */
async function inviteClaimant(claimId){
  try{
    const { data: s } = await sb.auth.getSession();
    const jwt = s && s.session && s.session.access_token;
    if(!jwt) return { ok: false, error: 'sign in required' };
    const res = await fetch(SUPABASE_URL + '/functions/v1/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + jwt },
      body: JSON.stringify({ kind: 'claim-invite', claim_id: claimId })
    });
    const out = await res.json().catch(() => null);
    return out || { ok: false, error: 'no response' };
  }catch(err){
    console.warn('inviteClaimant failed', err);
    return { ok: false, error: 'network' };
  }
}

/* Quote requests that have sat for days with no supplier reply, the silence
   the admin tab could not see. Staff only, enforced in the function. */
async function adminUnansweredInquiries(days){
  if(!sb) return [];
  const { data, error } = await sb.rpc('admin_unanswered_inquiries', { p_days: days || 3 });
  if(error){ console.error('admin_unanswered_inquiries', error); return []; }
  return data || [];
}
