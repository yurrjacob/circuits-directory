/* ===== Circuits.com, the profile dashboard =====
   Everything here is gated by RLS, not by this file. Hiding a button is a
   convenience; the database is what actually refuses the write. */

let PT = { slug: null, co: null, listings: [], inquiries: [], reviews: [], openInquiry: null, editing: null };

const SOCIAL_KEYS = [['linkedin','LinkedIn'],['x','X / Twitter'],['facebook','Facebook'],['youtube','YouTube'],['instagram','Instagram'],['github','GitHub']];

function el(id){ return document.getElementById(id); }
function val(id){ const e = el(id); return e ? (e.value || '').trim() : ''; }
function show(id, on){ const e = el(id); if(e) e.style.display = on ? '' : 'none'; }
function toast(text, ok){
  const t = el('pt-toast'); if(!t) return;
  t.textContent = text; t.style.color = ok ? '#3f6300' : '#b3261e'; t.style.display = 'block';
  setTimeout(() => { t.style.display = 'none'; }, 4000);
}

/* ===== Seeking Employment: experience, keywords, the listing (one saved profile) =====
   One account type since 2026-09-03: the same account has a Profile Details
   form (the public page, saved by saveProfile below) and this private side,
   the person behind it as recruiters see them. ME is the profiles row; an
   account from before profiles existed, or one made by the old Get Listed
   form, has no row yet: Profile Details creates it on first save. */
let ME = null, ME_FRESH = false;

function renderSeeking(me){
  ME_FRESH = !me;
  ME = me || { handle: '', display_name: '', keywords: [], credentials: [] };
  renderExperience(); renderRecruit(); renderRecruitingListings();
}

const freshNote = () => `<div class="pt-empty"><b>Save your Profile Details first</b>
    <p>Pick your Circuits.com address and name on the Profile Details tab and save. This tab opens up right after.</p></div>`;

/* the keywords on the resume, in the order they were saved */
function kwList(){
  const rows = Array.isArray(ME.keyword_rows) ? ME.keyword_rows : (ME.keywords || []).map(k => ({ keyword: k }));
  return rows.map(r => (r.keyword || '').trim()).filter(Boolean);
}
/* years of experience as a short dropdown (Jacob, 2026-09-14: "make the box smaller") */
function yearsOptions(sel){
  return '<option value="">–</option>' + Array.from({ length: 61 }, (_, i) => `<option value="${i}" ${String(sel) === String(i) ? 'selected' : ''}>${i}</option>`).join('');
}

/* ---- Post A Resume, box A (Jacob, 2026-09-14): one form. Position,
   location, the Circuits-Keywords bar (the same bar Post Job has), statement,
   years, the email employers reach you on, a phone, certifications and the
   resume. Box B below it holds the buttons (renderRecruit). ---- */
function renderExperience(){
  const box = el('pt-experience'); if(!box) return;
  if(ME_FRESH){ box.innerHTML = freshNote(); return; }
  box.innerHTML = `
    <h3 class="cb-h"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/><circle cx="12" cy="13" r="2"/><path d="M8.8 18a3.4 3.4 0 0 1 6.4 0"/></svg>Post A Resume</h3>
    <div class="grid2">
      <div class="auth-field"><label for="me-title">Seeking Job As</label>
        <input id="me-title" type="text" maxlength="80" placeholder="RF Design Engineer" value="${escapeHtml(ME.title || '')}"></div>
      <div class="auth-field"><label for="me-location">Location</label>
        <input id="me-location" type="text" maxlength="120" placeholder="Austin, TX or Remote" value="${escapeHtml(ME.location || '')}"></div>
    </div>
    <div class="auth-field"><label for="me-keywords">Circuits-Keywords&trade; <span class="cell-muted">(up to 10, comma separated)</span></label>
      <input id="me-keywords" type="text" placeholder="rf design, pcb layout" value="${escapeHtml(kwList().join(', '))}">
      <div class="pf-note">The words a recruiter searches for. One idea per keyword: <b>pcb layout</b>, not <b>pcb layout and test</b>.</div></div>
    <div class="auth-field"><label for="me-skills">Technical skills <span class="cell-muted">(up to 20, comma separated)</span></label>
      <input id="me-skills" type="text" placeholder="KiCad, LTspice, FPGA, embedded C, SMT rework" value="${escapeHtml((Array.isArray(ME.skills) ? ME.skills : []).join(', '))}">
      <div class="pf-note">The specific tools and techniques you can do, the things a resume never shows. On your profile and your exported resume.</div></div>
    <div class="auth-field"><label for="me-bio">Qualifying statement</label>
      <textarea id="me-bio" rows="5" maxlength="600" placeholder="What you do, what you are good at, what you are looking for.">${escapeHtml(ME.bio || '')}</textarea></div>
    <div class="grid2">
      <div class="auth-field"><label for="me-years">Years of experience</label>
        <select id="me-years" class="pt-years">${yearsOptions(ME.years == null ? '' : ME.years)}</select></div>
      <div class="auth-field"><label for="me-email">Email for employers to contact you</label>
        <input id="me-email" type="email" maxlength="120" placeholder="you@example.com" value="${escapeHtml(ME.contact_email || ME.email || (PT.user && PT.user.email) || '')}"></div>
    </div>
    <div class="grid2">
      <div class="auth-field"><label for="me-phone">Phone for employers <span class="req">*</span> <span class="cell-muted">(shown to signed-in companies)</span></label>
        <input id="me-phone" type="tel" maxlength="40" placeholder="(555) 123-4567" value="${escapeHtml(ME.phone || '')}"></div>
    </div>
    <details class="pt-fold" open><summary>Certifications &amp; degrees <span class="pf-note" id="fold-creds-n"></span></summary><div class="pt-list" id="f-creds"></div></details>
    <details class="pt-fold" open id="me-resume-fold">${resumeFoldHtml()}</details>
    <label class="pt-check"><input type="checkbox" id="me-show-clubs" ${ME.show_clubs === false ? '' : 'checked'}> Show the badges and projects club pages give me on my profile</label>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px">
      <button type="button" class="btn btn-primary me-save" data-list="keep">Save All</button>
      <span class="pf-note me-msg" style="margin:0"></span></div>`;
  renderRepeater('creds', ME.credentials, ['name', 'issuer', 'year'], ['Certification or degree', 'Issued by', 'Year']);
  wireResume();
}
/* the Resume fold on its own, so an upload or a removal redraws this and
   nothing the person was typing above it (audit, 2026-09-15) */
function resumeFoldHtml(){
  return `<summary>Resume <span class="pf-note">${ME.resume_path ? '· on file' : '· none yet'}</span></summary>
      <div class="pt-list"><div class="pt-item" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <span id="me-resume-state" class="pf-note" style="margin:0;flex:1">${ME.resume_path ? 'Resume on file. PDF. Signed-in companies can view it from the Talent Board.' : 'No resume yet. PDF, up to 10 MB. Signed-in companies can view it from the Talent Board.'}</span>
        ${ME.resume_path ? '<a class="mini-btn rp-add" href="#" id="me-resume-view">View</a><button class="mini-btn rp-add danger" type="button" id="me-resume-remove">Remove</button>' : ''}
        <label class="mini-btn green rp-add" style="cursor:pointer">${ME.resume_path ? 'Replace' : '+ Upload'}<input id="me-resume" type="file" accept="application/pdf" style="display:none"></label>
      </div></div>`;
}
function renderResumeRow(){ const d = el('me-resume-fold'); if(d){ d.innerHTML = resumeFoldHtml(); wireResume(); } }
function wireResume(){
  const up = el('me-resume');
  if(up) up.addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0]; if(!f) return;
    const st = el('me-resume-state');
    if(f.type !== 'application/pdf'){ st.textContent = 'Please choose a PDF.'; return; }
    if(f.size > 10 * 1024 * 1024){ st.textContent = 'That PDF is over 10 MB.'; return; }
    st.textContent = 'Uploading…';
    const r = await uploadResume(f);
    if(r.error){ st.textContent = 'Upload failed: ' + r.error; return; }
    ME.resume_path = r.path; renderResumeRow();
  });
  const view = el('me-resume-view');
  if(view) view.addEventListener('click', async e => {
    e.preventDefault(); const url = await resumeLink(ME.resume_path);
    if(url) window.open(url, '_blank', 'noopener'); else el('me-resume-state').textContent = 'Could not open the resume just now.';
  });
  const rm = el('me-resume-remove');
  if(rm) rm.addEventListener('click', async () => {
    if(!confirm('Remove your resume from Circuits.com?')) return;
    const err = await removeResume();
    if(err){ el('me-resume-state').textContent = err; return; }
    ME.resume_path = null; renderResumeRow();
  });
}

/* ---- box B: the buttons. Listing yourself and saving are the same click;
   pausing lives on the Resumes Posted card under Your Listings. ---- */
function renderRecruit(){
  const box = el('pt-recruit'); if(!box) return;
  if(ME_FRESH){ box.innerHTML = ''; return; }
  const listed = !!ME.talent_listed;
  const status = !listed ? ''
    : ME.talent_status === 'Approved' ? '<span class="badge live">Live on the Talent Board</span>'
    : ME.talent_status === 'Denied'   ? '<span class="badge">Not approved</span>'
    : '<span class="badge pending">Awaiting approval by Circuits.com</span>';
  box.innerHTML = `<div class="pf-form pt-actions">
      <button type="button" class="btn btn-primary me-save" data-list="on" ${listed ? 'disabled title="Already listed. Pause it under Resumes Posted below."' : ''}>List Me on the Talent Board</button>
      <a class="btn btn-outline" href="/talent" target="_blank" rel="noopener">View Talent Board</a>
      <a class="btn btn-outline" href="/resume?u=${encodeURIComponent(ME.handle || '')}" target="_blank" rel="noopener">Export resume (PDF)</a>
      ${status}
      <span class="pf-note me-msg" style="margin:0"></span>
    </div>
    ${listed ? '<p class="pf-note">You are listed as open to work. Pause or resume it under Resumes Posted below.</p>'
             : ME.talent_status === 'Denied' ? '<p class="pf-note">Not approved last time. Reply through the <a href="/contact">Contact page</a> if you think this is a mistake.</p>' : ''}`;
}

function wireSeeking(){
  document.addEventListener('click', async e => {
    const b = e.target.closest('.me-save'); if(!b || b.disabled) return;
    /* looked up on every call: a save re-renders the tab, and a message on the
       old, detached elements is a message nobody sees */
    const say = (t, bad) => document.querySelectorAll('.me-msg').forEach(m => { m.textContent = t; m.style.color = bad ? '#b3261e' : (t === 'Saving…' ? '' : '#3f6300'); });
    b.disabled = true;
    try{ await saveResume(b, say); } finally { b.disabled = false; }
  });
}
async function saveResume(b, say){
  {
    if(ME_FRESH){ say('Save your Profile Details first.', true); activateTab('profile'); return; }
    say('Saving…', false);
    if(!isValidPhone(val('me-phone'))){ say('A phone number (at least 10 digits) is needed to be listed. It is shown to signed-in companies only.', true); el('me-phone').focus(); return; }
    const email = val('me-email');
    if(email && !isValidEmail(email)){ say('That email address looks incomplete.', true); el('me-email').focus(); return; }
    const yearsRaw = val('me-years');
    const years = yearsRaw === '' ? null : parseInt(yearsRaw, 10);
    if(yearsRaw !== '' && !(years >= 0 && years <= 60)){ say('Years of experience should be 0 to 60.', true); return; }
    const seen = new Set();
    const keywords = val('me-keywords').split(',').map(s => s.trim()).filter(k => k && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()));
    if(!keywords.length){ say('Add at least one Circuits-Keyword™ so recruiters can find you.', true); el('me-keywords').focus(); return; }
    if(keywords.length > 10){ say('Ten keywords is the limit.', true); return; }
    const credentials = (el('f-creds') && el('f-creds').__list || []).filter(o => Object.values(o).some(v => (v || '').trim()));
    for(const c of credentials){ if((c.year || '').trim() && !isValidYear(c.year)){ say(`"${c.name || '(unnamed)'}" needs a 4-digit year.`, true); return; } }
    /* Save Resume (in the form) keeps the listing as it is; List Me (box B) switches it on */
    const seenSkill = new Set();
    const skills = val('me-skills').split(',').map(s => s.trim().slice(0, 40)).filter(s => s && !seenSkill.has(s.toLowerCase()) && seenSkill.add(s.toLowerCase()));
    if(skills.length > 20){ say('Twenty skills is the limit.', true); el('me-skills').focus(); return; }
    const fields = { phone: val('me-phone') || null, contact_email: email || null, skills,
      show_clubs: !(el('me-show-clubs') && !el('me-show-clubs').checked),
      title: val('me-title') || null, location: val('me-location') || null, years, bio: val('me-bio') || null, credentials,
      talent_listed: b.dataset.list === 'on' ? true : !!ME.talent_listed };
    const err = await updateMyProfile(fields);
    const kw = err ? {} : await setTalentKeywords(keywords, keywords.map(() => true));
    const bad = err || kw.error;
    if(bad){ say(bad, true); return; }
    try{ renderSeeking(await myProfile()); }catch(e2){ say('Saved, but the page could not refresh. Reload to see it.', true); return; }
    say('Saved.', false);
  }
}

/* ---------- boot ---------- */
async function initPortal(){
  const user = await currentUser();
  show('pt-boot', false);   // the wheel that held the page while the session was checked
  if(!user){ show('pt-auth', true); show('pt-app', false); wireAuth(); return; }
  PT.user = user;

  /* One account type (Jacob, 2026-09-03). Every account has a profiles row
     (its address) and a companies row that shares the address: the company
     row is what keyword listings, job posts and Talent Access hang off, so an
     account that has never opened the portal gets one now (register_company
     is idempotent). An account with no profiles row at all (made by the old
     Get Listed form, or older than profiles) picks its address on the Profile
     Details tab; saveProfile creates both rows then. */
  let cos, me;
  try{ [cos, me] = await Promise.all([myPages(), myProfile()]); }
  catch(e){
    /* the read failed: say so, never offer a fresh-account form to an
       existing owner (audit, 2026-09-15) */
    show('pt-boot', false); show('pt-app', true);
    el('pt-app').innerHTML = '<div class="pt-empty" style="margin:40px auto;max-width:560px"><b>Could not load your dashboard</b><p>The connection to Circuits.com dropped. <a href="/portal">Reload to try again.</a></p></div>';
    return;
  }
  /* every account has its own page beside any clubs it runs (2026-10-30):
     an account whose only pages were clubs could never reach its own
     dashboard, so the picker had nothing to switch to */
  if(me && !cos.some(c => c.kind !== 'club')){
    const r = await registerCompany();
    if(!r.error) cos = await myPages();
  }
  show('pt-auth', false); show('pt-app', true);

  /* An applicant who has not clicked the confirmation link yet: ownership is
     keyed on the CONFIRMED email, so say what is happening and hand them the fix. */
  /* an invite remembered from the register page, accepted now that the
     account is signed in (the welcome page usually does this first) */
  if(pendingInvite()){
    const r = await acceptClubInvite(pendingInvite());
    if(!r.error){ forgetInvite(); toast('You are now part of the club you were invited to. The badge is on your profile.', true); }
    else if(!/Finish creating/.test(r.error)) forgetInvite();
  }
  const confirmed = !!(user.email_confirmed_at || user.confirmed_at);
  const pend = el('pt-pending');
  if(pend && !confirmed){
    pend.innerHTML = `<div class="pt-underreview" style="margin:14px 24px 0">
      <b>One step left: confirm your email.</b>
      We sent a link to <b>${escapeHtml(user.email || '')}</b> when this account was created.
      If you submitted a listing application, it is safe. It appears here the moment your email is confirmed.
      <div class="resend-line">Nothing arrived? Check spam, then
        <button type="button" id="pt-pending-resend">send the link again</button>.
        <span id="pt-pending-resend-msg"></span></div></div>`;
    el('pt-pending-resend').addEventListener('click', async () => {
      const m = el('pt-pending-resend-msg');
      m.textContent = 'Sending…';
      const err = await resendConfirmation(user.email, { self: true });
      m.textContent = err || 'Sent. Give it a minute.';
    });
  }

  /* no browser autofill on any dashboard field (Jacob, 2026-09-16: "reduce
     mistakes filling out the forms"); the forms are drawn by script, so a
     watcher stamps every new field */
  const noFill = () => document.querySelectorAll('#pt-app input:not([autocomplete]), #pt-app textarea:not([autocomplete]), #pt-app select:not([autocomplete])').forEach(i => i.setAttribute('autocomplete', 'off'));
  noFill(); new MutationObserver(noFill).observe(el('pt-app'), { childList: true, subtree: true });
  wireTabs();
  await wireAdminTab();
  renderAccount(user, 'pt-account-owner', true);
  wireSeeking();
  renderSeeking(me);
  wireJobs();
  wireMarketSearch();

  if(!cos.length){
    /* no rows yet: the Profile Details form in "create" mode */
    renderFresh();
    return;
  }

  /* A suspended owner can still sign in and still sees their data, the
     database just refuses every edit. Without a notice the portal would look
     broken rather than suspended, so say so plainly and once, at the top. */
  const suspended = cos.filter(c => c.suspended_at);
  /* jailed by the bot score (tools/bot-jail.sql): a real company can land
     there by mistake, so it reads as a review, not a punishment (2026-12-21) */
  const inReview = suspended.length && (await fetchMyReviewStatus()) === 'jailed';
  if(inReview){
    const note = document.createElement('div');
    note.className = 'pt-suspended';
    note.innerHTML = '<b>Your account is under review.</b> We check new accounts to keep spam off Circuits.com, '
      + 'and yours was held for a quick look by our team. While it is under review your page is hidden and cannot be edited. '
      + 'Nothing has been deleted. Most reviews finish within one business day; '
      + '<a href="/contact">contact us</a> if you have a question.';
    el('pt-app').insertBefore(note, el('pt-app').firstChild);
  } else if(suspended.length){
    const host = el('pt-app');
    const note = document.createElement('div');
    note.className = 'pt-suspended';
    note.innerHTML =
      '<b>' + escapeHtml(suspended.map(c => c.name).join(', ')) +
      (suspended.length > 1 ? ' are' : ' is') + ' suspended.</b> ' +
      (suspended.length > 1 ? 'These listings are' : 'This listing is') +
      ' hidden from the directory and from keyword results, and cannot be edited ' +
      'while the suspension is in place. Nothing has been deleted. ' +
      '<a href="/contact">Contact us</a> and we will explain why and what happens next.';
    host.insertBefore(note, host.firstChild);
  }

  PT.pages = cos;
  const picker = el('pt-company');
  picker.innerHTML = pickerOptions(cos);
  el('pt-company-wrap').style.display = cos.length > 1 ? '' : 'none';
  /* a reload reopens the page you were on (2026-10-28). It used to reopen
     your own page every time, so a club owner who saved the club and came
     back landed on their own Student Club tab, which has no Save Club
     button: the button seemed to vanish after the first save. */
  let start = cos[0].slug;
  try{ const last = localStorage.getItem('cx_pt_page'); if(last && cos.some(c => c.slug === last)) start = last; }catch(e){}
  picker.value = start;
  /* the Viewing switch is back (Jake's short list, 2026-12-07): your own
     profile and each project you run; a project opens on its forms, your own
     page on the Projects tab you switched from */
  picker.addEventListener('change', () => {
    const to = (PT.pages || []).find(p => p.slug === picker.value);
    openPage(picker.value, to && to.kind === 'club' ? 'club' : 'projects');
  });

  /* "Get Listed" while signed in sends people to /portal#listings (nav.js);
     inbox notices about recruiting land on /portal#seeking. */
  let tab = (location.hash || '').replace('#', '');
  PT.tabFromHash = !!tab;   // an address that names a tab always wins
  if(!tab){ try{ tab = localStorage.getItem('cx_pt_tab') || ''; }catch(e){} if(tab === 'admin') tab = ''; }   // the tab you were on, when the address carries none
  /* #admin:<group> names an admin sub-tab as well (2026-09-15) */
  let admGroup = tab.startsWith('admin:') ? tab.slice(6) : '';
  admGroup = (window.ADM_MOVED || {})[admGroup] || admGroup;   // sub-tabs merged on 2026-12-21
  if(admGroup) tab = 'admin';
  if(tab && document.querySelector(`.pt-tab[data-tab="${CSS.escape(tab)}"]`)) activateTab(tab);
  if(admGroup && typeof window.showAdminGroup === 'function' && document.querySelector(`.adm-tab[data-adm="${CSS.escape(admGroup)}"]`)) window.showAdminGroup(admGroup, true);
  await loadCompany(start);
}

/* ===== Projects (Jacob's hiring brief, 2026-09-29): the club's showcase =====
   One card per project on the club page; every team member with an address
   gets a Project badge on their own profile, linked back to the card. */
/* The build (2026-12-01): a project page is one build. Its pictures, videos,
   documents and parts are one row in projects, the oldest the page has (a
   page from the showcase days may hold more; only this one is edited and
   shown). Save project saves the page and this row together. */
const PJ = { row: null, pics: [], vids: [], links: [], docs: [], parts: [], wired: false };
const PJ_YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)[A-Za-z0-9_-]{6,}/i;
async function renderProjects(){
  if(!el('pj-form')) return;
  if(!PJ.wired){ PJ.wired = true; wireProjects(); }
  if(!PT.slug || !(PT.co && PT.co.kind === 'club')){ pjLoad(null); return; }
  const list = await fetchProjects(PT.slug);
  pjLoad(list.length ? list[list.length - 1] : null);
}
function pjLoad(p){
  PJ.row = p || null;
  el('pj-id').value = p ? p.id : '';
  PJ.pics = p && Array.isArray(p.pics) ? p.pics.slice() : [];
  PJ.docs = [...(p && Array.isArray(p.docs) ? p.docs : []), ...(p && Array.isArray(p.other_docs) ? p.other_docs : [])];
  const vids = p && Array.isArray(p.videos) ? p.videos.filter(Boolean) : [];
  PJ.vids = vids.filter(u => UPLOADED_VIDEO_RE.test(u));
  PJ.links = vids.filter(u => !UPLOADED_VIDEO_RE.test(u));
  PJ.parts = p && Array.isArray(p.parts) ? p.parts.map(x => Object.assign({}, x)) : [];
  pjDraw(); pjPartsDraw();
  el('pj-msg').textContent = '';
}
function pjDraw(){
  const media = el('pj-media-list');
  if(media) media.innerHTML = [
    ...PJ.pics.map((p, i) => `<span class="pj-tile"><img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.caption || 'Picture')}">${i === 0 ? '<i>Cover</i>' : ''}<button type="button" data-rmpjpic="${i}" aria-label="Remove this picture">&times;</button></span>`),
    ...PJ.vids.map((u, i) => `<span class="pj-tile pj-tile-v"><span>Video ${i + 1}</span><button type="button" data-rmpjvid="${i}" aria-label="Remove this video">&times;</button></span>`),
    ...PJ.links.map((u, i) => `<span class="pj-tile pj-tile-v"><a href="${escapeHtml(u)}" target="_blank" rel="noopener nofollow ugc">${PJ_YT_RE.test(u) ? 'YouTube' : /vimeo\.com/i.test(u) ? 'Vimeo' : 'Video link'}</a><button type="button" data-rmpjlink="${i}" aria-label="Remove this link">&times;</button></span>`)
  ].join('') || '<p class="pf-note" style="margin:0">No pictures or videos yet.</p>';
  const docs = el('pj-docs-list');
  if(docs) docs.innerHTML = PJ.docs.map((d, i) => `<span class="kw-tag">${escapeHtml(d.name || 'Document')}<button type="button" data-rmpjdoc="${i}" aria-label="Remove">&times;</button></span>`).join('');
}
/* Project Parts (Jacob, 2026-10-28): up to 10 rows of name, what it does,
   quantity; Links is Directory (our search for the name) over Datasheet (an
   upload). Inputs write straight into PJ.parts, so a redraw loses nothing. */
const PJ_PARTS_MAX = 10;
function pjPartLinks(p, i){
  const name = (p.name || '').trim();
  const dir = name ? `<a class="web-link" href="/results?q=${encodeURIComponent(name)}" target="_blank" rel="noopener">Directory</a>` : '<span class="cell-muted">Directory</span>';
  const ds = p.datasheet && p.datasheet.url
    ? `<a class="web-link" href="${escapeHtml(p.datasheet.url)}" target="_blank" rel="noopener nofollow ugc">Datasheet</a> <button type="button" class="pj-part-x" data-rmds="${i}" aria-label="Remove the datasheet">&times;</button>`
    : `<label class="pj-ds-up">Upload Datasheet<input type="file" data-ds="${i}" accept="application/pdf,image/png,image/jpeg,image/webp"></label>`;
  return `<span class="pj-links">${dir}<span>${ds}</span></span>`;
}
function pjPartsDraw(){
  const body = el('pj-parts'); if(!body) return;
  body.innerHTML = PJ.parts.map((p, i) => `<tr>
      <td><input type="text" data-part="${i}" data-pf="name" maxlength="80" value="${escapeHtml(p.name || '')}" placeholder="LM7805" aria-label="Part name ${i + 1}"></td>
      <td><input type="text" data-part="${i}" data-pf="does" maxlength="160" value="${escapeHtml(p.does || '')}" placeholder="5 V regulator" aria-label="What part ${i + 1} does"></td>
      <td class="pj-qty"><input type="text" data-part="${i}" data-pf="qty" maxlength="8" inputmode="numeric" value="${escapeHtml(p.qty || '')}" placeholder="1" aria-label="Quantity of part ${i + 1}"></td>
      <td class="pj-links-cell" data-links="${i}">${pjPartLinks(p, i)}</td>
      <td><button type="button" class="mini-btn" data-rmpart="${i}">Remove</button></td>
    </tr>`).join('') || '<tr><td colspan="5" class="cell-muted">No parts yet.</td></tr>';
  const n = el('pj-parts-n'); if(n) n.textContent = PJ.parts.length ? '\u00b7 ' + PJ.parts.length + ' of ' + PJ_PARTS_MAX : '';
  const add = el('pj-part-add'); if(add) add.disabled = PJ.parts.length >= PJ_PARTS_MAX;
}
function wireProjects(){
  const say = (t, bad) => { const m = el('pj-msg'); m.textContent = t; m.style.color = bad ? '#b3261e' : '#3f6300'; };
  const changed = () => { if(typeof markDirty === 'function') markDirty(); };
  /* + Add pictures or videos: upload a file, or paste a link */
  const addBtn = el('pj-add-media'), menu = el('pj-add-menu');
  addBtn.addEventListener('click', () => { menu.hidden = !menu.hidden; addBtn.setAttribute('aria-expanded', String(!menu.hidden)); if(!menu.hidden) el('pj-link').focus(); });
  el('pj-media-file').addEventListener('change', async () => {
    const inp = el('pj-media-file'), files = [...(inp.files || [])]; inp.value = '';
    for(const f of files){
      if(/^image\/(png|jpeg|webp)$/.test(f.type)){
        if(f.size > 10 * 1024 * 1024){ toast(f.name + ' is over 10 MB.', false); continue; }
        say('Uploading ' + f.name + '…', false);
        const d = await uploadDoc(f);
        if(d && d.url) PJ.pics.push({ url: d.url, caption: d.name.replace(/\.[a-z0-9]+$/i, '') }); else toast('Could not upload ' + f.name + '.', false);
      } else if(/^video\/(mp4|webm|quicktime)$/.test(f.type)){
        if(f.size > 50 * 1024 * 1024){ toast(f.name + ' is over 50 MB. Put it on YouTube and paste the link instead.', false); continue; }
        say('Uploading ' + f.name + '…', false);
        const v = await uploadVideo(f);
        if(v && v.url) PJ.vids.push(v.url); else toast('Could not upload ' + f.name + '.', false);
      } else toast(f.name + ' is not a picture (PNG, JPEG, WebP) or a video (MP4, WebM, MOV).', false);
    }
    say('', false); pjDraw(); changed();
  });
  const addLink = () => {
    let u = val('pj-link'); if(!u) return;
    if(!/^https?:\/\//i.test(u)) u = 'https://' + u;
    if(!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(u)){ say('That does not look like a web address. Paste the full link.', true); return; }
    if(PJ.vids.length + PJ.links.length >= 10){ say('Up to 10 videos.', true); return; }
    PJ.links.push(u); el('pj-link').value = ''; say('', false); pjDraw(); changed();
  };
  el('pj-link-add').addEventListener('click', addLink);
  el('pj-link').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); addLink(); } });
  el('pj-media-list').addEventListener('click', e => {
    const p = e.target.closest('[data-rmpjpic]'), v = e.target.closest('[data-rmpjvid]'), l = e.target.closest('[data-rmpjlink]');
    if(p) PJ.pics.splice(+p.dataset.rmpjpic, 1); else if(v) PJ.vids.splice(+v.dataset.rmpjvid, 1); else if(l) PJ.links.splice(+l.dataset.rmpjlink, 1); else return;
    pjDraw(); changed();
  });
  el('pj-docs').addEventListener('change', async () => {
    const inp = el('pj-docs'), files = [...(inp.files || [])]; inp.value = '';
    for(const f of files){
      if(f.size > 10 * 1024 * 1024){ toast(f.name + ' is over 10 MB.', false); continue; }
      const d = await uploadDoc(f);
      if(d && d.url) PJ.docs.push(d); else toast('Could not upload ' + f.name + '.', false);
    }
    pjDraw(); changed();
  });
  el('pj-docs-list').addEventListener('click', e => { const b = e.target.closest('[data-rmpjdoc]'); if(!b) return; PJ.docs.splice(+b.dataset.rmpjdoc, 1); pjDraw(); changed(); });
  el('pj-part-add').addEventListener('click', () => { if(PJ.parts.length >= PJ_PARTS_MAX) return; PJ.parts.push({ name: '', does: '', qty: '' }); pjPartsDraw(); changed(); const ins = el('pj-parts').querySelectorAll('input[data-pf="name"]'); if(ins.length) ins[ins.length - 1].focus(); });
  el('pj-parts').addEventListener('input', e => {
    const t = e.target; if(!t.dataset.pf) return;
    const p = PJ.parts[+t.dataset.part]; if(!p) return;
    p[t.dataset.pf] = t.value;
    if(t.dataset.pf === 'name'){ const c = el('pj-parts').querySelector(`[data-links="${t.dataset.part}"]`); if(c) c.innerHTML = pjPartLinks(p, +t.dataset.part); }
  });
  el('pj-parts').addEventListener('click', e => {
    const rm = e.target.closest('[data-rmpart]'), rds = e.target.closest('[data-rmds]');
    if(rm){ PJ.parts.splice(+rm.dataset.rmpart, 1); pjPartsDraw(); changed(); }
    if(rds){ const p = PJ.parts[+rds.dataset.rmds]; if(p) delete p.datasheet; pjPartsDraw(); changed(); }
  });
  el('pj-parts').addEventListener('change', async e => {
    const t = e.target; if(!t.dataset.ds) return;
    const f = t.files && t.files[0]; const p = PJ.parts[+t.dataset.ds]; t.value = '';
    if(!f || !p) return;
    if(f.size > 10 * 1024 * 1024){ toast(f.name + ' is over 10 MB.', false); return; }
    const d = await uploadDoc(f);
    if(d && d.url){ p.datasheet = d; pjPartsDraw(); changed(); } else toast('Could not upload ' + f.name + '.', false);
  });
}
/* the build half of Save project: '' when saved, else what went wrong */
function pjProblem(){
  const parts = PJ.parts.filter(p => (p.name || '').trim() || (p.does || '').trim() || p.datasheet);
  if(parts.some(p => !(p.name || '').trim())) return 'every part needs a Part Name, or remove the row.';
  return '';
}
async function saveBuild(name, summary){
  const parts = PJ.parts.map(p => ({ name: (p.name || '').trim(), does: (p.does || '').trim(), qty: String(p.qty || '').trim(), ...(p.datasheet && p.datasheet.url ? { datasheet: { name: p.datasheet.name || 'Datasheet', url: p.datasheet.url } } : {}) }))
    .filter(p => p.name).slice(0, PJ_PARTS_MAX);
  const empty = !PJ.pics.length && !PJ.vids.length && !PJ.links.length && !PJ.docs.length && !parts.length;
  if(empty && !PJ.row) return '';   // nothing to keep yet: no row needed
  const r = await saveProject({ id: PJ.row ? PJ.row.id : null, company_slug: PT.slug, title: name, year: PJ.row ? PJ.row.year : null, summary: summary || null,
    cover_url: PJ.pics[0] ? PJ.pics[0].url : null, pics: PJ.pics, docs: PJ.docs, other_docs: [], videos: [...PJ.vids, ...PJ.links].slice(0, 10),
    team: PJ.row && Array.isArray(PJ.row.team) ? PJ.row.team : [], parts });
  if(r.error) return r.error;
  if(!PJ.row) PJ.row = { id: r.id, team: [] };
  return '';
}

/* No profiles row and no company: the Profile Details form with nothing in it,
   and a note above it. Everything else waits for the first save. */
function renderFresh(){
  PT.slug = null; PT.co = { handle: '', name: '' }; PT.listings = []; PT.upgrades = [];
  applyPageMode(PT.co);
  el('pt-name').textContent = PT.user.email || '';
  el('pt-view').style.display = 'none';
  el('pt-company-wrap').style.display = 'none';
  el('pt-fresh-note').innerHTML = '<p class="pf-note" style="color:#3f6300;margin:0 0 12px">This account has no Circuits.com address yet. Pick one below, add your company, club or organization name and save to create your profile.</p>';
  /* the name typed on Create Your Account Profile is the person's own: it is
     the Contact Person here, not the company name (Jacob, 2026-10-12) */
  PT.co.contact = (ME && ME.display_name) || '';
  renderProfileForm();
  wireDirtyTracking();
  markClean();
  renderListings();
  renderShare();
  renderProjectList();
  wireProjectsUi();
  const jobs = el('pt-jobs'); if(jobs) jobs.innerHTML = freshNote();
}

/* ---- club mode (Jacob, 2026-10-12) ----
   Choosing a club in the picker gives it its own set of tabs: Club Details,
   Club Keywords, Members, Branding, Account Settings. Profile Details,
   Upgrades, Hire Talent and Search Work belong to the person and are hidden.
   The page's own details form (name, contact, logo, about, socials) moves
   into Club Details, so one Save club saves everything the club page shows. */
function tabLabel(tab, text){
  const b = document.querySelector(`.pt-tab[data-tab="${tab}"]`); if(!b) return;
  const t = [...b.childNodes].reverse().find(n => n.nodeType === 3 && n.textContent.trim());
  if(t) t.textContent = text; else b.appendChild(document.createTextNode(text));
}
function applyPageMode(co){
  const club = !!(co && co.kind === 'club');
  document.body.classList.toggle('club-mode', club);
  if(club && typeof showProjectTab === 'function') showProjectTab('details');
  /* Club became Project across the site (2026-11-23 list); the data stays kind='club' */
  tabLabel('club', club ? 'Project Details' : 'Projects');
  tabLabel('listings', club ? 'Project Keywords' : 'Listings');
  const h = el('pt-club-h'); if(h) h.textContent = club ? (co.name || 'Your project') : 'Your Project';
  const intro = el('pt-club-intro');
  if(intro) intro.textContent = club
    ? 'Everything on your project\'s page: its name, about, organization, contact person, team members, logo, Join link, promo hub and project showcase. Only you can edit it. Team Members are added at the bottom of this page.'
    : 'This is the complete Profile Page for Your Project, and includes the: Project\u2019s Title, Organization, Logo, Contact Person, About, a Promo Hub, and the Project Showcase. Only you, the creator, can edit it. Team members are added and invited at the bottom of the project page.';
  /* labels that read differently on a project page carry data-club-text */
  document.querySelectorAll('[data-club-text]').forEach(n => {
    if(!('personText' in n.dataset)) n.dataset.personText = n.innerHTML;
    n.innerHTML = club ? n.dataset.clubText : n.dataset.personText;
    n.hidden = club && !n.dataset.clubText;
  });
  /* the details form lives on Profile Details for a person and on Club Details for a club */
  const form = document.querySelector('#tab-profile > .pf-form, #pt-club-details-host > .pf-form');
  const host = club ? el('pt-club-details-host') : el('tab-profile');
  if(form && host && form.parentElement !== host) host.appendChild(form);
  /* Details (Jacob, 2026-12-18): a project's contact person, phone, email,
     website and address sit in a Details box of their own; a profile keeps
     them in Your details, where a marker holds each one's place */
  const pcGrid = el('pt-proj-contact-grid');
  if(pcGrid) ['f-contact', 'f-phone', 'f-email', 'f-website', 'f-address'].forEach(id => {
    const f = el(id) && el(id).closest('.auth-field'); if(!f) return;
    if(!f.__mark){ f.__mark = document.createComment(id); f.before(f.__mark); }
    if(club) pcGrid.appendChild(f); else if(f.previousSibling !== f.__mark) f.__mark.after(f);
  });
  /* a project's organization sits beside its name (2026-12-01); the field
     goes back to its own card for anything else */
  const orgF = el('f-college') && el('f-college').closest('.auth-field'), nameF = el('f-name') && el('f-name').closest('.auth-field');
  if(orgF && nameF){
    if(!orgF.__home) orgF.__home = orgF.parentElement;
    if(club) nameF.after(orgF); else if(orgF.parentElement !== orgF.__home) orgF.__home.appendChild(orgF);
  }
  /* never leave the reader on a tab this page does not have */
  const active = document.querySelector('.pt-tab.active');
  const hidden = club ? ['profile', 'upgrades', 'hiring', 'seeking'] : ['members'];
  if(active && hidden.includes(active.dataset.tab)) activateTab(club ? 'club' : 'profile');
}

function activateTab(name){
  const b = document.querySelector(`.pt-tab[data-tab="${name}"]`);
  if(b) b.click();
}

/* Admin is something an account has, not a separate login. The tab is hidden
   for everyone else, but hiding a tab is presentation, not security: every
   action inside it is refused by the database unless is_staff() is true. */
async function wireAdminTab(){
  const staff = await checkStaff();
  /* the hint nav.js reads to show the Admin button in the top bar on every
     page; the database still refuses anything a non-staff account tries */
  try{ if(staff) localStorage.setItem('cx_staff', '1'); else localStorage.removeItem('cx_staff'); }catch(e){}
  document.querySelectorAll('.nav a.nav-admin').forEach(a => { a.style.display = staff ? 'inline-flex' : 'none'; });
  if(!staff) return false;
  show('pt-tab-admin', true);
  /* the top bar's Admin button on this page changes only the address */
  window.addEventListener('hashchange', () => { if(/^#admin(:|$)/.test(location.hash)) activateTab('admin'); });
  const back = el('adm-back');
  if(back) back.addEventListener('click', () => {
    activateTab(PT.lastTab || 'profile');
    try{ history.replaceState(null, '', '#' + (PT.lastTab || 'profile')); }catch(e){}
  });
  return true;
}
/* Admin is a view of its own (2026-10-30): the dashboard's header, picker,
   progress and tabs step aside, and the top bar marks Admin, not Dashboard */
function setAdminView(on){
  document.body.classList.toggle('admin-view', on);
  document.querySelectorAll('.nav a.nav-dash').forEach(a => a.classList.toggle('active', !on));
  document.querySelectorAll('.nav a.nav-admin').forEach(a => a.classList.toggle('active', on));
}

/* Sign in. Registration is open to anyone at /register (a listing still needs
   approval), so this card links there rather than dead-ending. */
function wireAuth(){
  mountTurnstile(el('pt-auth-form'));
  el('pt-auth-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = el('pt-auth-msg');
    { const tp = turnstileProblem(el('pt-auth-form')); if(tp){ msg.textContent = tp; return; } }
    el('pt-auth-submit').disabled = true;
    try{
      const { error } = await signIn(val('pt-email'), val('pt-password'), turnstileToken(el('pt-auth-form')));
      if(error){
        resetTurnstile(el('pt-auth-form'));
        /* An unconfirmed email is fixable on the spot, offer the fix rather
           than parroting the raw error and leaving them stuck. */
        if(/not confirmed/i.test(error.message || '')){
          msg.innerHTML = 'Your email has not been confirmed yet. The sign-in works as soon as '
            + 'you click the link we sent you. <span class="resend-line">Nothing arrived? '
            + '<button type="button" id="pt-auth-resend">Send it again</button> '
            + '<span id="pt-auth-resend-msg"></span></span>';
          el('pt-auth-resend').addEventListener('click', async () => {
            const m = el('pt-auth-resend-msg');
            const f = el('pt-auth-form'), wait = turnstileProblem(f);
            if(wait){ m.textContent = wait; return; }   // the check has to pass again after the refused sign-in
            m.textContent = 'Sending…';
            const err2 = await resendConfirmation(val('pt-email'), { captchaToken: turnstileToken(f) });
            resetTurnstile(f);   // a token works once
            m.textContent = err2 || 'Sent. Check spam too.';
          });
          el('pt-auth-submit').disabled = false;
          return;
        }
        msg.textContent = /invalid login/i.test(error.message || '')
          ? 'That email and password do not match an account. If you have not made one yet, create your profile below.'
          : error.message;
        el('pt-auth-submit').disabled = false;
        return;
      }
      location.reload();
    }catch(err){ msg.textContent = 'Something went wrong. Please try again.'; el('pt-auth-submit').disabled = false; }
  });
}

/* Unsaved-changes guard. Editing a profile is a lot of typing; closing the tab
   or signing out used to bin it silently. */
let PT_DIRTY = false;
function markDirty(){
  PT_DIRTY = true;
  /* a change after a save: the "Profile Saved" beside the button is no longer true */
  [el('pt-save-msg'), el('pt-club-msg'), el('pt-members-msg')].forEach(m => { if(m && m.classList.contains('is-saved')){ m.textContent = ''; m.classList.remove('is-saved'); } });
}
function markClean(){ PT_DIRTY = false; }
function wireDirtyTracking(){
  /* the whole public profile is one tab (2026-09-02); on a project page the
     same form moves into Project Details, and the Team Members tab saves with
     it, so those count too. They did not before, so a project's changes
     raised no unsaved warning and an old "Profile Saved" stayed up after them
     (2026-11-23 list: "the data did not save"). The Add a Project box saves
     with its own button and stays out. */
  ['tab-club', 'tab-members'].forEach(id => {
    const p = el(id);
    if(!p || p.__dirtyWired) return;
    p.__dirtyWired = true;
    const mark = e => { if(!e.target.closest('#pt-club-showcase, #pt-club-create')) markDirty(); };
    p.addEventListener('input', mark);
    p.addEventListener('change', mark);
  });
  const panel = el('tab-profile');
  if(panel && !panel.__dirtyWired){
    panel.__dirtyWired = true;
    panel.addEventListener('input', markDirty);
    panel.addEventListener('change', markDirty);
  }
  if(wireDirtyTracking.__unloadWired) return;
  wireDirtyTracking.__unloadWired = true;
  window.addEventListener('beforeunload', e => {
    if(!PT_DIRTY) return;
    e.preventDefault();
    e.returnValue = '';
  });
}

function wireTabs(){
  /* tab semantics for assistive tech (audit, 2026-09-15): roles, the
     selected state, which panel each tab controls, and Left/Right keys */
  const strip = document.querySelector('.pt-tabs'); if(strip) strip.setAttribute('role', 'tablist');
  document.querySelectorAll('.pt-tab').forEach(b => {
    b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'tab-' + b.dataset.tab);
    if(!b.id) b.id = 'pt-tab-' + b.dataset.tab;
    b.setAttribute('aria-selected', b.classList.contains('active') ? 'true' : 'false');
    b.tabIndex = b.classList.contains('active') ? 0 : -1;
    const panel = el('tab-' + b.dataset.tab);
    if(panel){ panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', b.id); }
  });
  if(strip) strip.addEventListener('keydown', e => {
    if(e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const tabs = [...strip.querySelectorAll('.pt-tab')].filter(t => t.style.display !== 'none' && t.offsetParent !== null);   // club mode hides tabs in CSS
    const i = tabs.indexOf(document.activeElement); if(i < 0) return;
    e.preventDefault();
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    next.focus(); next.click();
  });
  document.querySelectorAll('.pt-tab').forEach(b => b.addEventListener('click', () => {
    /* Admin from inside a project (Jacob, 2026-12-26): back to your own page
       first, so the project's labels and panels stay out of Admin; Back to
       Dashboard then lands on Projects */
    if(b.dataset.tab === 'admin' && PT.co && PT.co.kind === 'club' && ownPageSlug() && ownPageSlug() !== PT.slug){
      PT.lastTab = 'projects'; try{ localStorage.setItem('cx_pt_tab', 'projects'); }catch(e){}
      openPage(ownPageSlug(), 'admin'); return;
    }
    document.querySelectorAll('.pt-tab').forEach(x => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-selected', on ? 'true' : 'false'); x.tabIndex = on ? 0 : -1; });
    document.querySelectorAll('.pt-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
    /* Jobs is one tab (2026-12-01): I'm looking for work is its other half */
    if(b.dataset.tab === 'seeking'){ const j = document.querySelector('.pt-tab[data-tab="hiring"]'); if(j) j.classList.add('active'); }
    /* a reload stays on this tab (Jacob, 2026-09-15): the tab rides in the
       address, and is remembered for the reloads that arrive without one */
    let hash = b.dataset.tab;
    if(hash === 'admin'){ try{ hash = 'admin:' + (localStorage.getItem('cx_admin_group') || 'companies'); }catch(e){} }   // the sub-tab too
    try{ history.replaceState(null, '', '#' + hash); }catch(e){}
    setAdminView(b.dataset.tab === 'admin');
    if(b.dataset.tab !== 'admin'){
      PT.lastTab = b.dataset.tab;
      try{ localStorage.setItem('cx_pt_tab', b.dataset.tab); }catch(e){}   // Admin is never the tab a plain /portal reopens
    }
    /* The console loads nothing until an admin actually opens it, a company
       owner who never sees this tab never fetches a row of anyone else's data. */
    if(b.dataset.tab === 'admin' && typeof initAdmin === 'function') initAdmin();
  }));
  const go = el('pt-go-upgrades');
  if(go) go.addEventListener('click', () => activateTab('upgrades'));
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-go-tab]'); if(!b) return;
    /* a project has no Upgrades tab: its upgrades are bought from your own page (2026-12-18) */
    if(b.dataset.goTab === 'upgrades' && PT.co && PT.co.kind === 'club'){ e.preventDefault(); openPage(ownPageSlug(), 'upgrades'); return; }
    activateTab(b.dataset.goTab);
  });
  el('pt-signout').addEventListener('click', async e => {
    e.preventDefault();
    if(PT_DIRTY && !confirm('You have unsaved profile changes. Sign out and lose them?')) return;
    markClean();
    await signOut();
    location.href = '/';
  });
}

async function loadCompany(slug){
  PT.slug = slug;
  try{ localStorage.setItem('cx_pt_page', slug); }catch(e){}
  PT.co = await fetchCompany(slug);
  if(!PT.co){ toast('Could not load that company.', false); return; }
  el('pt-name').textContent = PT.co.name;
  el('pt-view').href = profileUrl(PT.co.handle) || '#';
  el('pt-view').style.display = PT.co.handle ? '' : 'none';
  /* the Preview button is always there; the live page link lives inside it */
  el('pt-fresh-note').innerHTML = '';
  /* Overview, Quote requests and Reviews are off the dashboard for now
     (Jacob, 2026-08-20, full copies in backups/dashboard-2026-08-20/), so
     their data is not fetched either. Their render functions stay below,
     dormant, for an easy restore. */
  applyPageMode(PT.co);
  const [listings, upgrades] = await Promise.all([fetchMyListings(slug), myUpgradeRequests(slug)]);
  PT.listingsFailed = listings === null;   // an outage is not "no listings yet"
  PT.listings = listings || []; PT.upgrades = upgrades;
  renderReviewStatus();
  /* an account with no keywords opens on Your Listings, where they are
     chosen, unless the address named a tab (2026-10-30) */
  if(!PT.openedOnce){
    PT.openedOnce = true;
    const none = !PT.listingsFailed && !PT.listings.some(l => l.keyword && !l.is_part && (l.status === 'Approved' || l.status === 'Pending'));
    if(none && !PT.tabFromHash && !(PT.co && PT.co.kind === 'club')) activateTab('listings');
  }
  renderProfileForm();
  wireDirtyTracking();
  markClean();
  renderListings();
  renderUpgrades();
  renderJobs();
  syncClubTab();
  renderProjects();
  renderShare();
  renderProjectList();
  wireProjectsUi();
  renderTeamInvites();
}

/* Applying used to end in silence: the supplier refreshed the portal hoping,
   with nothing anywhere saying "we have it, we are looking at it". One banner
   above the tabs answers the only question they have while they wait. */
function renderReviewStatus(){
  const host = el('pt-app');
  if(!host) return;
  let note = document.getElementById('pt-review-note');
  if(!note){
    note = document.createElement('div');
    note.id = 'pt-review-note';
    const tabs = host.querySelector('.pt-tabs');
    if(!tabs) return;
    host.insertBefore(note, tabs);
  }
  const live = PT.listings.filter(l => l.status === 'Approved');
  const waiting = PT.listings.filter(l => l.status === 'Pending');
  const kws = waiting.map(l => l.keyword).filter(Boolean).map(escapeHtml);

  if(waiting.length && !live.length){
    note.className = 'pt-underreview';
    note.style.display = '';
    note.innerHTML = '<b>Your application is under review</b>, usually one business day. '
      + (kws.length ? 'Keyword' + (kws.length > 1 ? 's' : '') + ' requested: <b>' + kws.join('</b>, <b>') + '</b>. ' : '')
      + 'Nothing is public yet. We email you the decision, and this page updates as soon as it is made.';
  } else if(waiting.length){
    note.className = 'pt-underreview';
    note.style.display = '';
    note.innerHTML = '<b>Still under review:</b> ' + kws.join(', ')
      + '. Your live listing' + (live.length > 1 ? 's are' : ' is') + ' unaffected.';
  } else {
    note.style.display = 'none';
  }
}

/* A supplier should not have to open the tab to discover a new quote request.
   The badge counts requests that have never been looked at. Anything already
   Replied, Won, Lost or Closed is finished business and must not nag. */
function markUnread(){
  const tab = document.querySelector('.pt-tab[data-tab="inquiries"]');
  if(!tab) return;
  const n = PT.inquiries.filter(q => q.status === 'New').length;
  tab.textContent = 'Quote requests';
  if(n){
    const b = document.createElement('span');
    b.className = 'pt-badge';
    b.textContent = n;
    tab.appendChild(b);
  }
}

/* New -> Open, for the one they actually opened. This used to fire for every
   request the moment the tab was clicked, which marked things read that nobody
   had looked at. Fire and forget: if the write fails it stays New and they see
   it again, which is the safe direction to fail in. */
function markInquirySeen(q){
  if(!q || q.status !== 'New') return;
  q.status = 'Open';
  setInquiryStatus(q.id, 'Open').catch(e => { q.status = 'New'; console.warn('mark seen failed', e); });
  const sel = document.querySelector(`[data-status="${q.id}"]`);
  if(sel) sel.value = 'Open';
  markUnread();
}

/* ---------- account ----------
   Change your password, end every session, leave. Boring, and the absence of
   any of it is the kind of thing that gets a site refused by a buyer's IT
   department. */
/* renderAccount(user, hostId, canDelete)
   hostId lets the same panel serve both the no-listing page (#pt-account) and a
   company owner's new Account tab (#pt-account-owner). canDelete is false for a
   listing owner, whose delete is refused server-side anyway (delete_own_account
   returns 'still_owns_listing'); showing them a button that always fails is
   worse than not showing it, so the section is omitted and they are pointed at
   us instead. */
/* The account's address, drawn from the company row. renderAccount runs at
   boot, before that row is loaded, so loadCompany redraws this piece once it
   knows the handle (Jacob, 2026-10-01: "No address yet" on an account that
   had one). */
function accountUrlHtml(){
  const h = (typeof PT !== 'undefined' && PT.co && PT.co.handle) ? PT.co.handle : '';
  return h
    ? `<span class="ac-url"><a href="${escapeHtml(profileUrl(h) || '#')}" target="_blank" rel="noopener">circuits.com/${escapeHtml(h)}</a><button type="button" class="ac-copy" id="ac-copy-url" data-url="https://circuits.com/${escapeHtml(h)}">Copy</button></span>`
    : '<span class="ac-url ac-url-none">No Circuits.com address yet. Pick one on Profile Details.</span>';
}
function wireAccountUrl(){
  const cp = el('ac-copy-url');
  if(cp) cp.onclick = async () => {
    try{ await navigator.clipboard.writeText(cp.dataset.url); cp.textContent = 'Copied'; }
    catch(e){ cp.textContent = 'Press Ctrl C'; }
    setTimeout(() => { cp.textContent = 'Copy'; }, 2000);
  };
}
function syncAccountUrl(){
  const host = el('ac-url-host'); if(!host) return;
  host.innerHTML = accountUrlHtml(); wireAccountUrl();
}
async function renderAccount(user, hostId, canDelete){
  hostId = hostId || 'pt-account';
  if(canDelete === undefined) canDelete = true;
  const host = el(hostId);
  if(!host || !user) return;
  const confirmed = !!(user.email_confirmed_at || user.confirmed_at);

  host.innerHTML = `
    <div class="pt-account">
      <h3 class="cb-h"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>Your Account</h3>
      <div class="ac-id">
        <div class="ac-avatar" aria-hidden="true">${escapeHtml(String(user.email || '?').slice(0, 1).toUpperCase())}</div>
        <div class="ac-who"><b>${escapeHtml(user.email || '')}</b><span>Your sign-in email</span>
          <span id="ac-url-host">${accountUrlHtml()}</span>
        </div>
        ${confirmed
          ? '<span class="ac-pill ac-ok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Email confirmed</span>'
          : '<span class="ac-pill ac-warn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/></svg>Not confirmed yet</span>'}
      </div>
      ${confirmed ? '' : '<p class="pf-note ac-warn-note">Check your inbox for the confirmation link. Until it is clicked, listings and posts stay on hold.</p>'}

      <div class="auth-field"><label for="ac-email">Change sign-in email</label>
        <input id="ac-email" type="email" autocomplete="email" placeholder="new@address.com"></div>
      <button class="mini-btn" type="button" id="ac-email-save">Change email</button>
      <div id="ac-email-msg" class="pf-note"></div>
      <hr class="ac-rule">
      <div class="auth-field"><label for="ac-pass">New password</label>
        <input id="ac-pass" type="password" minlength="8" autocomplete="new-password"
               placeholder="At least 8 characters"></div>
      <div class="auth-field"><label for="ac-pass2">Confirm new password</label>
        <input id="ac-pass2" type="password" minlength="8" autocomplete="new-password"></div>
      <button class="mini-btn green" type="button" id="ac-save">Change password</button>
      <div id="ac-msg" class="pf-note"></div>

      <hr class="ac-rule">
      <button class="mini-btn" type="button" id="ac-signout-all">Sign out on every device</button>
      <p class="pf-note">Use this if you have signed in on a shared or lost computer.</p>
      ${canDelete ? `
      <hr class="ac-rule">
      <button class="mini-btn ac-danger" type="button" id="ac-delete">Delete my account</button>
      <p class="pf-note">Permanent. Your Circuits.com address is released and can be taken by
        someone else. An account with a live keyword listing or a live job post cannot be
        deleted here, because those may be shared with colleagues. Contact us for those.</p>
      <div id="ac-del-msg" class="pf-note"></div>` : `
      <hr class="ac-rule">
      <p class="pf-note">Need to close this account or hand the listing to a colleague?
        <a href="/contact">Contact us</a>. Company listings may be shared with colleagues,
        so we sort those out with you directly.</p>`}
    </div>`;

  /* these fields render after the page-load pass, so wire their eyes here */
  if(typeof wirePasswordToggles === 'function') wirePasswordToggles(host);

  el('ac-email-save').onclick = async () => {
    const msg = el('ac-email-msg'), v = (el('ac-email').value || '').trim();
    msg.style.color = '#b3261e';
    if(!isValidEmail(v)){ msg.textContent = 'Please enter a valid email address.'; return; }
    msg.style.color = ''; msg.textContent = 'Saving…';
    const err = await changeEmail(v);
    if(err){ msg.style.color = '#b3261e'; msg.textContent = err; return; }
    msg.textContent = 'Check ' + v + ' for a confirmation link. If a link also arrives at your current address, click both. Your sign-in email changes once that is done, and you will get a notice here.';
  };

  el('ac-save').onclick = async () => {
    const msg = el('ac-msg'), a = el('ac-pass').value, b = el('ac-pass2').value;
    msg.style.color = '#b3261e';
    if(a.length < 8){ msg.textContent = 'Use at least 8 characters.'; return; }
    if(a !== b){ msg.textContent = 'Those two passwords do not match.'; return; }
    msg.style.color = ''; msg.textContent = 'Saving…';
    const err = await setNewPassword(a);   // a string: '' on success (audit, 2026-09-15)
    if(err){ msg.style.color = '#b3261e'; msg.textContent = err; return; }
    el('ac-pass').value = el('ac-pass2').value = '';
    msg.textContent = 'Password changed. Your other devices stay signed in until you sign them out.';
  };

  el('ac-signout-all').onclick = async () => {
    if(!confirm('Sign out of Circuits.com everywhere, including this browser?')) return;
    const err = await signOutEverywhere();
    if(err){ toast('Could not sign out everywhere: ' + err, false); return; }
    location.href = '/';
  };

  wireAccountUrl();
  if(canDelete && el('ac-delete')) el('ac-delete').onclick = async () => {
    const msg = el('ac-del-msg');
    // typing the address is deliberate friction; this cannot be undone
    const typed = prompt('This cannot be undone.\n\nType your Circuits.com email address to confirm:');
    if(typed === null) return;
    if((typed || '').trim().toLowerCase() !== (user.email || '').toLowerCase()){
      msg.style.color = '#b3261e'; msg.textContent = 'That did not match your email address, so nothing was deleted.';
      return;
    }
    msg.style.color = ''; msg.textContent = 'Deleting…';
    const res = await deleteOwnAccount();
    if(res === 'deleted'){ await signOut(); location.href = '/'; return; }
    msg.style.color = '#b3261e';
    msg.textContent = res === 'still_owns_listing'
      ? 'This account has a live keyword listing or a live job post, so it cannot be deleted here. '
        + 'Those may be shared with colleagues. Contact us and we will sort it out.'
      : 'Your account could not be deleted just now. Please try again or contact us.';
  };
}

/* ---------- insights ----------
   The number that matters to a paying supplier is not "views", it is how many
   of those views turned into someone actually getting in touch. */
async function renderInsights(){
  const host = el('pt-insights');
  if(!host || !PT.slug) return;
  const d = await companyInsights(PT.slug, 30);
  if(!d){
    host.innerHTML = '<p class="pf-note">Your figures could not be loaded just now. '
      + 'Nothing has been lost. Reload the page to try again.</p>';
    return;
  }
  const views = Number(d.views) || 0;
  const contacts = Number(d.contacts) || 0;
  const quotes = Number(d.quotes) || 0;
  const pctOf = (a, b) => b ? Math.round(a / b * 100) : 0;

  host.innerHTML = `
    <div class="ins-row">
      <div class="ins">
        <div class="ins-num">${views}${changeLabel(views, d.prev_views)}</div>
        <div class="ins-lbl">Profile views</div>
        <div class="pf-note">${Number(d.unique_visitors) || 0} identified visitor(s)${
          Number(d.anonymous_views) ? ` · ${d.anonymous_views} from visitors who declined analytics` : ''}</div>
      </div>
      <div class="ins">
        <div class="ins-num">${contacts}${changeLabel(contacts, d.prev_contacts)}</div>
        <div class="ins-lbl">Contact clicks</div>
        <div class="pf-note">${pctOf(contacts, views)}% of everyone who looked</div>
      </div>
      <div class="ins">
        <div class="ins-num">${quotes}${changeLabel(quotes, d.prev_quotes)}</div>
        <div class="ins-lbl">Quote requests</div>
        <div class="pf-note">${pctOf(quotes, views)}% of everyone who looked</div>
      </div>
    </div>
    <div class="funnel">
      <span><b>${views}</b> looked</span><i>→</i>
      <span><b>${contacts}</b> got in touch</span><i>→</i>
      <span><b>${quotes}</b> asked for a quote</span>
    </div>
    ${d.top_keyword ? `<p class="pf-note">Most of your views came from
      <b>${escapeHtml(d.top_keyword)}</b> (${d.top_keyword_views}).</p>` : ''}
    <p class="pf-note">Compared with the previous 30 days.</p>`;
}

/* ---------- what to do next ----------
   The dashboard used to open on five numbers and no answer to "so what should
   I do?". These are ordered by what actually costs the supplier money: an
   unanswered buyer first, then the fields that make a profile worth landing on.
   Weighted, because a missing logo hurts more than missing opening hours. */
const PROFILE_FIELDS = [
  { key: 'logo',        weight: 3, label: 'Add your company logo',
    why: 'Listings with a logo get noticeably more clicks than the grey placeholder.' },
  { key: 'description', weight: 3, label: 'Write a company description',
    why: 'This is what a buyer reads before deciding whether to contact you.' },
  { key: 'website',     weight: 2, label: 'Add your website' },
  { key: 'phone',       weight: 2, label: 'Add a phone number' },
  { key: 'email',       weight: 2, label: 'Add a contact email' },
  { key: 'tagline',     weight: 1, label: 'Add a one-line tagline' },
  { key: 'address',     weight: 1, label: 'Add your location' },
  { key: 'contact',     weight: 1, label: 'Name a contact person' }
];

function profileCompleteness(co){
  const filled = f => {
    const v = co && co[f.key];
    return typeof v === 'string' ? v.trim().length > 0 : !!v;
  };
  const total = PROFILE_FIELDS.reduce((a, f) => a + f.weight, 0);
  const got = PROFILE_FIELDS.filter(filled).reduce((a, f) => a + f.weight, 0);
  return { pct: Math.round(got / total * 100), missing: PROFILE_FIELDS.filter(f => !filled(f)) };
}

function renderNextSteps(){
  const host = el('pt-next');
  if(!host) return;
  const { pct, missing } = profileCompleteness(PT.co);
  const waiting = PT.inquiries.filter(q => ['New','Open'].includes(q.status));

  const actions = [];
  if(waiting.length){
    actions.push(`<li class="urgent"><b>${waiting.length} quote request${waiting.length > 1 ? 's' : ''}
      waiting for a reply.</b> Buyers usually go elsewhere if nobody answers.</li>`);
  }
  // three at a time; a list of eight chores gets ignored
  missing.slice(0, 3).forEach(f => {
    actions.push(`<li>${escapeHtml(f.label)}${f.why ? ' <span class="pf-note">' + escapeHtml(f.why) + '</span>' : ''}</li>`);
  });

  if(!actions.length && pct === 100){
    host.innerHTML = `<div class="pt-next done">
      <b>Your profile is complete and nothing is waiting on you.</b>
      <p class="pf-note">Anything a buyer sends will show up under Quote requests.</p></div>`;
    return;
  }

  host.innerHTML = `<div class="pt-next">
    <div class="pt-next-head">
      <div><b>Profile ${pct}% complete</b></div>
      <div class="pt-meter" role="img" aria-label="Profile ${pct} percent complete">
        <span style="width:${pct}%"></span>
      </div>
    </div>
    <ul class="pt-next-list">${actions.join('')}</ul>
    ${missing.length ? '<button type="button" class="mini-btn green" id="pt-next-go">Finish your profile</button>' : ''}
  </div>`;

  const go = el('pt-next-go');
  if(go) go.onclick = () => {
    const tab = document.querySelector('.pt-tab[data-tab="company"]'); // profile split into tabs 2026-08-20
    if(tab) tab.click();
  };
}

/* "up 18%" only means something against the period before it. No previous
   activity means there is no percentage to state, say "new" rather than
   inventing a division by zero. */
function changeLabel(now, before){
  now = Number(now) || 0; before = Number(before) || 0;
  if(!before) return now ? '<span class="delta up">new</span>' : '';
  const pct = Math.round((now - before) / before * 100);
  if(pct === 0) return '<span class="delta flat">no change</span>';
  return `<span class="delta ${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}%</span>`;
}

/* ---------- overview ---------- */
function renderOverview(stats){
  const sum = kind => stats.filter(s => s.kind === kind).reduce((a, s) => a + Number(s.hits), 0);
  const live = PT.listings.filter(l => l.status === 'Approved' && !l.paused).length;
  const newq = PT.inquiries.filter(q => q.status === 'New').length;
  el('pt-stats').innerHTML = [
    ['Live listings', live],
    ['Profile views (30d)', sum('view')],
    ['Contact clicks (30d)', sum('website') + sum('phone') + sum('email')],
    ['Quote requests (30d)', sum('rfq')],
    ['Unread requests', newq]
  ].map(([lbl, n]) => `<div class="stat"><div class="num">${n}</div><div class="lbl">${lbl}</div></div>`).join('');

  renderInsights();
  renderNextSteps();
  wireViewRanges();
  drawViews();
}

/* ---------- profile views ----------
   One line graph that rescales to the chosen window. Short windows count by
   hour, long ones by month, because 365 daily points on a 700px chart is mush. */
const VIEW_RANGES = {
  '24h': { label: '24 Hours', ms: 864e5,        bucket: 'hour',  tick: d => d.getHours() + ':00' },
  '7d':  { label: '7 Days',   ms: 7 * 864e5,    bucket: 'day',   tick: d => d.toLocaleDateString(undefined, { weekday: 'short' }) },
  '30d': { label: '30 Days',  ms: 30 * 864e5,   bucket: 'day',   tick: d => (d.getMonth() + 1) + '/' + d.getDate() },
  '3m':  { label: '3 Months', ms: 91 * 864e5,   bucket: 'week',  tick: d => (d.getMonth() + 1) + '/' + d.getDate() },
  '6m':  { label: '6 Months', ms: 182 * 864e5,  bucket: 'week',  tick: d => d.toLocaleDateString(undefined, { month: 'short' }) },
  '1y':  { label: '1 Year',   ms: 365 * 864e5,  bucket: 'month', tick: d => d.toLocaleDateString(undefined, { month: 'short' }) }
};
let PT_RANGE = '30d';
let PT_CUSTOM = null;   // {from, to} as Date, set by the custom picker

/* Fill in the empty buckets. Without this a quiet week draws as a straight
   line between two busy days and overstates what happened. */
function bucketSeries(rows, from, to, bucket){
  const step = { hour: 36e5, day: 864e5, week: 7 * 864e5 }[bucket] || null;
  const key = d => {
    const x = new Date(d);
    if(bucket === 'hour'){ x.setMinutes(0, 0, 0); }
    else if(bucket === 'month'){ x.setDate(1); x.setHours(0, 0, 0, 0); }
    else if(bucket === 'week'){
      x.setHours(0, 0, 0, 0);
      x.setDate(x.getDate() - ((x.getDay() + 6) % 7));   // ISO weeks start Monday
    } else { x.setHours(0, 0, 0, 0); }
    return x.getTime();
  };
  /* Two clocks, one chart. Postgres truncates buckets in UTC; key() truncates
     in the viewer's timezone. A UTC Monday-midnight lands on Sunday evening
     locally and used to truncate into the WEEK BEFORE, so every point missed
     its grid slot. Anchoring each database bucket at its midpoint first makes
     it truncate into the same local period it actually covers. */
  const anchor = { hour: 18e5, day: 432e5, week: 3.5 * 864e5, month: 15 * 864e5 }[bucket] || 0;
  const got = {};
  for(const r of rows) got[key(new Date(new Date(r.bucket).getTime() + anchor))] = Number(r.hits) || 0;

  const out = [];
  let cur = new Date(key(from));
  const end = to.getTime();
  let guard = 0;
  while(cur.getTime() <= end && guard++ < 800){
    const t = cur.getTime();
    out.push([new Date(t), got[t] || 0]);
    /* Step by calendar, not by fixed milliseconds: adding 7×24h walks off
       local midnight the first time the range crosses a DST change, after
       which no grid key matches and the chart flatlines at zero, which is
       exactly what "6 months" did every spring. */
    cur = new Date(t);
    if(bucket === 'month')     cur.setMonth(cur.getMonth() + 1);
    else if(bucket === 'week') cur.setDate(cur.getDate() + 7);
    else if(bucket === 'day')  cur.setDate(cur.getDate() + 1);
    else                       cur = new Date(t + step);
  }
  return out;
}

/* Geometry lives in one place so the hover handler can reuse the exact same
   maths the drawing used, rather than approximating it. */
const G = { W: 720, H: 260, L: 46, R: 14, T: 16, B: 34 };
function chartGeom(series){
  const n = series.length;
  const iw = G.W - G.L - G.R, ih = G.H - G.T - G.B;
  const peak = Math.max(1, ...series.map(s => s[1]));
  /* a readable ceiling: 1-2-5 steps, so the axis reads 0/5/10 not 0/3.5/7 */
  const mag = Math.pow(10, Math.floor(Math.log10(peak)));
  const step = [1, 2, 5, 10].find(m => peak <= m * mag) || 10;
  const top = Math.max(1, step * mag);
  return {
    n, iw, ih, top,
    x: i => G.L + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw),
    y: v => G.T + ih - (v / top) * ih
  };
}

function lineChartSvg(series, tick){
  const g = chartGeom(series);
  const { n } = g;
  const base = G.T + g.ih;

  const pts = series.map((s, i) => [g.x(i), g.y(s[1])]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = pts.length
    ? line + ` L ${pts[pts.length - 1][0].toFixed(1)} ${base} L ${pts[0][0].toFixed(1)} ${base} Z` : '';

  /* whole numbers only, "2.5 views" is not a thing */
  const ticks = [...new Set([0, Math.round(g.top / 2), g.top])].sort((a, b) => a - b);
  const grid = ticks.map(v =>
    `<line class="g-grid" x1="${G.L}" x2="${G.W - G.R}" y1="${g.y(v).toFixed(1)}" y2="${g.y(v).toFixed(1)}"></line>`
    + `<text class="g-ylbl" x="${G.L - 10}" y="${(g.y(v) + 4).toFixed(1)}">${v}</text>`).join('');

  /* Pick label positions by spacing, not by count. Taking every Nth point and
     then bolting the last one on lets the final pair land 2 points apart. */
  const MIN_GAP = 76;                       // viewBox units; a date label is ~66
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(g.iw / MIN_GAP))));
  const wanted = [];
  for(let i = 0; i < n; i += every) wanted.push(i);
  if(n && wanted[wanted.length - 1] !== n - 1) wanted.push(n - 1);

  const keep = [];
  for(const i of wanted){
    if(!keep.length || g.x(i) - g.x(keep[keep.length - 1]) >= MIN_GAP) keep.push(i);
    else if(i === n - 1) keep[keep.length - 1] = i;   // the end label wins the tie
  }
  const xlabels = keep.map(i =>
    `<text class="g-xlbl" x="${g.x(i).toFixed(1)}" y="${G.H - 12}">${escapeHtml(tick(series[i][0]))}</text>`
  ).join('');

  /* Dots only while they still read as dots. Denser than that, the line is
     the information and the hover gives you the number. */
  const dots = n <= 32
    ? pts.map(p => `<circle class="g-dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3"></circle>`).join('')
    : '';

  return `<svg class="g-chart" viewBox="0 0 ${G.W} ${G.H}" role="img" aria-label="Profile views over time">
    <line class="g-axis" x1="${G.L}" x2="${G.L}" y1="${G.T}" y2="${base}"></line>
    ${grid}
    ${area ? `<path class="g-area" d="${area}"></path>` : ''}
    ${line ? `<path class="g-line" d="${line}"></path>` : ''}
    ${dots}${xlabels}
    <line class="g-hover-line" x1="0" x2="0" y1="${G.T}" y2="${base}" style="display:none"></line>
    <circle class="g-hover-dot" r="4.5" style="display:none"></circle>
  </svg>`;
}

/* Hover readout. The dots carry no <title> because a native tooltip is slow
   to appear and cannot be styled; this tracks the nearest point instead. */
function attachChartHover(wrap, series, fmt){
  const svg = wrap.querySelector('.g-chart');
  if(!svg || !series.length) return;
  const g = chartGeom(series);
  const tip = document.createElement('div');
  tip.className = 'g-tip';
  tip.hidden = true;
  wrap.appendChild(tip);
  const vline = svg.querySelector('.g-hover-line');
  const vdot = svg.querySelector('.g-hover-dot');

  const hide = () => { tip.hidden = true; vline.style.display = 'none'; vdot.style.display = 'none'; };

  svg.addEventListener('mousemove', e => {
    const r = svg.getBoundingClientRect();
    if(!r.width) return;
    const vx = (e.clientX - r.left) / r.width * G.W;          // client px -> viewBox units
    const i = g.n <= 1 ? 0
      : Math.max(0, Math.min(g.n - 1, Math.round((vx - G.L) / g.iw * (g.n - 1))));
    const [when, hits] = series[i];
    const px = g.x(i), py = g.y(hits);

    vline.setAttribute('x1', px); vline.setAttribute('x2', px); vline.style.display = '';
    vdot.setAttribute('cx', px);  vdot.setAttribute('cy', py);  vdot.style.display = '';

    tip.textContent = fmt(when) + ' · ' + hits + (hits === 1 ? ' view' : ' views');
    tip.hidden = false;
    /* position in real pixels, clamped so it never hangs off the panel */
    const scale = r.width / G.W;
    const left = Math.max(0, Math.min(r.width - tip.offsetWidth, px * scale - tip.offsetWidth / 2));
    tip.style.left = left + 'px';
    tip.style.top  = Math.max(0, py * scale - tip.offsetHeight - 10) + 'px';
  });
  svg.addEventListener('mouseleave', hide);
}

async function drawViews(){
  const host = el('pt-chart');
  if(!host || !PT.co) return;
  const r = VIEW_RANGES[PT_RANGE];
  const to   = PT_CUSTOM ? PT_CUSTOM.to   : new Date();
  const from = PT_CUSTOM ? PT_CUSTOM.from : new Date(Date.now() - r.ms);

  /* pick a sane bucket for a custom span too */
  let bucket = r ? r.bucket : 'day';
  let tick = r ? r.tick : (d => (d.getMonth() + 1) + '/' + d.getDate());
  if(PT_CUSTOM){
    const span = to - from;
    bucket = span <= 2 * 864e5 ? 'hour' : span <= 60 * 864e5 ? 'day' : span <= 400 * 864e5 ? 'week' : 'month';
    tick = bucket === 'hour' ? (d => d.getHours() + ':00')
         : bucket === 'month' ? (d => d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }))
         : (d => (d.getMonth() + 1) + '/' + d.getDate());
  }

  host.innerHTML = '<p class="pf-note"><span class="spin" aria-hidden="true"></span>Loading…</p>';
  const rows = await companyViews(PT.co.slug, from.toISOString(), to.toISOString(), bucket);
  const series = bucketSeries(rows, from, to, bucket);
  const total = series.reduce((a, s) => a + s[1], 0);

  host.innerHTML = lineChartSvg(series, tick);

  /* the hover readout says the full date; the axis only has room for a stub */
  const full = bucket === 'hour'
    ? (d => d.toLocaleString(undefined, { month:'short', day:'numeric', hour:'numeric' }))
    : bucket === 'month'
      ? (d => d.toLocaleDateString(undefined, { month:'long', year:'numeric' }))
      : (d => d.toLocaleDateString(undefined, { weekday:'short', month:'short', day:'numeric' }));
  attachChartHover(host, series, full);

  const note = el('pt-chart-note');
  const per = { hour:'hour', day:'day', week:'week', month:'month' }[bucket] || bucket;
  if(note) note.textContent = total === 0
    ? 'No views recorded in this period. Tracking starts the first time someone opens your profile.'
    : total + (total === 1 ? ' view' : ' views') + ' in this period, one point per ' + per + '.';
}

let PT_RANGE_WIRED = false;
function wireViewRanges(){
  const bar = el('pt-range');
  /* renderOverview runs again on every company switch; without this the click
     handlers stack up and one click redraws the chart several times. */
  if(!bar || PT_RANGE_WIRED) return;
  PT_RANGE_WIRED = true;
  bar.innerHTML = Object.entries(VIEW_RANGES).map(([k, r]) =>
    `<button type="button" class="range-btn${k === PT_RANGE ? ' active' : ''}" data-range="${k}">${r.label}</button>`
  ).join('') + `<button type="button" class="range-btn" data-range="custom">Custom</button>`;

  bar.addEventListener('click', e => {
    const b = e.target.closest('.range-btn');
    if(!b) return;
    const custom = el('pt-range-custom');
    if(b.dataset.range === 'custom'){
      if(custom) custom.style.display = custom.style.display === 'none' ? 'flex' : 'none';
      return;
    }
    PT_RANGE = b.dataset.range;
    PT_CUSTOM = null;
    if(custom) custom.style.display = 'none';
    bar.querySelectorAll('.range-btn').forEach(x => x.classList.toggle('active', x === b));
    drawViews();
  });

  const apply = el('pt-range-apply');
  if(apply) apply.addEventListener('click', ()=>{
    const f = el('pt-from').value, t = el('pt-to').value;
    if(!f || !t) return;
    const from = new Date(f + 'T00:00:00'), to = new Date(t + 'T23:59:59');
    if(!(from < to)) { alert('The start date needs to come before the end date.'); return; }
    PT_CUSTOM = { from, to };
    bar.querySelectorAll('.range-btn').forEach(x => x.classList.toggle('active', x.dataset.range === 'custom'));
    drawViews();
  });
}

/* ---------- logo cropping ----------
   Logos are shown as a square everywhere on the site, so a wide or tall image
   picked straight off a company's desktop gets letterboxed or squashed. This
   lets them choose the square themselves: drag to move, slider to zoom, and
   what they see in the box is exactly what gets uploaded.
   ponytail: canvas and a range input, no cropping library. */
const CROP_BOX = 260;   // on-screen preview, matches the canvas in portal.html
const CROP_OUT = 512;   // saved size, big enough for retina, small enough to load fast
const CROP_MAX_MB = 8;

let CROP = null;        // { img, scale, min, x, y } while the panel is open

function closeCropper(){
  CROP = null;
  const p = el('pt-crop');
  if(p) p.style.display = 'none';
  const inp = el('pt-logo');
  if(inp) inp.value = '';
}

function drawCrop(){
  const c = el('pt-crop-c');
  if(!c || !CROP) return;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, CROP_BOX, CROP_BOX);
  /* white behind the logo: the thumbnail sits on white everywhere on the site,
     so a transparent PNG must be judged against the same background here */
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, CROP_BOX, CROP_BOX);
  const w = CROP.img.naturalWidth * CROP.scale;
  const h = CROP.img.naturalHeight * CROP.scale;
  ctx.drawImage(CROP.img, CROP.x, CROP.y, w, h);
}

/* Each way, the picture either covers the box or, zoomed out to fit
   (2026-12-23), sits wholly inside it on white: never half off an edge with a
   blank strip on the other side. */
function clampCrop(){
  const w = CROP.img.naturalWidth * CROP.scale;
  const h = CROP.img.naturalHeight * CROP.scale;
  CROP.x = Math.min(Math.max(0, CROP_BOX - w), Math.max(Math.min(0, CROP_BOX - w), CROP.x));
  CROP.y = Math.min(Math.max(0, CROP_BOX - h), Math.max(Math.min(0, CROP_BOX - h), CROP.y));
}

function openCropper(file){
  const inp = el('pt-logo');
  if(file.size > CROP_MAX_MB * 1024 * 1024){
    toast(`That image is over ${CROP_MAX_MB}MB. Please pick a smaller one.`, false);
    if(inp) inp.value = '';
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    if(!img.naturalWidth || !img.naturalHeight){
      toast('That file is not an image we can read.', false);
      if(inp) inp.value = '';
      return;
    }
    /* start zoomed just enough to cover the square, centred; the slider goes
       down to the whole picture fitting inside it (2026-12-23) */
    const cover = Math.max(CROP_BOX / img.naturalWidth, CROP_BOX / img.naturalHeight);
    const min = Math.min(CROP_BOX / img.naturalWidth, CROP_BOX / img.naturalHeight);
    CROP = { img, min, scale: cover, x: 0, y: 0 };
    CROP.x = (CROP_BOX - img.naturalWidth * cover) / 2;
    CROP.y = (CROP_BOX - img.naturalHeight * cover) / 2;
    const z = el('pt-crop-z');
    if(z){ z.min = String(min); z.max = String(cover * 4); z.step = String((cover * 4 - min) / 400); z.value = String(cover); }
    el('pt-crop').style.display = '';
    drawCrop();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    toast('That file could not be opened as an image.', false);
    if(inp) inp.value = '';
  };
  img.src = url;
}

function wireLogoCrop(){
  const inp = el('pt-crop-c') && el('pt-logo');
  if(!inp || inp.__cropWired) return;
  inp.__cropWired = true;

  inp.onchange = () => { if(inp.files && inp.files[0]) openCropper(inp.files[0]); };

  const canvas = el('pt-crop-c');
  let drag = null;
  canvas.style.touchAction = 'none';   // let us pan on a phone without scrolling the page
  canvas.addEventListener('pointerdown', e => {
    if(!CROP) return;
    drag = { x: e.clientX - CROP.x, y: e.clientY - CROP.y };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if(!drag || !CROP) return;
    CROP.x = e.clientX - drag.x;
    CROP.y = e.clientY - drag.y;
    clampCrop();
    drawCrop();
  });
  const stop = () => { drag = null; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);

  el('pt-crop-z').oninput = e => {
    if(!CROP) return;
    /* zoom about the centre of the box, so the part they are looking at stays put */
    const next = +e.target.value;
    const k = next / CROP.scale;
    CROP.x = CROP_BOX / 2 - (CROP_BOX / 2 - CROP.x) * k;
    CROP.y = CROP_BOX / 2 - (CROP_BOX / 2 - CROP.y) * k;
    CROP.scale = next;
    clampCrop();
    drawCrop();
  };

  el('pt-crop-no').onclick = () => closeCropper();

  el('pt-crop-ok').onclick = () => {
    if(!CROP) return;
    const out = document.createElement('canvas');
    out.width = out.height = CROP_OUT;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, CROP_OUT, CROP_OUT);
    const k = CROP_OUT / CROP_BOX;
    ctx.drawImage(CROP.img, CROP.x * k, CROP.y * k,
      CROP.img.naturalWidth * CROP.scale * k, CROP.img.naturalHeight * CROP.scale * k);
    out.toBlob(blob => {
      if(!blob){ toast('That crop could not be saved. Try a different image.', false); return; }
      PT.logoFile = new File([blob], 'logo.png', { type: 'image/png' });
      PT.clearLogo = false;
      el('pt-logo-prev').innerHTML = `<img src="${out.toDataURL('image/png')}" alt="logo">`;
      const rm = el('pt-logo-rm');
      if(rm) rm.style.display = '';
      closeCropper();
      markDirty();
      toast('Logo cropped. Save to publish it.', true);
    }, 'image/png');
  };
}

/* ---------- profile editing ---------- */
/* ===== profile completeness (Jacob, 2026-10-01) =====
   One bar above the tabs that says how much of the profile is filled in and
   what is left, each item a chip that opens the tab and focuses the field.
   Hide keeps it away for 24 hours (this browser only); it comes back by
   itself, and goes for good once everything is done. */
const PROGRESS_HIDE_MS = 24 * 60 * 60 * 1000;   // Hide keeps it away for 24 hours (2026-12-01)
const PROGRESS_KEY = 'cx_pt_progress_until';
function progressItems(){
  const c = PT.co || {};
  const has = v => !!(v && String(v).trim());
  const soc = c.socials && typeof c.socials === 'object' ? c.socials : {};
  const live = (PT.listings || []).some(l => l.status === 'Approved' || l.status === 'Pending');
  return [
    { label: 'Add your name', done: has(c.name), tab: 'profile', focus: 'f-name' },
    { label: 'Name a contact person', done: has(c.contact), tab: 'profile', focus: 'f-contact' },
    { label: 'Add a public email', done: has(c.email), tab: 'profile', focus: 'f-email' },
    { label: 'Add a logo', done: isLogoUrl(c.logo), tab: 'profile', focus: 'pt-logo' },
    { label: 'Write a tagline', done: has(c.tagline), tab: 'profile', focus: 'f-tagline' },
    { label: 'Write your About', done: has(c.description), tab: 'profile', focus: 'f-desc' },
    { label: 'Add your website', done: has(c.website), tab: 'profile', focus: 'f-website' },
    { label: 'Add a phone number', done: has(c.phone), tab: 'profile', focus: 'f-phone' },
    { label: 'Add your address', done: has(c.address), tab: 'profile', focus: 'f-address' },
    { label: 'Link a social profile', done: Object.values(soc).some(has), tab: 'profile', focus: 's-linkedin' },
    { label: 'Get listed under a keyword', done: live, href: '/join' }   // the keyword picker (Jacob, 2026-11-21)
  ];
}
function renderProgress(){
  const box = el('pt-progress'); if(!box) return;
  if(!PT.slug){ box.hidden = true; return; }
  const items = progressItems();
  const done = items.filter(i => i.done).length, pct = Math.round(done / items.length * 100);
  let until = 0; try{ until = +localStorage.getItem(PROGRESS_KEY) || 0; }catch(e){ until = 0; }
  if(pct >= 100 || until > Date.now()){ box.hidden = true; box.innerHTML = ''; return; }
  /* no keyword yet: the card says so with the button, in place of a chip and
     the separate Buyers can't find you yet box (2026-12-01) */
  const kwItem = items.find(i => i.href === '/join' && !i.done);
  const todo = items.filter(i => !i.done && i !== kwItem);
  box.hidden = false;
  box.innerHTML = `<div class="pg">
      <div class="pg-head">
        <div class="pg-text"><b>Your profile is ${pct}% complete</b>
          <span>${items.length - done} thing${items.length - done === 1 ? '' : 's'} left. Complete profiles get found more and trusted faster.</span></div>
        <button type="button" class="pg-x" id="pg-dismiss">Hide</button>
      </div>
      <div class="pg-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Profile ${pct}% complete">
        <span class="pg-fill" style="width:${pct}%"><i>${pct}%</i></span>
      </div>
      ${kwItem ? `<div class="pg-kw"><div><b>Buyers can't find you yet.</b> Pick up to 10 free Directory keywords and your page shows up when people search them.</div>
        <a class="btn btn-primary" href="/join">Choose Your Free Directory Keywords</a></div>` : ''}
      ${todo.length ? `<div class="pg-todo">${todo.map((t, i) => `<button type="button" class="pg-chip" data-pg="${i}">${escapeHtml(t.label)}</button>`).join('')}</div>` : ''}
    </div>`;
  el('pg-dismiss').onclick = () => {
    try{ localStorage.setItem(PROGRESS_KEY, String(Date.now() + PROGRESS_HIDE_MS)); }catch(e){}
    box.hidden = true;
  };
  box.querySelectorAll('[data-pg]').forEach(b => b.addEventListener('click', () => {
    const t = todo[+b.dataset.pg]; if(!t) return;
    if(t.href){ location.href = t.href; return; }
    activateTab(t.tab);
    const f = t.focus && el(t.focus);
    if(f){ f.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => { try{ f.focus({ preventScroll: true }); }catch(e){} }, 350); }
  }));
}

/* The three fields every listing, sponsor banner and job post shows. Empty
   ones are marked in red until they are filled (Jacob, 2026-09-21). */
const REQUIRED_FIELDS = ['f-name', 'f-contact', 'f-email'];
function markMissing(){
  REQUIRED_FIELDS.forEach(id => {
    const i = el(id); const box = i && i.closest('.auth-field');
    /* a project needs only its name (contact and email are optional there) */
    const optional = id !== 'f-name' && document.body.classList.contains('club-mode');
    if(box) box.classList.toggle('is-missing', !optional && !i.value.trim());
  });
  const tb = el('f-title-box');
  if(tb) tb.classList.toggle('is-missing', !titleSource());
}
/* Profile Title (Jacob, 2026-10-28): two boxes, exactly one ticked. Ticking
   one clears the other; the read-only field beside them shows the name the
   choice picks, and follows the form as it is typed. */
function titleSource(){
  return el('f-title-contact') && el('f-title-contact').checked ? 'contact'
    : el('f-title-company') && el('f-title-company').checked ? 'company' : '';
}
function showProfileTitle(){
  const out = el('f-title-show'); if(!out) return;
  const src = titleSource();
  out.value = src === 'contact' ? val('f-contact') : src === 'company' ? val('f-name') : '';
  out.placeholder = src ? (src === 'contact' ? 'Fill in Contact Person below' : 'Fill in the Name below') : 'Tick one';
}
function setTitleSource(src){
  if(el('f-title-company')) el('f-title-company').checked = src === 'company';
  if(el('f-title-contact')) el('f-title-contact').checked = src === 'contact';
  showProfileTitle();
}
function wireProfileTitle(){
  const a = el('f-title-company'), b = el('f-title-contact');
  if(!a || !b || a.__wired) return;
  a.__wired = true;
  a.addEventListener('change', () => { if(a.checked) b.checked = false; showProfileTitle(); markMissing(); });
  b.addEventListener('change', () => { if(b.checked) a.checked = false; showProfileTitle(); markMissing(); });
  ['f-name', 'f-contact'].forEach(id => { const i = el(id); if(i) i.addEventListener('input', showProfileTitle); });
}
/* Every word about the save goes beside the Save button as well as into the
   toast at the top: the button is at the bottom of a long form. */
/* A successful save stays said beside the button ("Profile Saved", Jacob
   2026-10-12: you could not tell it saved without scrolling back up) until
   the form is changed again; everything else fades after six seconds. */
function saveNote(text, ok, stay){
  toast(text, ok);
  const ms = [el('pt-save-msg'), el('pt-club-msg'), el('pt-members-msg')].filter(Boolean);
  ms.forEach(m => { m.textContent = (ok && stay ? '\u2713 ' : '') + text; m.classList.toggle('bad', !ok); m.classList.toggle('is-saved', !!(ok && stay)); });
  clearTimeout(PT.saveMsgT);
  if(!(ok && stay)) PT.saveMsgT = setTimeout(() => { ms.forEach(m => { m.textContent = ''; m.classList.remove('is-saved'); }); }, 6000);
}
/* Preview Profile (Jacob, 2026-10-12): the profile as the form stands, with
   the fields still to fill in marked red. The three starred ones are needed
   to save; Website, Public Phone and Address are left red too because a
   buyer looks for them. The form boxes go red as well, until filled. */
const PREVIEW_FIELDS = [
  ['f-name', 'Company or Organization Name', true], ['f-contact', 'Contact Person', true], ['f-email', 'Public Email', true],
  ['f-website', 'Website', false], ['f-phone', 'Public Phone', false], ['f-address', 'Address', false]];
function openProfilePreview(){
  const box = el('pv-modal'); if(!box) return;
  const v = id => (el(id) && el(id).value || '').trim();
  const missing = PREVIEW_FIELDS.filter(([id]) => !v(id));
  PREVIEW_FIELDS.forEach(([id]) => { const i = el(id); if(i) i.classList.toggle('pv-missing', !v(id)); });
  const logo = (PT.co && PT.co.logo) || '';
  const name = v('f-name'), handle = v('f-handle') || (PT.co && PT.co.handle) || '';
  const line = ([id, label, req]) => {
    const val = v(id);
    return `<div class="pv-row${val ? '' : ' pv-row-missing'}"><span class="pv-l">${escapeHtml(label)}${req ? ' <span class="req">*</span>' : ''}</span>`
      + `<span class="pv-v">${val ? escapeHtml(val) : 'Missing, please fill in'}</span></div>`;
  };
  box.innerHTML = `<div class="pf-modal-box pv-box">
      <button type="button" class="pf-modal-x" data-pv-close aria-label="Close preview">&times;</button>
      <div class="pv-head">
        <div class="pv-logo">${isLogoUrl(logo) ? `<img src="${escapeHtml(logo)}" alt="">` : avatarSvg()}</div>
        <div><h2 id="pv-title" class="${name ? '' : 'pv-missing-text'}">${name ? escapeHtml(name) : 'Company or Organization Name missing'}</h2>
          ${v('f-tagline') ? `<p class="pv-tag">${escapeHtml(v('f-tagline'))}</p>` : ''}
          ${handle ? `<p class="pv-url">circuits.com/${escapeHtml(handle)}</p>` : ''}</div>
      </div>
      <div class="pv-body">
        <p class="pv-sum ${missing.length ? 'bad' : 'ok'}">${missing.length
          ? `<b>${missing.length} field${missing.length === 1 ? '' : 's'} still to fill in</b>, marked red below and in the form.`
          : '<b>Everything a buyer looks for is filled in.</b>'}</p>
        <div class="pv-rows">${PREVIEW_FIELDS.map(line).join('')}</div>
        <p class="pf-note">Fields with <span class="req">*</span> are required to save. This is a preview of what you have typed; press Save profile at the bottom to publish it.</p>
        <div class="pv-acts">
          <button type="button" class="btn btn-primary" data-pv-close>Back to editing</button>
          ${PT.co && PT.co.handle ? `<a class="btn btn-outline" href="${escapeHtml(profileUrl(PT.co.handle))}" target="_blank" rel="noopener">Open the live page &#8599;</a>` : ''}
        </div>
      </div>
    </div>`;
  box.hidden = false;
  document.body.classList.add('pv-open');
  const close = () => { box.hidden = true; document.body.classList.remove('pv-open'); document.removeEventListener('keydown', onKey); const f = missing[0] && el(missing[0][0]); if(f) f.focus(); };
  const onKey = e => { if(e.key === 'Escape') close(); };
  box.onclick = e => { if(e.target === box || e.target.closest('[data-pv-close]')) close(); };
  document.addEventListener('keydown', onKey);
  const first = box.querySelector('[data-pv-close]'); if(first) first.focus();
}
function wireProfilePreview(){
  const b = el('f-preview'); if(!b || b.__wired) return;
  b.__wired = true;
  b.addEventListener('click', openProfilePreview);
  /* a red box turns back the moment it is filled in */
  PREVIEW_FIELDS.forEach(([id]) => { const i = el(id); if(i) i.addEventListener('input', () => { if(i.value.trim()) i.classList.remove('pv-missing'); }); });
}

function renderProfileForm(){
  const c = PT.co;
  const set = (id, v) => { if(el(id)) el(id).value = v || ''; };
  set('f-name', c.name);
  set('f-tagline', c.tagline); set('f-desc', c.description); set('f-website', c.website);
  set('f-phone', c.phone); set('f-email', c.email); set('f-contact', c.contact);
  set('f-address', c.address); set('f-founded', c.founded); set('f-employees', c.employees);
  set('f-handle', c.handle);
  wireProfileTitle();
  setTitleSource(c.title_source || '');
  renderProgress();
  syncAccountUrl();
  markMissing();
  wireProfilePreview();
  if(!PT.missingWired){ PT.missingWired = true; REQUIRED_FIELDS.forEach(id => el(id) && el(id).addEventListener('input', markMissing)); }
  wireHandleCheck();
  PT.clearLogo = false;
  PT.logoFile = null;
  el('pt-logo-prev').innerHTML = isLogoUrl(c.logo) ? `<img src="${escapeHtml(c.logo)}" alt="logo">` : avatarSvg();
  const rmLogo = el('pt-logo-rm');
  if(rmLogo){
    rmLogo.style.display = isLogoUrl(c.logo) ? '' : 'none';
    rmLogo.onclick = () => {
      PT.clearLogo = true;
      PT.logoFile = null;
      closeCropper();
      el('pt-logo-prev').innerHTML = avatarSvg();
      rmLogo.style.display = 'none';
      markDirty();
      toast('Logo will be removed when you save.', true);
    };
  }
  /* the banner behind the logo: pick a file, see it, or remove it; saved
     with the rest of the form (Jacob, 2026-09-03) */
  PT.clearCover = false;
  PT.coverFile = null;
  const coverPrev = el('pt-cover-prev'), coverIn = el('pt-cover'), rmCover = el('pt-cover-rm');
  if(coverPrev && coverIn && rmCover){
    const show = url => { coverPrev.style.backgroundImage = url ? `url('${url}')` : ''; rmCover.style.display = url ? '' : 'none'; };
    show(isLogoUrl(c.cover_url) ? c.cover_url : '');
    coverIn.value = '';
    coverIn.onchange = () => {
      const f = coverIn.files && coverIn.files[0]; if(!f) return;
      if(!/^image\/(png|jpeg|webp)$/.test(f.type)){ coverIn.value = ''; toast('The banner must be a PNG, JPEG or WebP image.', false); return; }
      if(f.size > 4 * 1024 * 1024){ coverIn.value = ''; toast('The banner must be 4 MB or smaller.', false); return; }
      PT.coverFile = f; PT.clearCover = false;
      show(URL.createObjectURL(f)); markDirty();
    };
    rmCover.onclick = () => {
      PT.clearCover = true; PT.coverFile = null; coverIn.value = '';
      show(''); markDirty();
      toast('Banner will be removed when you save.', true);
    };
  }
  wireLogoCrop();
  wireClubFields(c);

  const soc = c.socials && typeof c.socials === 'object' ? c.socials : {};
  el('f-socials').innerHTML = SOCIAL_KEYS.map(([k, label]) =>
    `<div class="auth-field"><label>${label}</label><input id="s-${k}" type="text" placeholder="https://…" value="${escapeHtml(soc[k] || '')}"></div>`
  ).join('');
}

/* ===== College club (Jacob's hiring brief, 2026-09-29) =====
   The same page, flagged as a club: the college beside it, three promo texts
   and the officers. Officers with a Circuits.com address earn a Leadership
   badge on their own profile, so the list is the source of that badge. */
function clubOn(){ return !!(el('f-club') && el('f-club').checked); }
function syncClubTab(){
  const v = el('pt-projects-view'); if(v) v.href = profileUrl(PT.co && PT.co.handle) || '#';
}
function wireClubFields(c){
  const fold = el('pt-club-fold'), box = el('f-club'); if(!fold || !box) return;
  const isClub = c.kind === 'club';
  box.checked = isClub;
  fold.classList.toggle('pt-club-on', isClub);
  const sc = el('pt-club-showcase'); if(sc) sc.classList.toggle('pt-club-on', isClub);
  const create = el('pt-club-create'); if(create) create.hidden = isClub || !PT.newProject;   // shown by + New project on the Projects tab
  /* where the club lives sits in Your Details, beside Preview Profile
     (Jacob, 2026-10-28) */
  const lives = el('pt-lives');
  if(lives) lives.innerHTML = isClub
    ? `<b>${escapeHtml(c.name || 'This club')}</b> lives at <a href="${escapeHtml(profileUrl(c.handle) || '#')}" target="_blank" rel="noopener">circuits.com/${escapeHtml(c.handle || '')}</a>. Your own profile is a separate page; Back to Projects returns to it.`
    : '';
  /* on your own page, the clubs you already run are one click away */
  const mine = el('pt-club-mine');
  const clubs = isClub ? [] : (PT.pages || []).filter(p => p.kind === 'club');
  if(mine){
    mine.hidden = true;   // projects open from the Projects tab; this note is kept for an easy restore
    mine.innerHTML = clubs.map(p => `<p><b>${escapeHtml(p.name || p.handle)}</b> is your club's page. Its Club Details, with the Save Club button, open when the picker at the top is set to it.
      <button type="button" class="btn btn-outline" data-open-page="${escapeHtml(p.slug)}">Open ${escapeHtml(p.name || 'the club')}</button></p>`).join('');
    mine.onclick = async e => {
      const b = e.target.closest('[data-open-page]'); if(!b) return;
      if(PT_DIRTY && !confirm('You have unsaved profile changes. Switch pages and lose them?')) return;
      el('pt-company').value = b.dataset.openPage;
      await loadCompany(b.dataset.openPage);
      activateTab('club');
    };
  }
  wireClubCreate();
  if(!isClub) return;
  const promo = c.club_promo && typeof c.club_promo === 'object' ? c.club_promo : {};
  el('f-college').value = c.college_name || '';
  el('f-join').value = c.club_join_url || '';
  if(el('f-other-link')) el('f-other-link').value = c.other_link || '';
  el('f-promo-members').value = promo.members || '';
  el('f-promo-sponsors').value = promo.sponsors || '';
  el('f-promo-employers').value = promo.employers || '';
  /* the college logo: no crop, shown as given */
  const prev = el('pt-college-prev'), inp = el('pt-college-logo'), rm = el('pt-college-rm');
  const show = url => { prev.innerHTML = url ? `<img src="${escapeHtml(url)}" alt="">` : '<span class="rp-img-ph">Logo</span>'; rm.style.display = url ? '' : 'none'; };
  PT.collegeFile = null; PT.clearCollege = false;
  show(isLogoUrl(c.college_logo) ? c.college_logo : '');
  inp.value = '';
  inp.onchange = () => {
    const f = inp.files && inp.files[0]; if(!f) return;
    if(!/^image\/(png|jpeg|webp)$/.test(f.type)){ inp.value = ''; toast('The college logo must be a PNG, JPEG or WebP image.', false); return; }
    if(f.size > 4 * 1024 * 1024){ inp.value = ''; toast('The college logo must be 4 MB or smaller.', false); return; }
    PT.collegeFile = f; PT.clearCollege = false; show(URL.createObjectURL(f)); markDirty();
  };
  rm.onclick = () => { PT.clearCollege = true; PT.collegeFile = null; inp.value = ''; show(''); markDirty(); };
  loadPeople(c);
  renderInvites(c);
}
/* ---- Members & Officers (Jacob, 2026-10-28) ----
   Name, Email Address, Role, Confirmed (Jacob, 2026-12-26: no Profile URL,
   no approval; a team member is listed as soon as the project saves). Each
   person carries an id; their email lives in club_emails under that id,
   never on the public club page. Confirmed and the approval status are set
   by the invite link and by Circuits.com, and the database keeps them. */
const PEOPLE = { emails: {} };
function newPersonId(){ return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function loadPeople(c){
  try{ PEOPLE.emails = await fetchClubEmails([c.slug]); }catch(e){ PEOPLE.emails = {}; }
  renderPeople('members', c.members, c.slug);
}
function peopleState(p){
  /* confirmed false is an invite still waiting on the person (2026-12-01) */
  /* Yes: they joined through the invite link. Invite sent: waiting on them.
     Otherwise you added them by name, which needs nothing more. */
  return p.confirmed ? '<span class="pp-pill pp-yes">Yes</span>'
    : p.confirmed === false && p.handle ? '<span class="pp-pill pp-no">Invite sent</span>'
    : '<span class="cell-muted">Added by you</span>';
}
function renderPeople(key, items, slug){
  const box = el('f-' + key); if(!box) return;
  const L = 'Team Member';   // Team Members only since 2026-11-27; officers are gone
  const list = (Array.isArray(items) ? items : []).filter(x => x && typeof x === 'object')
    .map(x => Object.assign({}, x, { saved: true, email: (x.id && PEOPLE.emails[slug + ':' + x.id]) || '' }));
  box.__list = list;
  const draw = () => {
    box.innerHTML = (list.length ? `<div class="pp-wrap"><table class="pp-table"><thead><tr><th>${L} Name</th><th>${L} Email Address</th><th>${L} Role</th><th>Confirmed</th><th><span class="sr-only">Remove</span></th></tr></thead><tbody>`
      + list.map((p, i) => `<tr>
        <td><input type="text" data-i="${i}" data-f="name" maxlength="120" value="${escapeHtml(p.name || '')}" placeholder="Jane Doe" aria-label="${L} name ${i + 1}" autocomplete="off"></td>
        <td><input type="email" data-i="${i}" data-f="email" maxlength="200" value="${escapeHtml(p.email || '')}" placeholder="jane@college.edu" aria-label="${L} email address ${i + 1}" autocomplete="off"></td>
        <td><input type="text" data-i="${i}" data-f="role" maxlength="80" value="${escapeHtml(p.role || '')}" placeholder="Firmware lead" aria-label="${L} role ${i + 1}" autocomplete="off"></td>
        <td class="pp-state">${peopleState(p)}</td>
        <td><button type="button" class="mini-btn" data-del="${i}">Remove</button></td></tr>`).join('') + '</tbody></table></div>'
      : `<p class="cb-empty">No ${L.toLowerCase()}s yet. Add one here, or send the ${L} Invite Link.</p>`)
      + `<button type="button" class="mini-btn green rp-add" data-add="1">+ Add ${L}</button>`;
    const n = el('fold-' + key + '-n'); if(n) n.textContent = list.length ? '\u00b7 ' + list.length : '\u00b7 none yet';
  };
  box.onclick = e => {
    if(e.target.closest('[data-add]')){ list.push({ id: newPersonId() }); draw(); markDirty(); const ins = box.querySelectorAll('input[data-f="name"]'); if(ins.length) ins[ins.length - 1].focus(); }
    const d = e.target.closest('[data-del]'); if(d){ list.splice(+d.dataset.del, 1); draw(); markDirty(); }
  };
  box.oninput = e => { const t = e.target; if(!t.dataset.f) return; list[+t.dataset.i][t.dataset.f] = t.value; markDirty(); };
  draw();
}
/* the lists as the owner left them, each with its id, ready to save */
function collectPeople(key){
  return ((el('f-' + key) && el('f-' + key).__list) || []).map(p => {
    if(!p.id) p.id = newPersonId();
    const out = { id: p.id, handle: cleanHandle(p.handle), name: String(p.name || '').trim(), role: String(p.role || '').trim().slice(0, 80), email: String(p.email || '').trim() };
    return out;
  }).filter(p => p.handle || p.name || p.email);
}
function peopleProblem(list, L){
  for(const p of list){
    if(!p.name) return `every ${L} needs a ${L} Name.`;
    if(p.email && !isValidEmail(p.email)) return `"${p.email}" is not an email address.`;
  }
  return teamProblem(list);
}
/* Invite links (2026-10-05): one for members, one for officers. Whoever signs
   up through one is added to the club when their email is confirmed. Reset
   makes a fresh link and the old one stops working. */
async function renderInvites(c){
  /* Team Members only (2026-11-27): the officer link and box are gone */
  for(const [role, label, what, hostId] of [['member', 'Team Members', 'added to the Team Members list, Confirmed', 'pt-club-invites']]){
    const host = el(hostId); if(!host) continue;
    host.innerHTML = '<p class="pf-note">Preparing your invite link…</p>';
    const r = await clubInviteLink(c.slug, role);
    const rows = [];
    rows.push(`<div class="inv-row" data-role="${role}">
        <div class="inv-text"><b>${label}</b><span>Whoever signs up through this link is ${what}.</span></div>
        <div class="inv-link"><input type="text" readonly value="${r.error ? '' : escapeHtml(r.url)}" aria-label="${label} invite link" ${r.error ? `placeholder="${escapeHtml(r.error)}"` : ''}>
          <button type="button" class="btn btn-primary inv-copy" ${r.error ? 'disabled' : ''}>Copy link</button>
          <button type="button" class="mini-btn inv-reset" ${r.error ? 'disabled' : ''}>Reset</button></div>
      </div>`);
    host.innerHTML = rows.join('');
    host.querySelectorAll('.inv-copy').forEach(b => b.addEventListener('click', async () => {
      const inp = b.parentElement.querySelector('input');
      try{ await navigator.clipboard.writeText(inp.value); b.textContent = 'Copied'; }
      catch(e){ inp.select(); b.textContent = 'Press Ctrl C'; }
      setTimeout(() => { b.textContent = 'Copy link'; }, 2000);
    }));
    host.querySelectorAll('.inv-reset').forEach(b => b.addEventListener('click', async () => {
      const row = b.closest('.inv-row');
      if(!confirm('Reset this link? The old one stops working and anyone you already sent it to will need the new one.')) return;
      const err = await revokeClubInvite(c.slug, row.dataset.role);
      if(err){ toast(err, false); return; }
      renderInvites(c);
    }));
  }
}
/* Create club page: a second page for this account (Jacob, 2026-10-05). The
   database makes the row and the ownership; the picker then carries both. */
let ncTimer = null;
function wireClubCreate(){
  const btn = el('nc-create'); if(!btn || btn.__wired) return; btn.__wired = true;
  const hIn = el('nc-handle'), msg = el('nc-handle-msg');
  hIn.addEventListener('input', () => {
    hIn.value = hIn.value.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    clearTimeout(ncTimer); msg.textContent = hIn.value ? 'Checking…' : ''; msg.style.color = '';
    if(!hIn.value) return;
    ncTimer = setTimeout(async () => {
      const asked = hIn.value;
      const why = await handleAvailable(asked, null, null);
      if(hIn.value !== asked) return;
      msg.textContent = why || ('circuits.com/' + asked + ' is available.');
      msg.style.color = why ? '#b3261e' : '#3f6300';
    }, 400);
  });
  /* a name suggests an address */
  el('nc-name').addEventListener('input', () => {
    if(hIn.dataset.touched) return;
    hIn.value = el('nc-name').value.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
    hIn.dispatchEvent(new Event('input'));
  });
  hIn.addEventListener('keydown', () => { hIn.dataset.touched = '1'; });
  btn.addEventListener('click', async () => {
    const say = (t, bad) => { const m = el('nc-msg'); m.textContent = t; m.classList.toggle('bad', !!bad); };
    const name = val('nc-name'), handle = val('nc-handle'), college = val('nc-college');
    if(!name){ say('The club needs a name.', true); el('nc-name').focus(); return; }
    if(!college){ say('Which college or university is the club at?', true); el('nc-college').focus(); return; }
    if(!handle){ say('Pick the club\'s address.', true); hIn.focus(); return; }
    btn.disabled = true; say('Creating…', false);
    const r = await createClubPage(handle, name, college);
    btn.disabled = false;
    if(r.error){ say(r.error, true); return; }
    say('Created. Opening the club\'s page settings…', false);
    PT.newProject = false; { const nb = el('pt-new-project'); if(nb) nb.textContent = '+ New project'; }
    await refreshPages(r.slug);
    activateTab('club');
    toast('Project page created at circuits.com/' + handle + '. Fill in the rest and press Save Project.', true);
  });
}
/* the picker learns a new page and the dashboard opens it */
/* The picker (Jacob, 2026-10-12): the top entry is the person, named by the
   Contact Name on their own profile; each club below it keeps the club name. */
function pickerLabel(c){
  return c.kind === 'club' ? (c.name || c.handle || c.slug) : (c.contact || (ME && ME.display_name) || c.name || c.slug);
}
function pickerOptions(cos){
  return (cos || []).map(c => `<option value="${escapeHtml(c.slug)}">${escapeHtml(pickerLabel(c))}${c.kind === 'club' ? ' (project)' : ' (profile)'}</option>`).join('');
}
async function refreshPages(openSlug){
  let cos = [];
  try{ cos = await myPages(); }catch(e){ cos = []; }
  PT.pages = cos;
  const picker = el('pt-company');
  if(picker){
    picker.innerHTML = pickerOptions(cos);
    el('pt-company-wrap').style.display = cos.length > 1 ? '' : 'none';
    if(openSlug) picker.value = openSlug;
  }
  if(openSlug) await loadCompany(openSlug);
}
/* an address as typed: with or without @ or circuits.com/, any case */
function cleanHandle(h){
  return String(h || '').trim().toLowerCase().replace(/^@/, '').replace(/^(https?:\/\/)?(www\.)?circuits\.com\//, '').replace(/\/+$/, '');
}
function cleanTeam(list){
  return (list || []).map(t => ({ handle: cleanHandle(t.handle), name: String(t.name || '').trim(), role: String(t.role || '').trim() }))
    .filter(t => t.handle || t.name);
}
function teamProblem(list){
  for(const t of list) if(t.handle && !/^[a-z0-9]([a-z0-9_-]*[a-z0-9])?$/.test(t.handle)) return `"${t.handle}" is not a Circuits.com address. Use the part after circuits.com/.`;
  return '';
}

/* Live availability check on the vanity handle. Debounced so typing does not
   hammer the database; the unique index is what actually enforces it. */
let handleTimer = null;
function wireHandleCheck(){
  const input = el('f-handle');
  if(!input || input.__wired) return;
  input.__wired = true;
  input.addEventListener('input', () => {
    input.value = input.value.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const msg = el('handle-msg');
    clearTimeout(handleTimer);
    if(input.value === (PT.co.handle || '')){ msg.textContent = ''; return; }
    msg.textContent = 'Checking…'; msg.style.color = '';
    handleTimer = setTimeout(async () => {
      const asked = input.value;
      const why = await handleAvailable(asked, PT.slug, PT.user && PT.user.id);
      if(input.value !== asked) return;   // a slow answer for an earlier value
      msg.textContent = why || ('circuits.com/' + input.value + ' is available.');
      msg.style.color = why ? '#b3261e' : '#3f6300';
    }, 400);
  });
}

/* One generic list editor covers certifications, team and gallery, per
   keyword listing since 2026-09-02 (key is e.g. "certs-<listing id>").
   A field marked 'img' gets a real file upload, asking a supplier for an
   "image URL" is asking them to go and host a file somewhere first, which is
   why the gallery and team photos were unusable. */
function renderRepeater(key, items, fields, labels, types){
  const list = Array.isArray(items) ? items.slice() : [];
  const box = el('f-' + key);
  const kind = f => (types || [])[fields.indexOf(f)] || 'text';

  function cell(it, i, f, label){
    if(kind(f) !== 'img'){
      return `<div class="auth-field"><label>${label}</label>
        <input data-k="${key}" data-i="${i}" data-f="${f}" type="text" value="${escapeHtml(it[f] || '')}"></div>`;
    }
    return `<div class="auth-field"><label>${label}</label>
      <div class="rp-img">
        ${isLogoUrl(it[f]) ? `<img src="${escapeHtml(it[f])}" alt="">` : '<span class="rp-img-ph">None</span>'}
        <input type="file" accept="image/png,image/jpeg,image/webp" data-i="${i}" data-f="${f}" data-upload>
        ${isLogoUrl(it[f]) ? `<button type="button" class="mini-btn" data-clear="${i}" data-cf="${f}">Clear</button>` : ''}
      </div></div>`;
  }

  function draw(){
    box.innerHTML = list.map((it, i) =>
      `<div class="pt-item"><div class="pt-row">${fields.map((f, j) => cell(it, i, f, labels[j])).join('')}</div>
       <button type="button" class="mini-btn rp-add" data-del="${i}">Remove</button></div>`
    ).join('') + `<button type="button" class="mini-btn green rp-add" data-add="1">+ Add</button>`;
    /* the fold's summary line says what is inside without opening it */
    const n = el('fold-' + key + '-n');
    if(n) n.textContent = list.length ? '· ' + list.length : '· none yet';
  }

  box.onclick = e => {
    const add = e.target.closest('[data-add]'),
          del = e.target.closest('[data-del]'),
          clr = e.target.closest('[data-clear]');
    if(add){ list.push({}); draw(); }
    if(del){ list.splice(+del.dataset.del, 1); draw(); }
    if(clr){ list[+clr.dataset.clear][clr.dataset.cf] = ''; draw(); }
  };
  box.oninput = e => {
    const t = e.target;
    if(!t.dataset.f || t.type === 'file') return;
    list[+t.dataset.i][t.dataset.f] = t.value;
  };
  box.onchange = async e => {
    const inp = e.target.closest('[data-upload]');
    if(!inp || !inp.files || !inp.files[0]) return;
    const i = +inp.dataset.i, f = inp.dataset.f;
    const holder = inp.closest('.rp-img');
    holder.classList.add('busy');
    const url = await uploadImage(inp.files[0]);
    holder.classList.remove('busy');
    if(!url){ toast('That image could not be uploaded. Try a smaller PNG or JPEG.', false); return; }
    list[i][f] = url;
    draw();
  };
  box.__list = list;
  draw();
}

/* Validation the listing showcase shares with the old company one: every
   optional field still has a shape when filled in (Jacob, 2026-08-20). */
function showcaseProblem(certs, team){
  for(const m of team){
    if((m.email || '').trim() && !isValidEmail(m.email)) return `Team member "${m.name || m.email}" has an invalid email address.`;
  }
  for(const c of certs){
    if((c.year || '').trim() && !isValidYear(c.year)) return `Certification "${c.name || '(unnamed)'}" needs a 4-digit year.`;
  }
  return null;
}

async function saveProfile(){
  const btns = [...document.querySelectorAll('.pt-save, .pt-save-club')];
  const btn = { set disabled(v){ btns.forEach(b => b.disabled = v); } }; // every tab's Save moves together
  btn.disabled = true;
  /* The address is optional on save. It used to abort the whole save when the
     field was empty or invalid, which silently threw away every other edit, change your contact person with a blank address and nothing persisted. */
  const wantHandle = val('f-handle');
  const handleChanged = wantHandle !== (PT.co.handle || '');
  const fresh = !PT.slug;   // no rows yet: this save creates the profile and its company row
  if(fresh && !wantHandle){ btn.disabled = false; saveNote('Pick your Circuits.com address first.', false); el('f-handle').focus(); return; }
  if(!val('f-name')){ btn.disabled = false; saveNote('Not saved: a name is needed. Yours, or your company\'s.', false); el('f-name').focus(); return; }
  /* The contact person and the public email are what every listing shows in
     its Contact and Email columns, and what the public page shows under
     Contact (Jacob, 2026-09-03: "required ... to populate both the listing and
     profile"). register_company seeds the email from the account but never a
     contact, which is how companies ended up listed with no one to call. */
  const clubPage = PT.co && PT.co.kind === 'club';
  /* a project page has no contact person or public email (2026-12-01) */
  if(!clubPage && !val('f-contact')){ btn.disabled = false; saveNote('Not saved: a contact person is needed. It is who buyers see on your listings.', false); el('f-contact').focus(); return; }
  if(!clubPage && !val('f-email')){ btn.disabled = false; saveNote('Not saved: a public email is needed. It is how buyers reach you from your listings.', false); el('f-email').focus(); return; }
  if(clubPage){ const pp = pjProblem(); if(pp){ btn.disabled = false; saveNote('Not saved: ' + pp, false); return; } }
  if(handleChanged && wantHandle){
    const why = await handleAvailable(wantHandle, PT.slug, PT.user && PT.user.id);
    if(why){ btn.disabled = false; saveNote('Address not saved: ' + why + ' Your other changes were not saved either. Fix the address or put the old one back.', false); return; }
  }
  const socials = {};
  SOCIAL_KEYS.forEach(([k]) => { const v = val('s-' + k); if(v) socials[k] = v; });
  /* every optional field still has a shape when filled in, nothing that is
     not an email/phone/website/year gets saved as one (Jacob, 2026-08-20) */
  let bad =
    (val('f-email')   && !isValidEmail(val('f-email')))     ? 'Public email is not a valid email address.' :
    (val('f-phone')   && !isValidPhone(val('f-phone')))     ? 'Phone needs to be a real phone number (at least 10 digits).' :
    (val('f-website') && !isValidWebsite(val('f-website'))) ? 'Website needs to be a web address (e.g. www.company.com).' :
    (val('f-founded') && !isValidYear(val('f-founded')))    ? 'Founded needs to be a 4-digit year (e.g. 1998).' : null;
  if(!bad) for(const [k, label] of SOCIAL_KEYS){
    const v = val('s-' + k);
    if(v && !isValidWebsite(v)){ bad = label + ' needs to be a link (https://…).'; break; }
  }
  if(bad){ btn.disabled = false; saveNote('Not saved: ' + bad, false); return; }

  const fields = {
    name: val('f-name') || PT.co.name,   // never let the company lose its name
    tagline: val('f-tagline') || null,
    description: val('f-desc') || null,
    website: val('f-website') || null,
    phone: val('f-phone') || null,
    email: val('f-email') || null,
    contact: val('f-contact') || null,
    address: val('f-address') || null,
    founded: val('f-founded') || null,
    employees: val('f-employees') || null,
    socials
  };
  /* Profile Title is off the form since 2026-12-01: the profile is headed by
     the company name; a page that chose its contact person earlier keeps that */
  /* College club: only saved as one when the box is ticked; the officers list
     is validated because a bad address would tag nobody */
  if(el('f-club')){
    if(clubOn()){
      fields.college_name = val('f-college') || null;
      const join = val('f-join');
      if(join && !isValidWebsite(join)){ btn.disabled = false; saveNote('Not saved: the Join Link does not look like a web address.', false); return; }
      fields.club_join_url = join ? (/^https?:\/\//i.test(join) ? join : 'https://' + join) : null;
      const other = val('f-other-link');
      if(other && !isValidWebsite(other)){ btn.disabled = false; saveNote('Not saved: the Other link does not look like a web address.', false); return; }
      fields.other_link = other ? (/^https?:\/\//i.test(other) ? other : 'https://' + other) : null;
      /* Alumni came off the form (2026-11-23 list); an old alumni pitch is kept
         in the row, just no longer shown. Sponsor the Project is new. */
      const prevPromo = PT.co && PT.co.club_promo && typeof PT.co.club_promo === 'object' ? PT.co.club_promo : {};
      fields.club_promo = { members: val('f-promo-members') || '', alumni: prevPromo.alumni || '', employers: val('f-promo-employers') || '', sponsors: val('f-promo-sponsors') || '' };
      /* Team Members only (2026-11-27): officers are gone, and the team
         list (companies.team) is no longer written */
      const members = collectPeople('members');
      const mp = peopleProblem(members, 'team member');
      if(mp){ btn.disabled = false; saveNote('Not saved: ' + mp, false); return; }
      /* emails stay private: off the public lists, into club_emails below */
      PT.peopleEmails = members.map(p => ({ person_id: p.id, email: p.email }));
      fields.members = members.map(({ email, ...p }) => p);
      if(PT.collegeFile){
        const url = await uploadLogo(PT.collegeFile);
        if(url) fields.college_logo = url;
        else { btn.disabled = false; saveNote('That college logo could not be uploaded. Try a smaller PNG or JPEG.', false); return; }
      } else if(PT.clearCollege){ fields.college_logo = null; }
    }
  }
  /* only touch the address when it actually changed and is non-empty, so a
     blank field can never wipe an existing circuits.com/<handle> */
  if(handleChanged && wantHandle) fields.handle = wantHandle;

  /* PT.logoFile is the square the company cropped, not the file it picked. */
  if(PT.logoFile){
    const url = await uploadImage(PT.logoFile);
    if(url) fields.logo = url;
    else { btn.disabled = false; saveNote('That logo could not be uploaded. Try a smaller PNG or JPEG.', false); return; }
  }
  else if(PT.clearLogo){ fields.logo = null; }
  if(PT.coverFile){
    const url = await uploadCover(PT.coverFile);
    if(url) fields.cover_url = url;
    else { btn.disabled = false; saveNote('That banner could not be uploaded. Try a smaller PNG or JPEG.', false); return; }
  }
  else if(PT.clearCover){ fields.cover_url = null; }

  if(fresh){
    /* first save: the profiles row (the address), then the company row that
       shares it, then the rest of the form lands on that row below */
    const e1 = await createMyProfile(wantHandle, fields.contact || fields.name);
    if(e1){ btn.disabled = false; saveNote('Could not create your profile: ' + e1, false); return; }
    const r = await registerCompany();
    if(r.error){ btn.disabled = false; saveNote('Could not create your profile: ' + r.error, false); return; }
    PT.slug = r.slug;
    delete fields.handle;
  }

  const err = await updateCompany(PT.slug, fields);
  if(err){ btn.disabled = false; toast('Could not save: ' + err, false); return; }
  /* a project page: its pictures, videos, documents and parts save with it */
  if(clubPage){
    const eb = await saveBuild(fields.name, fields.tagline);
    if(eb){ btn.disabled = false; saveNote('Saved the project, but not its pictures, videos, documents or parts: ' + eb, false); return; }
  }
  btn.disabled = false;
  /* team member emails (private, club_emails): saved with every project
     save. This waited on fields.team, which stopped being written when
     officers went (2026-11-27), so the emails were dropped on save. */
  if(clubPage && fields.members && PT.peopleEmails){
    const e3 = await saveClubEmails(PT.slug, PT.peopleEmails);
    if(e3){ saveNote('Saved, but the team member emails were not: ' + e3, false); return; }
  }
  /* the person behind the account shares the picture and the address, so
     recruiters and the public page agree. Their own name is the Contact
     Person, never the company name (Jacob, 2026-10-12: the Get Listed Name
     field pointed at Company). */
  /* a club page is the club's, not the person's: its name, contact, logo and
     address never land on the owner's own profile (2026-10-12) */
  const isClubPage = PT.co && PT.co.kind === 'club';
  if(!isClubPage){
    const mine = { display_name: fields.contact || (ME && ME.display_name) || fields.name };
    if('logo' in fields) mine.photo_url = fields.logo;
    if(fields.handle) mine.handle = fields.handle;
    const e2 = await updateMyProfile(mine);
    if(e2) console.warn('profile mirror', e2);
  }
  saveNote(fresh && !isClubPage ? 'Profile Saved. Your page is at circuits.com/' + wantHandle : isClubPage ? 'Project Saved' : 'Profile Saved', true, true);
  markClean();
  if(fresh){
    renderSeeking(await myProfile());
    await loadCompany(PT.slug);
    return;
  }
  PT.co = await fetchCompany(PT.slug);
  ME = (await myProfile()) || ME;
  el('pt-name').textContent = PT.co.name;
  renderHead();
  const opt = el('pt-company') && el('pt-company').querySelector(`option[value="${PT.slug}"]`);
  if(opt) opt.textContent = pickerLabel(PT.co) + (PT.co.kind === 'club' ? ' (project)' : '');
  renderProfileForm();
  renderRecruitingListings();   // Resumes Posted reads the refreshed profile
  markClean();
}

/* ---------- listings ---------- */
/* One numbered row per keyword (Jacob, 2026-09-03): the free listing itself,
   then which paid extras it carries and, for a locked position, which number.
   A row opens into the listing editor underneath it; buying the extras is the
   Upgrades tab's job, this table only reports. */
const TICK = '<span class="tick" aria-label="Yes">&#10003;</span>';
const DASH = '<span class="dash" aria-label="No">&ndash;</span>';

function listingStatusChip(l){
  if(l.status !== 'Approved') return `<span class="badge ${l.status === 'Pending' ? 'pending' : ''}">${escapeHtml(l.status)}</span>`;
  return `<span class="badge ${l.paused ? '' : 'live'}">${l.paused ? 'Inactive' : 'Active'}</span>`;
}

/* Club Keywords: what a club page has asked for and what is live in Search
   Clubs (Jacob, 2026-10-28). The keyword form is /join?club=<slug>. */
/* A project's keywords (2026-12-01): one list with each keyword's status,
   and + Add keywords, in place of the pending and live tables */
/* The ALVEXIS AI Challenge badge (Jacob, 2026-12-26): above a project's
   tabs, ask to join the showcase, see the request waiting, or leave it */
function renderProgram(){
  const host = el('pt-prog'); if(!host) return;
  const co = PT.co;
  if(!(co && co.kind === 'club')){ host.innerHTML = ''; return; }
  const p = PROGRAMS.alvexis;
  if(!p.live && !programPreview){ host.innerHTML = ''; programPreviewOk().then(ok => { if(ok) renderProgram(); }); return; }   // test mode
  const on = co.program === 'alvexis';
  host.innerHTML = `<label class="pt-prog pt-prog-check"><input type="checkbox" data-prog ${on ? 'checked' : ''}>
      <span>Join the <a href="${p.list}" target="_blank" rel="noopener">${escapeHtml(p.showcase)}</a> and get the <span class="prog-badge">${escapeHtml(p.badge)}</span> badge on Circuits.com Global Directory.
      ${on && !co.program_ok ? '<i class="cell-muted">Waiting for Circuits.com to check your project.</i>' : ''}</span></label>`;
  const b = host.querySelector('[data-prog]');
  b.onchange = async () => {
    b.disabled = true;
    const program = b.checked ? 'alvexis' : null;
    const err = await requestProgram(co.slug, program);
    if(err){ b.disabled = false; b.checked = !b.checked; if(typeof toast === 'function') toast(err); return; }
    co.program = program; co.program_ok = false; renderProgram();
  };
}
function renderClubKeywords(){
  const host = el('pt-club-kw'); if(!host) return;
  if(!(PT.co && PT.co.kind === 'club')){ host.innerHTML = ''; return; }
  const n = capHeld(PT.listings);
  const status = l => l.status === 'Approved' ? (l.paused ? '<span class="badge">Paused</span>' : '<span class="badge live">Live</span>')
    : l.status === 'Pending' ? '<span class="badge pending">In review</span>' : `<span class="badge">${escapeHtml(l.status || '')}</span>`;
  host.innerHTML = `<section class="cb-card pt-ckw-box">
      <div class="pt-lsec-head"><div><h3 class="cb-h" style="margin:0">Keywords <span class="pf-note">${n} of 10 free</span></h3>
        <p class="pt-lsec-sub">How people find this project on Global Projects.</p></div>
        ${addButton('+ Add keywords', '/join?club=' + encodeURIComponent(PT.co.slug), n, 'keywords')}</div>
      ${PT.listings.length ? `<ul class="pt-ckw-list">${PT.listings.map(l => `<li><b>${l.status === 'Approved'
          ? `<a href="/clubs?q=${encodeURIComponent(l.keyword || '')}" target="_blank" rel="noopener">${escapeHtml(l.keyword || '')}</a>` : escapeHtml(l.keyword || '')}</b>${status(l)}</li>`).join('')}</ul>`
        : '<p class="pf-note pt-ckw-empty" style="margin:0">No keywords yet. Add up to 10, free; each goes live once Circuits.com approves it.</p>'}
    </section>`;
}

/* A part number is a listing written as one code with letters and digits
   ("STM32F103C8T6", "KYN28-12"); everything else is a keyword. Both are the
   same listing in the database until a parts inventory exists, so this only
   decides which section of Listings it shows in (2026-12-01). */
function isPartNumber(k){
  const t = String(k || '').trim();
  return t.length >= 5 && !/\s/.test(t) && /\d/.test(t) && /[A-Za-z]/.test(t) && /^[A-Za-z0-9][A-Za-z0-9\-\/.#+]*$/.test(t);
}
function listingRows(list){
  return list.map((l, i) => { const open = PT.editing === l.id; const extras = [
      l.badge ? `<span class="lb" style="${badgeStyle(l.badge.color)}">${escapeHtml(l.badge.text)}</span>` : '',
      l.locked_position ? `<b class="pt-pos">Locked #${escapeHtml(String(l.locked_position))}</b>` : '',
      l.banner ? '<span class="pt-extra">Sponsor Banner</span>' : ''].filter(Boolean).join(' ');
    return `
    <tr class="pt-krow ${open ? 'is-open' : ''}">
      <td class="rank" data-label="#">${i + 1}</td>
      <td data-label="Listing"><button type="button" class="pt-chevron" data-open="${l.id}" aria-expanded="${open}" aria-label="${open ? 'Close' : 'Open'} ${escapeHtml(l.keyword || '')}">${open ? '&#9662;' : '&#9656;'}</button>
        <b>${escapeHtml(l.keyword || '(no keyword)')}</b>${l.status === 'Approved' ? '' : ' ' + listingStatusChip(l)}</td>
      <td data-label="Upgrades" class="${extras ? '' : 'is-empty'}">${extras || DASH}</td>
      <td class="pt-acts-cell"><div class="row-actions">
        ${l.status === 'Approved' ? `<label class="switch pt-list-sw"><input type="checkbox" data-live="${l.id}" ${l.paused ? '' : 'checked'}><span class="knob" aria-hidden="true"></span><span class="sw-text">${l.paused ? 'Paused' : 'Live'}</span></label>` : ''}
        ${l.status === 'Approved' && !l.is_part ? `<button type="button" class="mini-btn pt-up-link" data-go-tab="upgrades">Upgrade</button>` : ''}
        <button class="mini-btn" data-edit="${l.id}">${open ? 'Close' : 'Edit'}</button>
      </div></td>
    </tr>
    ${open ? `<tr class="pt-editor-row"><td colspan="4">${listingEditor(l)}</td></tr>` : ''}`; }).join('');
}
/* Listings (dashboard simplification, 2026-12-01): one section per platform,
   each with its own add button and table: Keywords on the Listings tab,
   Parts Keywords on the Parts tab (2026-12-13) */
/* the free caps (Jacob, 2026-12-18): 10 of each, live and waiting together;
   at the cap the add button leads to the Upgrades tab instead */
const FREE_CAP = 10;
const capHeld = list => list.filter(l => l.status === 'Approved' || l.status === 'Pending').length;
function addButton(label, href, held, what){
  return held >= FREE_CAP
    ? `<a class="btn btn-primary" href="/portal#upgrades" data-go-tab="upgrades" title="All ${FREE_CAP} free ${what} are in use">Get more ${what}</a>`
    : `<a class="btn btn-primary" href="${href}">${label}</a>`;
}
function listingSection(title, sub, addLabel, list, empty, addHref){
  const what = title === 'Parts Keywords' ? 'parts' : 'keywords';
  const head = `<div class="pt-lsec-head"><div><h3 class="pt-lsec-h">${title} <span class="pf-note">${capHeld(list)} of ${FREE_CAP} free</span></h3><p class="pt-lsec-sub">${sub}</p></div>
      ${addButton(addLabel, addHref || '/join', capHeld(list), what)}</div>`;
  const body = list.length ? `<div class="table-wrap"><table class="listings-table pt-ktable pt-ltable">
      <thead><tr><th class="rank">#</th><th>${title === 'Parts Keywords' ? 'Part number' : 'Keyword'}</th><th>Upgrades</th><th></th></tr></thead>
      <tbody>${listingRows(list)}</tbody></table></div>`
    : `<p class="pf-note pt-lsec-empty">${empty}</p>`;
  return `<section class="pt-lsec">${head}${body}</section>`;
}
/* the dashboard head (2026-12-01): logo, name, address and what is live */
/* Team invites (2026-12-01): a project that added this person waits for them
   to Accept or Decline, here at the top of every tab of their own dashboard */
async function renderTeamInvites(){
  const host = el('pt-invites'); if(!host) return;
  const list = await fetchTeamInvites();
  host.hidden = !list.length;
  host.innerHTML = list.map(c => `<div class="pt-invite">
      <span class="pt-invite-logo" aria-hidden="true">${isLogoUrl(c.logo) ? `<img src="${escapeHtml(c.logo)}" alt="">` : escapeHtml((c.name || 'P').slice(0, 1).toUpperCase())}</span>
      <div class="pt-invite-t"><b>${escapeHtml(c.name)}</b> invited you to its team.
        <a href="${escapeHtml(profileUrl(c.handle) || '#')}" target="_blank" rel="noopener">See the project</a></div>
      <div class="pt-invite-b"><button type="button" class="btn btn-primary btn-sm" data-invite-yes="${escapeHtml(c.slug)}">Accept</button>
        <button type="button" class="btn btn-outline btn-sm" data-invite-no="${escapeHtml(c.slug)}">Decline</button></div>
    </div>`).join('');
  host.onclick = async e => {
    const y = e.target.closest('[data-invite-yes]'), n = e.target.closest('[data-invite-no]');
    const b = y || n; if(!b) return;
    b.disabled = true;
    const err = await respondTeamInvite(b.dataset.inviteYes || b.dataset.inviteNo, !!y);
    if(err){ b.disabled = false; toast(err, false); return; }
    toast(y ? 'You joined the team. It shows on your profile once Circuits.com approves it.' : 'Invite declined.', true);
    renderTeamInvites();
  };
}
function renderHead(){
  const co = PT.co || {}, club = co.kind === 'club';
  const logo = el('pt-head-logo');
  if(logo) logo.innerHTML = isLogoUrl(co.logo) ? `<img src="${escapeHtml(co.logo)}" alt="">` : `<span>${escapeHtml(((co.name || (PT.user && PT.user.email) || '?').trim()[0] || '?').toUpperCase())}</span>`;
  const kind = el('pt-head-kind'); if(kind) kind.textContent = club ? 'Dashboard \u00b7 Project' : 'Dashboard';
  const view = el('pt-view');
  if(view){ const t = [...view.childNodes].reverse().find(n => n.nodeType === 3 && n.textContent.trim()); if(t) t.textContent = club ? 'View project page' : 'View public profile'; }
  const addr = el('pt-head-addr');
  if(addr){ addr.hidden = !co.handle; if(co.handle){ addr.href = profileUrl(co.handle) || '#'; addr.textContent = 'circuits.com/' + co.handle; } }
  /* the Admin head shows who is signed in, like the dashboard's (2026-12-21) */
  const al = el('adm-head-logo'); if(al && logo) al.innerHTML = logo.innerHTML;
  const an = el('adm-head-name'); if(an && co.name) an.textContent = co.name;
  const aa = el('adm-head-addr'); if(aa && addr){ aa.hidden = addr.hidden; aa.href = addr.href; aa.textContent = addr.textContent; }
  const stats = el('pt-head-stats'); if(!stats) return;
  const ls = PT.listings || [];
  const live = ls.filter(l => l.status === 'Approved' && !l.paused).length, wait = ls.filter(l => l.status === 'Pending').length;
  const projects = (PT.pages || []).filter(p => p.kind === 'club').length;
  const team = club && Array.isArray(co.members) ? co.members.length : 0;
  const chip = (n, label, cls) => `<span class="dash-stat ${cls || ''}"><b>${n}</b> ${label}</span>`;
  stats.innerHTML = [
    chip(live, club ? (live === 1 ? 'live keyword' : 'live keywords') : (live === 1 ? 'live listing' : 'live listings'), live ? 'is-live' : ''),
    wait ? chip(wait, 'in review', 'is-wait') : '',
    club ? chip(team, team === 1 ? 'team member' : 'team members') : chip(projects, projects === 1 ? 'project' : 'projects')
  ].join('');
}
function renderListings(){
  renderClubKeywords();
  renderProgram();
  renderHead();
  const root = el('pt-listings'); if(!root) return;
  if(PT.listingsFailed){
    root.innerHTML = `<div class="pt-empty"><b>Could not load your listings</b><p>The connection dropped. <a href="/portal#listings">Reload to try again.</a></p></div>`;
  } else {
    /* Parts is its own platform (Jacob, 2026-12-13): a row is a Parts
       Keyword when the database says so (is_part), shown on the Parts tab
       and the Global Parts Directory; everything else is a Directory keyword */
    const parts = PT.listings.filter(l => l.is_part), kws = PT.listings.filter(l => !l.is_part);
    root.innerHTML =
      listingSection('Keywords', 'The services and products you are found for in the Directory. Up to 10 free Circuits-Keywords&trade;.', '+ Add keywords', kws,
        'No keywords yet. Add up to 10 free Circuits-Keywords&trade;; once Circuits.com approves one, it appears here.', '/join');
    const proot = el('pt-parts');
    if(proot) proot.innerHTML = listingSection('Parts Keywords', 'The part numbers you stock or make, listed on the <a href="/parts" target="_blank" rel="noopener">Global Parts Directory</a>. Up to 10 free.', '+ Add parts', parts,
        'No parts yet. Add up to 10 part numbers for free; once Circuits.com approves one, it appears here and on the Global Parts Directory.', '/join?parts=1');
    wireListings(proot);
  }
  wireListings(root);
}

/* Projects (2026-12-01, a tab of their own again 2026-12-07): each project
   page this account runs is a row; Edit project shows it as one page (details,
   keywords, team, showcase) with Back to Projects. + New project opens the
   create form in place. */
function renderProjectList(){
  const host = el('pt-projects-list'); if(!host) return;
  const mine = (PT.pages || []).filter(p => p.kind === 'club');
  /* my_pages has no published column: read it once, then draw again (2026-12-30) */
  if(sb && mine.length && mine.some(p => p.published === undefined)){
    sb.from('companies').select('slug, published').in('slug', mine.map(p => p.slug)).then(({ data }) => {
      (data || []).forEach(r => { const p = mine.find(x => x.slug === r.slug); if(p) p.published = r.published; });
      mine.forEach(p => { if(p.published === undefined) p.published = true; });
      renderProjectList();
    });
  }
  host.innerHTML = mine.length ? `<div class="table-wrap"><table class="listings-table pt-ktable pt-ltable">
      <thead><tr><th class="rank">#</th><th>Project</th><th>Address</th><th></th></tr></thead>
      <tbody>${mine.map((p, i) => `<tr>
        <td class="rank" data-label="#">${i + 1}</td>
        <td data-label="Project"><b>${escapeHtml(p.name || p.handle || p.slug)}</b></td>
        <td data-label="Address" class="cell-muted">${p.handle ? 'circuits.com/' + escapeHtml(p.handle) : ''}</td>
        <td class="pt-acts-cell"><div class="row-actions">
          <label class="switch pt-list-sw"><input type="checkbox" data-proj-live="${escapeHtml(p.slug)}" ${p.published === false ? '' : 'checked'}><span class="knob" aria-hidden="true"></span><span class="sw-text">${p.published === false ? 'Paused' : 'Live'}</span></label>
          ${p.handle ? `<a class="mini-btn" href="${escapeHtml(profileUrl(p.handle))}" target="_blank" rel="noopener">View page</a>` : ''}
          <button type="button" class="mini-btn pt-up-link" data-open-project="${escapeHtml(p.slug)}">Edit project</button>
          <button type="button" class="mini-btn danger" data-del-project="${escapeHtml(p.slug)}">Delete</button>
        </div></td></tr>`).join('')}</tbody></table></div>`
    : `<p class="pf-note pt-lsec-empty">No projects yet. A project gets its own page at circuits.com/its-name, listed on Global Projects, with its own keywords and team members.</p>`;
}
function ownPageSlug(){
  const own = (PT.pages || []).find(p => p.kind !== 'club');
  return own ? own.slug : null;
}
async function openPage(slug, tab){
  if(!slug || slug === PT.slug){ if(tab) activateTab(tab); return; }
  const picker0 = el('pt-company');
  if(PT_DIRTY && !confirm('You have unsaved changes. Leave this page and lose them?')){ if(picker0) picker0.value = PT.slug; return; }
  markClean();
  const picker = el('pt-company'); if(picker) picker.value = slug;
  await loadCompany(slug);
  if(tab) activateTab(tab);
  window.scrollTo(0, 0);
}
function wireProjectsUi(){
  if(wireProjectsUi.done) return; wireProjectsUi.done = true;
  /* the create form lives under + New project on the Projects tab */
  const host = el('pt-proj-new-host'), form = el('pt-club-create');
  if(host && form) host.appendChild(form);
  const nb = el('pt-new-project');
  if(nb) nb.addEventListener('click', () => {
    PT.newProject = !PT.newProject;
    if(form) form.hidden = !PT.newProject;
    nb.textContent = PT.newProject ? 'Close' : '+ New project';
    if(PT.newProject && el('nc-name')) el('nc-name').focus();
  });
  const list = el('pt-projects-list');
  if(list) list.addEventListener('click', async e => {
    const d = e.target.closest('[data-del-project]');
    if(d){
      const p = (PT.pages || []).find(x => x.slug === d.dataset.delProject); if(!p) return;
      if(!confirm('Are you sure you want to delete this project? Its page, keywords and team list are removed for good.')) return;
      const typed = prompt('Type the name of the project to delete it:\n\n' + p.name);
      if(typed === null) return;
      if(typed.trim().toLowerCase() !== String(p.name || '').trim().toLowerCase()){ toast('The name did not match, so nothing was deleted.'); return; }
      d.disabled = true;
      const err = await deleteOwnProject(p.slug, typed);
      if(err){ d.disabled = false; toast(err); return; }
      PT.pages = PT.pages.filter(x => x.slug !== p.slug);
      renderProjectList(); toast(p.name + ' was deleted.');
      return;
    }
    const b = e.target.closest('[data-open-project]'); if(!b) return;
    openPage(b.dataset.openProject, 'club');
  });
  if(list) list.addEventListener('change', async e => {
    const sw = e.target.closest('[data-proj-live]'); if(!sw) return;
    sw.disabled = true;
    const err = await setCompanyPublished(sw.dataset.projLive, sw.checked);
    sw.disabled = false;
    if(err){ sw.checked = !sw.checked; toast(err); return; }
    const p = (PT.pages || []).find(x => x.slug === sw.dataset.projLive); if(p) p.published = sw.checked;
    renderProjectList(); toast(sw.checked ? 'The project is live again.' : 'The project is paused: hidden from Global Projects until you switch it back on.');
  });
  const back = el('pt-proj-back-btn');
  if(back) back.addEventListener('click', () => openPage(ownPageSlug(), 'projects'));
  const strip = el('pt-proj-tabs');
  if(strip) strip.addEventListener('click', e => { const b = e.target.closest('[data-ptab]'); if(b) showProjectTab(b.dataset.ptab); });
}
/* project tabs (2026-12-01): Details, Pictures & videos, Parts, Keywords,
   Team members; CSS shows the part named by body[data-ptab] */
function showProjectTab(name){
  document.body.dataset.ptab = name;
  document.querySelectorAll('#pt-proj-tabs [data-ptab]').forEach(b => { const on = b.dataset.ptab === name; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
}

/* Share your profile (2026-12-01): the link and a QR code, all that was used of
   the Branding tab. */
function renderShare(){
  const host = el('pt-share'); if(!host) return;
  const h = PT.co && PT.co.handle;
  if(!h || PT.co.kind === 'club'){ host.innerHTML = ''; return; }
  const url = 'https://circuits.com/' + h;
  host.innerHTML = `<section class="pt-share">
      <div class="pt-share-qr" role="img" aria-label="QR code for circuits.com/${escapeHtml(h)}">${qrSvg(url)}</div>
      <div class="pt-share-txt"><b>Share your profile</b><span>circuits.com/${escapeHtml(h)}</span></div>
      <div class="pt-share-btns"><button type="button" class="btn btn-outline" id="pt-share-copy">Copy link</button>
        <button type="button" class="btn btn-outline" id="pt-share-qr">Download QR</button></div>
    </section>`;
  el('pt-share-copy').onclick = async () => {
    try{ await navigator.clipboard.writeText(url); toast('Link copied: ' + url, true); }
    catch(e){ toast('Copy this link: ' + url, true); }
  };
  el('pt-share-qr').onclick = () => {
    const svg = host.querySelector('.pt-share-qr svg'); if(!svg) return;
    const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'circuits-' + h + '-qr.svg';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}

/* Resumes Posted (Jacob, 2026-09-14): the person's own listing on Your
   Listings, the same card shape as a posted job: what is live, Edit (opens
   the Post Free Resume form), New Jobs (open roles under your keywords) and
   the Live / Paused switch. */
function renderRecruitingListings(){
  const seek = el('pt-list-seeking');
  if(!seek) return;
  const me = ME || {};
  const rows = kwList();
  const has = !!(me.title || me.years != null || rows.length);
  const st = !me.talent_listed ? null
    : me.talent_status === 'Approved' ? { text: 'Live until paused', cls: 'live' }
    : me.talent_status === 'Denied' ? { text: 'Not approved', cls: '' }
    : { text: 'Awaiting approval by Circuits.com', cls: 'pending' };
  seek.innerHTML = `<h3 class="pt-sub-h cb-h"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/><circle cx="12" cy="13" r="2"/><path d="M8.8 18a3.4 3.4 0 0 1 6.4 0"/></svg>Resumes Posted</h3>` + (has
    ? `<div class="pt-job" id="pt-resume-card">
      <div class="pt-job-head">
        <div><b>${escapeHtml(me.title || 'Circuits industry professional')}</b>${me.location ? ' <span class="cell-muted">' + escapeHtml(me.location) + '</span>' : ''}${me.years != null ? ' <span class="cell-muted">· ' + escapeHtml(String(me.years)) + ' yrs</span>' : ''}
          <div class="pf-note" style="margin:4px 0 0">${escapeHtml(rows.join(', ') || 'No keywords yet')}</div></div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${st ? `<span class="badge ${st.cls}">${escapeHtml(st.text)}</span>` : ''}
          <button type="button" class="mini-btn" data-go-form="pt-experience">Edit</button>
          <button type="button" class="mini-btn" data-new-jobs="1">New Jobs</button>
          <button type="button" class="mini-btn danger" data-del-resume="1">Delete</button>
          <label class="switch pt-job-sw"><input type="checkbox" data-resume-live="1" ${me.talent_listed ? 'checked' : ''}>
            <span class="knob" aria-hidden="true"></span><span class="sw-text">${me.talent_listed ? 'Live' : 'Paused'}</span></label></div>
      </div>
      <div class="pt-applicants" id="resume-jobs" style="display:none"></div>
    </div>`
    : `<div class="pt-empty pt-getlisted"><div><b>No resume posted yet</b><p>Fill in the position you want and the keywords a recruiter would search in the form above, and list yourself as open to work. Free.</p></div><button type="button" class="btn btn-primary btn-sm" data-go-form="pt-experience">Post Free Resume</button></div>`);
  seek.onclick = e => { const b = e.target.closest('[data-go-form]'); if(!b) return; activateTab('seeking'); const f = el(b.dataset.goForm); if(f){ gentleScroll(f, 'start'); const first = f.querySelector('input, textarea'); if(first) first.focus({ preventScroll: true }); } };
  if(!seek.__wired){
    seek.__wired = true;
    /* New Jobs: the open roles under your keywords, every keyword at once,
       each job once */
    seek.addEventListener('click', async e => {
      const b = e.target.closest('[data-new-jobs]'); if(!b) return;
      const panel = el('resume-jobs'); if(!panel) return;
      if(panel.style.display !== 'none'){ panel.style.display = 'none'; return; }
      panel.style.display = ''; panel.innerHTML = '<span class="pf-note"><span class="spin" aria-hidden="true"></span>Looking…</span>';
      const terms = kwList().slice(0, 10); if(!terms.length) terms.push('');
      const seen = new Set(), jobs = [];
      for(const k of terms){
        try{ for(const j of await jobSearch(k)){ if(!seen.has(j.id)){ seen.add(j.id); jobs.push(j); } } }catch(err){ /* one keyword failing must not hide the rest */ }
      }
      panel.innerHTML = jobs.length ? jobs.map(j => `<div class="pt-app">
          <b>${escapeHtml(j.title)}</b> <span class="cell-muted">${escapeHtml(j.company_name || '')}${j.location ? ', ' + escapeHtml(j.location) : ''}</span>
          · <a href="/jobs?q=${encodeURIComponent((j.keywords || [])[0] || '')}" target="_blank" rel="noopener">View on Job Board</a>
        </div>`).join('') : '<span class="pf-note">No open jobs under your keywords yet.</span>';
    });
    /* Delete: the resume posting comes off the board and the form is cleared;
       the account itself stays */
    seek.addEventListener('click', async e => {
      const b = e.target.closest('[data-del-resume]'); if(!b) return;
      if(!confirm('Delete your resume posting? It comes off the Talent Board and the Post A Resume form is cleared. Your account stays.')) return;
      b.disabled = true;
      const err = await updateMyProfile({ talent_listed: false, title: null, location: null, years: null, bio: null, credentials: [], contact_email: null });
      if(!err) await setTalentKeywords([], []);
      if(!err && ME.resume_path) await removeResume();
      b.disabled = false;
      if(err){ toast('Could not delete: ' + err, false); return; }
      try{ renderSeeking(await myProfile()); }catch(e2){ toast('Deleted, but the page could not refresh. Reload to see it.', false); return; }
      toast('Resume posting deleted.', true);
    });
    /* Live / Paused: the listing switch, the same as a job's */
    seek.addEventListener('change', async e => {
      const sw = e.target.closest('[data-resume-live]'); if(!sw) return;
      const on = sw.checked;
      if(on && !isValidPhone(ME.phone || '')){ sw.checked = false; toast('Add a phone number in the resume form first. It is shown to signed-in companies only.', false); return; }
      sw.disabled = true;
      const err = await updateMyProfile({ talent_listed: on });
      sw.disabled = false;
      if(err){ sw.checked = !on; toast(err, false); return; }
      ME.talent_listed = on;
      renderRecruit(); renderRecruitingListings();
    });
  }
}

/* ---------- upgrades ---------- */
/* Paid extras, their own tab (Jacob, 2026-09-03). One row per approved keyword,
   a switch per extra, priced monthly or yearly, and a Request button that sends
   everything switched on for that keyword in one go. Payment is recorded by
   Circuits.com staff, so a request is a message to them, not a checkout.
   ponytail: no Stripe until the volume justifies it. */
const UPGRADES = {
  badge:  { name: 'Trust Badge',              why: 'A short label in your color beside this keyword.', month: BADGE_FEE,  year: BADGE_FEE_YEAR,
            use: 'For a keyword where buyers compare several suppliers at once: a word like Authorized or Specialist beside your name says why to pick you before they read further.' },
  banner: { name: 'Exclusive Sponsor Banner', why: 'Your banner above every result for this keyword.', month: BANNER_FEE, year: BANNER_FEE_YEAR,
            use: 'For the keyword that brings you the most enquiries: your logo, pitch and contact details sit above every result, and there is only one sponsor per keyword.' },
  lock:   { name: 'Locked Position',          why: 'Pinned to a spot from #1 to #10 instead of rotating.', month: LOCK_FEE, year: LOCK_FEE_YEAR,
            use: 'For a crowded keyword: results shuffle on every search, so a locked spot means you are always at the number you chose, however many others are listed.' }
};
/* Monthly or yearly, one choice for the whole tab; yearly shows what it saves. */
let BILLING = 'month';
const price = (u, b) => b === 'year' ? `$${u.year}/yr` : `$${u.month}/mo`;
const saving = u => `save $${u.month * 12 - u.year} a year`;
/* the same figure with nothing spare, for sitting beside a price in a column
   heading where "/yr" has already said it is a year (Jacob, 2026-09-03) */
const savingShort = u => `save $${u.month * 12 - u.year}`;
/* a heading is the extra's name, its price on the billing currently chosen,
   and, on yearly, what choosing yearly saves on that one extra */
const helpHtml = u => `<span class="th-help" tabindex="0" role="note" aria-label="${escapeHtml(u.use)}">?<span class="th-tip">${escapeHtml(u.use)}</span></span>`;
const upHead = (label, u) => `<th>${label}${helpHtml(u)}<span class="th-price">${price(u, BILLING)}${BILLING === 'year' ? ` <span class="th-save">${savingShort(u)}</span>` : ''}</span></th>`;
const BADGE_WORDS = ['Authorized', 'Featured', 'Preferred', 'Specialist'];
/* The Trust Badge is the one upgrade with attributes: the label and the colour
   are chosen here, travel with the request, and staff approve exactly that. */
const BADGE_COLORS = [['#c9a227', 'Gold'], ['#b06c22', 'Bronze'], ['#5d6a7e', 'Steel']];
const LOCK_POSITIONS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

/* What each row currently has switched on, kept across re-renders so flipping
   one switch does not wipe the rest of the row. */
function pick(id){
  PT.picks = PT.picks || {};
  return (PT.picks[id] = PT.picks[id] || { badge: false, banner: false, lock: false, custom: false,
    badgeText: BADGE_WORDS[0], badgeColor: BADGE_COLORS[0][0], lockPos: LOCK_POSITIONS[0] });
}

function upgradeCell(l, k){
  const has = { badge: !!l.badge, banner: !!l.banner, lock: !!l.locked_position };
  const pending = (PT.upgrades || []).some(u => u.application_id === l.id && u.kind === k);
  if(has[k]) return `<span class="badge live">Active</span>${k === 'lock' ? ` <b class="pt-pos">#${escapeHtml(String(l.locked_position))}</b>` : ''}`;
  if(pending) return '<span class="badge pending">Requested</span>';
  const p = pick(l.id);
  const sw = `<label class="switch pt-up-sw"><input type="checkbox" data-up="${l.id}" data-kind="${k}" ${p[k] ? 'checked' : ''}><span class="knob" aria-hidden="true"></span></label>`;
  if(k === 'badge' && p.badge) return sw + `<span class="pt-up-opts">
    <select class="up-word" data-up-word="${l.id}" aria-label="Badge wording">${BADGE_WORDS.map(w => `<option ${!p.custom && w === p.badgeText ? 'selected' : ''}>${w}</option>`).join('')}<option value="" ${p.custom ? 'selected' : ''}>Custom</option></select>
    <input class="up-text" type="text" maxlength="18" placeholder="Your own label" aria-label="Custom badge label" data-up-text="${l.id}" value="${escapeHtml(p.custom ? p.badgeText : '')}" ${p.custom ? '' : 'hidden'}>
    <select class="up-color" data-up-color="${l.id}" aria-label="Badge color">${BADGE_COLORS.map(([hex, name]) => `<option value="${hex}" ${hex === p.badgeColor ? 'selected' : ''}>${name}</option>`).join('')}</select>
    <span class="lb" style="background:${escapeHtml(p.badgeColor)}">${escapeHtml(p.badgeText || 'Your label')}</span></span>`;
  if(k === 'lock' && p.lock) return sw + `<span class="pt-up-opts">
    <select class="up-pos" data-up-pos="${l.id}" aria-label="Locked position">${LOCK_POSITIONS.map(n => `<option ${n === p.lockPos ? 'selected' : ''}>#${n}</option>`).join('')}</select></span>`;
  return sw;
}

/* What a row is counted for: what is already on, what has been asked for, and
   what has just been switched on. Active and Requested are in the total from
   the start (Jacob, 2026-09-03), so the price is what the keyword costs, not
   only what was added in this sitting. */
function rowKinds(l){
  const p = pick(l.id);
  const has = { badge: !!l.badge, banner: !!l.banner, lock: !!l.locked_position };
  const pend = k => (PT.upgrades || []).some(u => u.application_id === l.id && u.kind === k);
  const on = Object.keys(UPGRADES).filter(k => has[k] || pend(k) || p[k]);
  const fresh = Object.keys(UPGRADES).filter(k => p[k] && !has[k] && !pend(k));
  return { on, fresh };
}
const rowTotal = (l, b) => rowKinds(l).on.reduce((t, k) => t + UPGRADES[k][b], 0);

function renderUpgrades(){
  /* upgrades are for Directory keywords; parts have none (2026-12-13) */
  const mineDir = (PT.listings || []).filter(l => !l.is_part);
  const live = mineDir.filter(l => l.status === 'Approved');
  const waiting = mineDir.length - live.length;

  /* what yearly would save on everything counted, shown whichever way the
     toggle is set, so the saving is visible before it is taken */
  const save = live.reduce((t, l) => t + rowTotal(l, 'month') * 12 - rowTotal(l, 'year'), 0);
  const saveEl = el('pt-billing-save');
  if(saveEl) saveEl.textContent = save > 0
    ? (BILLING === 'year' ? 'Yearly is saving you $' + save + ' a year' : 'Yearly would save you $' + save + ' a year')
    : 'Yearly works out cheaper: ' + saving(UPGRADES.banner) + ' on the banner alone';

  const rows = live.map((l, i) => { const t = rowTotal(l, BILLING), any = t > 0, fresh = rowKinds(l).fresh.length; return `
    <tr>
      <td class="rank" data-label="#">${i + 1}</td>
      <td data-label="Keyword"><b>${escapeHtml(l.keyword || '(no keyword)')}</b></td>
      <td data-label="Trust Badge">${upgradeCell(l, 'badge')}</td>
      <td data-label="Sponsor Banner">${upgradeCell(l, 'banner')}</td>
      <td data-label="Locked Position">${upgradeCell(l, 'lock')}</td>
      <td data-label="Price">${any ? `<b>${BILLING === 'year' ? '$' + t + '/yr' : '$' + t + '/mo'}</b>` : DASH}</td>
      <td class="row-actions" data-label=""><button class="mini-btn btn-upgrade-sm" data-req-row="${l.id}" ${fresh ? '' : 'disabled'}>Request</button></td>
    </tr>`; }).join('');

  /* more keywords is the first "upgrade" (Jacob, 2026-09-14): free, up to 10
     per request, with the banner and badge extras chosen at the same time */
  /* ...and the paid package beside it (Jacob, 2026-10-12: "Add buy more
     keywords package"). No price is set yet, so Request opens the contact
     form with the ask filled in and Circuits.com quotes by email. */
  const kwPack = `<div class="pt-kw-packs">
    <div class="pt-upsell pt-kw-pack">
      <div><b>Choose Your Free Directory Keywords</b>
        <p>Add up to 10 Circuits-Keywords&trade; per request, free.</p></div>
      <a class="btn btn-blue" href="/join">Add Keywords</a>
    </div>
    <div class="pt-upsell pt-kw-pack pt-kw-buy">
      <div><b>Buy More Keywords Package</b>
        <p>Need more than your free 10? Add a package of extra Circuits-Keywords&trade;. Circuits.com confirms the price by email before anything is billed.</p></div>
      <a class="btn btn-upgrade" href="/contact?topic=${encodeURIComponent('I would like to buy a More Keywords package for ' + ((PT.co && PT.co.name) || 'my profile') + ' (circuits.com/' + ((PT.co && PT.co.handle) || '') + '). Please send the price.')}">Request</a>
    </div>
  </div>`;
  el('pt-upgrades').innerHTML = kwPack + (live.length ? `<div class="table-wrap"><table class="listings-table pt-uptable">
      <thead><tr>
        <th class="rank">#</th><th>Keyword</th>
        ${upHead('Trust Badge', UPGRADES.badge)}
        ${upHead('Sponsor Banner', UPGRADES.banner)}
        ${upHead('Locked Position', UPGRADES.lock)}
        <th>Price</th><th></th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="pf-note pt-up-foot">Nothing is charged here. A request goes to Circuits.com, who confirm by email and take payment before switching it on.${BILLING === 'year' ? ' Yearly is billed once a year.' : ''}</p>`
   : `<div class="pt-empty"><b>No approved keywords to upgrade yet</b>
      <p>Upgrades attach to a keyword listing. Once Circuits.com approves one, it appears here with its extras.</p>
      <a class="btn btn-primary" href="/join" style="display:inline-block;margin-top:12px">Get Listed</a></div>`)
   + (waiting ? `<p class="pf-note">${waiting} keyword${waiting === 1 ? '' : 's'} still waiting on approval; upgrades open up once ${waiting === 1 ? 'it is' : 'they are'} live.</p>` : '');

  wireUpgrades();
}

function wireUpgrades(){
  const root = el('pt-upgrades');
  if(!root) return;

  root.onchange = e => {
    const sw = e.target.closest('[data-up]');
    if(sw){ pick(sw.dataset.up)[sw.dataset.kind] = sw.checked; renderUpgrades(); return; }
    const w = e.target.closest('[data-up-word]');
    if(w){ const p = pick(w.dataset.upWord); p.custom = w.value === ''; p.badgeText = p.custom ? '' : w.value; renderUpgrades(); return; }
    const c = e.target.closest('[data-up-color]');
    if(c){ pick(c.dataset.upColor).badgeColor = c.value; renderUpgrades(); return; }
    const pos = e.target.closest('[data-up-pos]');
    if(pos){ pick(pos.dataset.upPos).lockPos = pos.value.replace('#', ''); renderUpgrades(); return; }
  };

  /* the custom label types straight into the pick, without a re-render that
     would take the caret with it */
  root.oninput = e => {
    const t = e.target.closest('[data-up-text]');
    if(!t) return;
    const p = pick(t.dataset.upText);
    p.badgeText = t.value.trim();
    const pv = t.parentElement.querySelector('.lb');
    if(pv) pv.textContent = p.badgeText || 'Your label';
  };

  root.onclick = async e => {
    const req = e.target.closest('[data-req-row]');
    if(!req) return;
    const id = req.dataset.reqRow, p = pick(id);
    const l = (PT.listings || []).find(x => x.id === id);
    const kinds = l ? rowKinds(l).fresh : [];
    if(!kinds.length) return;
    if(p.badge && !p.badgeText){ toast('Type the label you want on your badge first.', false); return; }
    req.disabled = true; req.textContent = 'Sending…';
    const bill = BILLING === 'year' ? 'yearly' : 'monthly';
    for(const k of kinds){
      /* upgrade_requests has one free field, so the position rides in the note
         where staff read it; the badge has columns of its own */
      const note = k === 'lock' ? bill + ' · position #' + p.lockPos : bill;
      const badge = k === 'badge' ? { text: p.badgeText, color: p.badgeColor } : null;
      const err = await requestUpgrade(id, PT.slug, k, note, badge);
      if(err){ req.disabled = false; req.textContent = 'Request'; toast('Could not send that request: ' + err, false); return; }
    }
    PT.picks[id] = null;
    PT.upgrades = await myUpgradeRequests(PT.slug);
    renderUpgrades();
    toast('Requested. We will email you to confirm and take payment.', true);
  };

  document.querySelectorAll('#tab-upgrades [data-billing]').forEach(b => { b.onclick = () => {
    BILLING = b.dataset.billing;
    document.querySelectorAll('#tab-upgrades [data-billing]').forEach(x => {
      x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b ? 'true' : 'false');
    });
    renderUpgrades();
  }; });
}


/* What the listing looks like to a buyer, shown closed. Suppliers could not see
   their own description or documents from here at all, only the keyword and
   its status, so there was no way to notice a stale datasheet. */
function listingSummary(l){
  if(PT.editing === l.id) return '';
  const docs = Array.isArray(l.docs) ? l.docs : [];
  const n = (a, one, many) => Array.isArray(a) && a.length ? a.length + ' ' + (a.length === 1 ? one : many) : null;
  const bits = [docs.length ? docs.length + (docs.length === 1 ? ' document' : ' documents') : 'No documents',
    n(l.certifications, 'certification', 'certifications'), n(l.team, 'team member', 'team members'),
    n(l.gallery, 'photo', 'photos')].filter(Boolean);
  return `<div class="pt-listing-sum">
    <p>${l.description ? escapeHtml(l.description) : '<i>No description. Buyers see only your company name and contact information on this keyword.</i>'}</p>
    <span class="pf-note">${bits.join(' · ')}</span>
  </div>`;
}

function listingEditor(l){
  const docs = Array.isArray(l.docs) ? l.docs : [];
  /* Kept short on purpose (Jacob, 2026-09-03): description and documents side
     by side. The Certifications, Team and Gallery folds came off on
     2026-09-14 (Jacob); what a listing already carries still shows on the page. */
  return `<div class="pt-listing-edit">
    <div class="pt-edit-grid">
      <div>
        <label class="pt-lbl" for="ed-desc-${l.id}">Description <span class="pf-note" id="ed-count-${l.id}">${(l.description || '').length}/300</span></label>
        <textarea id="ed-desc-${l.id}" maxlength="300" rows="3"
          placeholder="What you supply under this keyword.">${escapeHtml(l.description || '')}</textarea>
      </div>
      <div>
        <label class="pt-lbl" for="ed-file-${l.id}">Documents</label>
        <div class="pt-docs" id="ed-docs-${l.id}">
          ${docs.map((d, i) => `<span class="pt-doc">
            <a href="${escapeHtml(safeUrl(d.url))}" target="_blank" rel="noopener nofollow ugc">${escapeHtml(d.name || 'Document')}</a>
            <button type="button" class="pt-doc-x" data-rmdoc="${l.id}" data-i="${i}" aria-label="Remove ${escapeHtml(d.name || 'document')}">×</button>
          </span>`).join('')}
        </div>
        <input type="file" id="ed-file-${l.id}" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg">
      </div>
    </div>
    <div class="pt-edit-actions">
      <button class="btn btn-primary" data-save="${l.id}">Save</button>
      <button class="mini-btn" data-cancel="1">Cancel</button>
    </div>
  </div>`;
}

function wireListings(root){
  if(!root) return;   // the Listings tab and the Parts tab share these handlers

  root.onclick = async e => {
    const edit = e.target.closest('[data-edit], [data-open]');
    if(edit){ const id = edit.dataset.edit || edit.dataset.open; PT.editing = (PT.editing === id) ? null : id; renderListings(); return; }

    if(e.target.closest('[data-cancel]')){ PT.editing = null; renderListings(); return; }

    const rm = e.target.closest('[data-rmdoc]');
    if(rm){
      const l = PT.listings.find(x => x.id === rm.dataset.rmdoc); if(!l) return;
      const docs = (Array.isArray(l.docs) ? l.docs : []).slice();
      docs.splice(+rm.dataset.i, 1);
      /* saved immediately: a removed datasheet that reappears because the
         supplier forgot to press Save is the wrong way round */
      const err = await updateMyListing(l.id, { docs });
      if(err){ toast('Could not remove that document: ' + err, false); return; }
      PT.listings = await fetchMyListings(PT.slug);
      renderListings();
      toast('Document removed.', true);
      return;
    }

    const save = e.target.closest('[data-save]');
    if(save){
      const id = save.dataset.save;
      save.disabled = true;
      const err = await updateMyListing(id, { description: val('ed-desc-' + id) });
      save.disabled = false;
      if(err){ toast('Could not save: ' + err, false); return; }
      PT.editing = null;
      PT.listings = await fetchMyListings(PT.slug);
      renderListings();
      toast('Listing saved.', true);
    }
  };

  root.oninput = e => {
    const t = e.target;
    if(t.tagName === 'TEXTAREA' && t.id.startsWith('ed-desc-')){
      const c = el('ed-count-' + t.id.slice(8));
      if(c) c.textContent = t.value.length + '/300';
    }
  };

  root.onchange = async e => {
    const f = e.target;
    /* Active / Inactive switch: off hides the listing from search at once */
    const sw = f.closest && f.closest('[data-live]');
    if(sw){
      sw.disabled = true;
      const perr = await setPaused(sw.dataset.live, !sw.checked);
      PT.listings = await fetchMyListings(PT.slug);
      renderListings();
      if(perr) toast('That listing could not be updated. If it is under review or suspended, contact us and we will sort it out.', false);
      else toast(sw.checked ? 'Listing active.' : 'Listing inactive. It is hidden from search until you switch it back on.', true);
      return;
    }
    if(f.type !== 'file' || !f.id.startsWith('ed-file-')) return;
    const id = f.id.slice(8);
    const file = f.files && f.files[0]; if(!file) return;
    const l = PT.listings.find(x => x.id === id); if(!l) return;
    if(file.size > 10 * 1024 * 1024){ toast('That file is over 10 MB.', false); return; }
    f.disabled = true;
    toast('Uploading…', true);
    const doc = await uploadDoc(file);
    f.disabled = false;
    if(!doc){ toast('Upload failed.', false); return; }
    const docs = (Array.isArray(l.docs) ? l.docs : []).concat([doc]);
    const err = await updateMyListing(id, { docs });
    if(err){ toast('Could not attach that document: ' + err, false); return; }
    PT.listings = await fetchMyListings(PT.slug);
    renderListings();
    toast('Document added.', true);
  };
}

/* ---------- inquiries ---------- */
/* ---------- quote requests: an inbox ----------
   These used to render every request fully expanded on one page, body, whole
   thread, reply box and status dropdown, all at once, and it fetched every
   thread on every draw. With more than about three requests it was unreadable
   and slow. Now it is a list you open one at a time, like mail: the list says
   who and what, opening one shows the conversation, and only the open one
   fetches its messages. */

function inquirySummary(q){
  const bits = [];
  if(q.part_number) bits.push(escapeHtml(q.part_number));
  if(q.quantity) bits.push('qty ' + escapeHtml(q.quantity));
  const line = bits.join(' · ');
  const preview = (q.body || '').replace(/\s+/g, ' ').trim();
  return { line, preview: escapeHtml(preview.length > 110 ? preview.slice(0, 110) + '…' : preview) };
}

/* Short and relative near the top of the list, absolute once it is old, "2:41 PM" is what you want for today and useless for last month. */
function inquiryWhen(iso){
  const d = new Date(iso), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if(sameDay) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = (now - d) / 86400000;
  if(days < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function renderInquiryList(){
  const rows = PT.inquiries.map(q => {
    const { line, preview } = inquirySummary(q);
    const unread = q.status === 'New';
    return `
    <button type="button" class="q-row${unread ? ' q-unread' : ''}" data-open="${q.id}">
      <span class="q-dot" aria-hidden="true"></span>
      <span class="q-main">
        <span class="q-top">
          <b class="q-who">${escapeHtml(q.from_name)}${q.from_company ? ' <span class="q-co">' + escapeHtml(q.from_company) + '</span>' : ''}</b>
          <span class="q-when">${escapeHtml(inquiryWhen(q.created_at))}</span>
        </span>
        <span class="q-sub">${line ? '<b>' + line + '</b>: ' : ''}${preview}</span>
      </span>
      <span class="badge ${unread ? 'live' : ''} q-state">${escapeHtml(q.status)}</span>
    </button>`;
  }).join('');

  el('pt-inquiries').innerHTML = rows
    ? `<div class="q-list">${rows}</div>`
    : `<div class="pt-empty">
        <b>No quote requests yet</b>
        <p>When a buyer uses the Request a Quote button on your profile, it lands here and you are emailed. Replies are kept on the thread.</p>
      </div>`;
}

function renderInquiryThread(q){
  const { line } = inquirySummary(q);
  const detail = (label, value, href) => value
    ? `<div class="q-d"><span>${escapeHtml(label)}</span>${href
        ? `<a href="${escapeHtml(href)}">${escapeHtml(value)}</a>` : `<b>${escapeHtml(value)}</b>`}</div>`
    : '';

  el('pt-inquiries').innerHTML = `
    <div class="q-open" data-q="${q.id}">
      <div class="q-open-head">
        <button type="button" class="mini-btn" data-back="1">← All requests</button>
        <label class="pt-status">Status
          <select data-status="${q.id}">
            ${['New','Open','Replied','Won','Lost','Closed'].map(s => `<option ${s === q.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </label>
      </div>

      <h3 class="q-title">${escapeHtml(q.from_name)}${q.from_company ? ' <span class="q-co">' + escapeHtml(q.from_company) + '</span>' : ''}</h3>
      <p class="pf-note q-date">${new Date(q.created_at).toLocaleString()}</p>

      <div class="q-details">
        ${detail('Email', q.from_email, 'mailto:' + q.from_email)}
        ${detail('Phone', q.phone, q.phone ? 'tel:' + String(q.phone).replace(/[^\d+]/g, '') : '')}
        ${detail('Part number', q.part_number)}
        ${detail('Quantity', q.quantity)}
      </div>

      <div class="q-thread" id="th-${q.id}"></div>

      <div class="pt-reply">
        <label for="msg-${q.id}">Reply to ${escapeHtml(q.from_name)}</label>
        <textarea id="msg-${q.id}" rows="4" placeholder="Emailed to ${escapeHtml(q.from_email)} and kept on this thread."></textarea>
        <div class="pt-reply-foot">
          <button class="mini-btn green" data-send="${q.id}">Send reply</button>
        </div>
      </div>
    </div>`;

  drawThread(q.id, q);
}

function renderInquiries(){
  const open = PT.openInquiry && PT.inquiries.find(q => q.id === PT.openInquiry);
  if(open) renderInquiryThread(open); else renderInquiryList();

  el('pt-inquiries').onclick = async e => {
    const row = e.target.closest('[data-open]');
    if(row){
      PT.openInquiry = row.dataset.open;
      const q = PT.inquiries.find(x => x.id === PT.openInquiry);
      renderInquiries();
      /* Opening one is what "seen" means now, not opening the tab. Only this
         request changes, so the others stay unread and keep their badge. */
      if(q && q.status === 'New') markInquirySeen(q);
      return;
    }
    if(e.target.closest('[data-back]')){ PT.openInquiry = null; renderInquiries(); return; }

    const b = e.target.closest('[data-send]'); if(!b) return;
    const id = b.dataset.send, box = el('msg-' + id), body = (box.value || '').trim();
    if(!body) return;
    b.disabled = true;
    const err = await postMessage(id, body);
    b.disabled = false;
    if(err){ toast('Could not send: ' + err, false); return; }
    box.value = '';
    const q = PT.inquiries.find(x => x.id === id);
    drawThread(id, q);
    /* The field MUST be called `email`: sendFounderEmail reads fields.email to
       set _replyto and to address the auto-response. It used to be named
       buyer_email, which meant the reply had no recipient, the supplier was
       told "Reply sent", the buyer never heard anything, and the request just
       looked ignored. */
    /* The buyer has no account, so a reply that only lands in this thread is a
       reply nobody receives. This emails them and links back to the thread,
       where they can answer, which is what "Reply in your portal" has been
       promising suppliers all along. */
    notifyBuyerOfReply(id, body);

    sendFounderEmail('Supplier reply: ' + PT.co.name, {
      supplier: PT.co.name, buyer: q.from_name, email: q.from_email, message: body
    }, 'Reply from ' + PT.co.name + ' via Circuits.com:\n\n' + body
       + '\n\nYou can answer this email directly. It goes back to ' + PT.co.name + '.');

    /* Answering is what moves a request along, so record it here rather than
       relying on the supplier to also remember the dropdown. Resolved requests
       are left alone: a follow-up message should not undo Won or Lost. */
    if(!['Won','Lost','Closed'].includes(q.status)){
      await setInquiryStatus(id, 'Replied');
      q.status = 'Replied';
      const sel = document.querySelector(`[data-status="${id}"]`);
      if(sel) sel.value = 'Replied';
      markUnread();
    }
    toast('Reply sent to ' + q.from_name + '.', true);
  };

  el('pt-inquiries').onchange = async e => {
    const s = e.target.closest('[data-status]'); if(!s) return;
    const q = PT.inquiries.find(x => x.id === s.dataset.status);
    if(q) q.status = s.value;
    await setInquiryStatus(s.dataset.status, s.value);
    markUnread();
    toast('Status updated.', true);
  };
}

async function drawThread(id, q){
  const box = el('th-' + id); if(!box) return;
  box.innerHTML = '<p class="pf-note">Loading the conversation…</p>';
  const msgs = await fetchThread(id);
  if(el('th-' + id) !== box) return;          // they went back before it arrived
  const them = (q && q.from_name) ? escapeHtml(q.from_name) : 'Buyer';
  /* The original request is the first thing in the thread, it is the message
     they sent, so it reads as one conversation rather than a form plus a log. */
  const first = q ? `<div class="pt-msg buyer"><b>${them}:</b> ${escapeHtml(q.body)}
     <span class="pf-note">${new Date(q.created_at).toLocaleString()}</span></div>` : '';
  box.innerHTML = first + msgs.map(m =>
    `<div class="pt-msg ${escapeHtml(m.author)}"><b>${m.author === 'supplier' ? 'You' : them}:</b> ${escapeHtml(m.body)}
     <span class="pf-note">${new Date(m.created_at).toLocaleString()}</span></div>`).join('');
}


/* ---------- QR code for Share your profile ----------
   The Branding tab's print kit used this too; that tab went on 2026-12-01
   and lives in backups/branding-2026-12-01/. */

function qrSvg(text){
  if(typeof qrcode !== 'function') return '<span class="kit-qr-missing">QR unavailable</span>';
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

/* ---- jobs (MVP2) ----
   A post is a row the owner writes; "live" is a fact staff record (paid_until)
   and the Job Board reads. Applicants come from job_applicants(), which the
   database only answers for the employer or staff. */
function jobStateLabel(j){
  if(j.closed_at) return null;   // the Live/Paused switch says it
  if(j.paid_until && new Date(j.paid_until) > new Date()) return { text: 'Live until ' + new Date(j.paid_until).toLocaleDateString(), cls: 'live' };
  if(j.paid_until) return { text: 'Expired. Contact us to extend it.', cls: '' };
  return { text: 'Awaiting approval by Circuits.com.', cls: 'pending' };
}
async function renderJobs(){
  const box = el('pt-jobs'); if(!box) return;
  const jobs = await myJobs(PT.slug);
  if(jobs === null){ box.innerHTML = '<div class="pt-empty"><b>Could not load your jobs</b><p>The connection dropped. <a href="/portal#listings">Reload to try again.</a></p></div>'; return; }
  PT.jobs = jobs;
  box.innerHTML = jobs.length ? jobs.map(j => {
    const st = jobStateLabel(j);
    const docs = Array.isArray(j.docs) ? j.docs.filter(d => d && d.url) : [];
    return `<div class="pt-job" data-job="${escapeHtml(j.id)}">
      <div class="pt-job-head">
        <div><b>${escapeHtml(j.title)}</b>${j.location ? ' <span class="cell-muted">' + escapeHtml(j.location) + '</span>' : ''}${j.years_experience != null ? ' <span class="cell-muted">· ' + escapeHtml(String(j.years_experience)) + ' yrs</span>' : ''}
          <div class="pf-note" style="margin:4px 0 0">${escapeHtml((j.keywords || []).join(', ') || 'No keywords yet')}</div>
          ${docs.length ? `<div class="pf-note" style="margin:4px 0 0">${docs.map(d => `<a class="doc-link" href="${escapeHtml(safeUrl(d.url))}" target="_blank" rel="noopener nofollow ugc">${escapeHtml(d.name || 'Document')}</a>`).join(' ')}</div>` : ''}</div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${st ? `<span class="badge ${st.cls}">${escapeHtml(st.text)}</span>` : ''}
          <button type="button" class="mini-btn" data-edit-job="${escapeHtml(j.id)}">Edit</button>
          <button type="button" class="mini-btn" data-applicants="${escapeHtml(j.id)}">New Applicants</button>
          <button type="button" class="mini-btn danger" data-del-job="${escapeHtml(j.id)}">Delete</button>
          <label class="switch pt-job-sw"><input type="checkbox" data-open="${escapeHtml(j.id)}" ${j.closed_at ? '' : 'checked'}>
            <span class="knob" aria-hidden="true"></span><span class="sw-text">${j.closed_at ? 'Paused' : 'Live'}</span></label></div>
      </div>
      <div class="pt-applicants" id="apps-${escapeHtml(j.id)}" style="display:none"></div>
    </div>`;
  }).join('') : `<div class="pt-empty pt-getlisted"><div><b>No jobs posted yet</b><p>Post an open role under the Circuits-Keywords\u2122 you hire for with the form above. Free, live for 30 days once approved.</p></div><button type="button" class="btn btn-primary btn-sm" data-go-tab="hiring">Post Free Job</button></div>`;
  /* the status beside the buttons on Post Free Job (Jacob, 2026-09-15: "Live on
     the Job Board", like the resume's): the job being edited, else the latest */
  const note = el('job-live-note');
  if(note){
    const editing = (jobs || []).find(j => j.id === val('job-id'));
    const j = editing || jobs[0];
    const st = j ? (j.closed_at ? { text: 'Paused', cls: '' } : jobStateLabel(j)) : null;
    note.innerHTML = st ? `<span class="badge ${st.cls}">${escapeHtml(st.text.replace(/^Live until/, 'Live on the Job Board until'))}</span>` : '';
  }
}
function wireJobs(){
  const box = el('pt-jobs'), post = el('job-post');
  if(!box || !post) return;

  /* documents on the post: uploaded as they are picked, listed as chips,
     sent with the job when it is posted or saved (Jacob, 2026-09-09) */
  let jobDocs = [];
  const yrs = el('job-years'); if(yrs && !yrs.options.length) yrs.innerHTML = yearsOptions('');
  const drawDocs = () => { const l = el('job-docs-list'); if(l) l.innerHTML = jobDocs.map((d, i) => `<span class="kw-tag">${escapeHtml(d.name || 'Document')}<button type="button" data-rmjobdoc="${i}" aria-label="Remove">&times;</button></span>`).join(''); };
  const docsIn = el('job-docs');
  if(docsIn) docsIn.addEventListener('change', async () => {
    const files = [...(docsIn.files || [])]; docsIn.value = '';
    for(const f of files){
      if(f.size > 10 * 1024 * 1024){ toast(f.name + ' is over 10 MB.', false); continue; }
      const d = await uploadDoc(f);
      if(d && d.url) jobDocs.push(d); else toast('Could not upload ' + f.name + '. Try a smaller PDF or image.', false);
    }
    drawDocs();
  });
  const docList = el('job-docs-list');
  if(docList) docList.addEventListener('click', e => { const b = e.target.closest('[data-rmjobdoc]'); if(!b) return; jobDocs.splice(+b.dataset.rmjobdoc, 1); drawDocs(); });

  /* the form posts a new job, or, after Edit on a posted one, saves changes
     to it (Jacob, 2026-09-09: "an edit button to allow for changes") */
  const setMode = j => {
    el('job-id').value = j ? j.id : '';
    el('job-form-h').textContent = j ? 'Edit Job' : 'Post Job';
    post.textContent = j ? 'Save Changes' : 'List this Job on the Job Board';
    el('job-cancel').style.display = j ? '' : 'none';
    el('job-title').value = j ? (j.title || '') : '';
    el('job-location').value = j ? (j.location || '') : '';
    el('job-keywords').value = j ? (j.keywords || []).join(', ') : '';
    el('job-desc').value = j ? (j.description || '') : '';
    el('job-email').value = j ? (j.apply_email || '') : '';
    el('job-years').value = j && j.years_experience != null ? j.years_experience : '';
    jobDocs = j && Array.isArray(j.docs) ? j.docs.slice() : [];
    drawDocs();
    el('job-msg').textContent = '';
  };
  el('job-cancel').addEventListener('click', () => setMode(null));

  box.addEventListener('click', async e => {
    const ed = e.target.closest('[data-edit-job]');
    if(ed){
      const j = (PT.jobs || []).find(x => x.id === ed.dataset.editJob);
      /* the list sits on Your Listings, the form on Hire Talent (2026-09-13) */
      if(j){ setMode(j); activateTab('hiring'); gentleScroll(el('pt-job-form'), 'start'); el('job-title').focus({ preventScroll: true }); }
      return;
    }
    const del = e.target.closest('[data-del-job]');
    if(del){
      const j = (PT.jobs || []).find(x => x.id === del.dataset.delJob);
      if(!confirm('Delete ' + (j ? '"' + j.title + '"' : 'this job') + ' for good? It comes off the Job Board and its applications go with it.')) return;
      del.disabled = true;
      const err = await deleteJob(del.dataset.delJob);
      if(err){ del.disabled = false; toast('Could not delete: ' + err, false); return; }
      if(el('job-id').value === del.dataset.delJob) setMode(null);
      toast('Job deleted.', true);
      renderJobs();
      return;
    }
    const a = e.target.closest('[data-applicants]');
    if(a){
      const panel = el('apps-' + a.dataset.applicants);
      if(panel.style.display !== 'none'){ panel.style.display = 'none'; return; }
      panel.style.display = ''; panel.innerHTML = '<span class="pf-note"><span class="spin" aria-hidden="true"></span>Loading…</span>';
      const rows = await jobApplicants(a.dataset.applicants);
      if(rows === null){ panel.innerHTML = '<span class="pf-note">Could not load the applicants just now. Try again.</span>'; return; }
      panel.innerHTML = rows.length ? rows.map(r => `<div class="pt-app">
          <b><a href="/${escapeHtml(r.handle)}" target="_blank" rel="noopener">${escapeHtml(r.display_name || r.handle)}</a></b>
          ${r.title ? ' <span class="cell-muted">' + escapeHtml(r.title) + (r.years != null ? ', ' + r.years + ' yrs' : '') + '</span>' : ''}
          <span class="cell-muted"> · ${new Date(r.created_at).toLocaleDateString()}</span>
          ${r.email ? ' · <a href="mailto:' + escapeHtml(r.email) + '">' + escapeHtml(r.email) + '</a>' : ''}
          ${r.phone ? ' · ' + escapeHtml(r.phone) : ''}
          ${r.resume_path ? ' · <a href="#" data-resume="' + escapeHtml(r.resume_path) + '">Resume (PDF)</a>' : ''}
          ${r.note ? '<div class="pf-note" style="margin:4px 0 0">' + escapeHtml(r.note) + '</div>' : ''}
        </div>`).join('') : '<span class="pf-note">No applicants yet.</span>';
      return;
    }
    const r = e.target.closest('[data-resume]');
    if(r){
      e.preventDefault();
      const url = await resumeLink(r.dataset.resume);
      if(url) window.open(url, '_blank', 'noopener'); else toast('Could not open that resume just now.', false);
      return;
    }
  });
  /* Live/Paused switch: pausing takes the post off the Hiring board at
     once; switching it back on restores it (while payment still covers it). */
  box.addEventListener('change', async e => {
    const sw = e.target.closest('[data-open]'); if(!sw) return;
    const live = sw.checked;
    sw.disabled = true;
    const err = await updateJob(sw.dataset.open, { closed_at: live ? null : new Date().toISOString() });
    sw.disabled = false;
    if(err){ sw.checked = !live; toast(err, false); return; }
    renderJobs();
  });
  post.addEventListener('click', async () => {
    const msg = el('job-msg');
    if(!PT.slug){ msg.textContent = 'Save your Profile Details first, then post here.'; msg.style.color = '#b3261e'; activateTab('profile'); return; }
    const title = val('job-title');
    if(!title){ msg.textContent = 'A job title is needed.'; msg.style.color = '#b3261e'; return; }
    const keywords = val('job-keywords').split(',').map(s => s.trim()).filter(Boolean);
    if(!keywords.length){ msg.textContent = 'Add at least one keyword so people can find it.'; msg.style.color = '#b3261e'; return; }
    if(keywords.length > 10){ msg.textContent = 'Ten keywords is the limit.'; msg.style.color = '#b3261e'; return; }
    const yearsRaw = val('job-years');
    const years = yearsRaw === '' ? null : parseInt(yearsRaw, 10);
    if(yearsRaw !== '' && !(years >= 0 && years <= 60)){ msg.textContent = 'Years of experience should be 0 to 60.'; msg.style.color = '#b3261e'; return; }
    const editingId = el('job-id').value;
    msg.textContent = editingId ? 'Saving…' : 'Posting…'; msg.style.color = ''; post.disabled = true;
    const fields = { title, location: val('job-location') || null, description: val('job-desc') || null, apply_email: val('job-email') || null, docs: jobDocs, years_experience: years };
    let id = editingId;
    if(editingId){
      const err = await updateJob(editingId, fields);
      if(err){ post.disabled = false; msg.textContent = err; msg.style.color = '#b3261e'; return; }
    } else {
      const r = await postJob(PT.slug, fields);
      if(r.error){ post.disabled = false; msg.textContent = r.error; msg.style.color = '#b3261e'; return; }
      id = r.id;
    }
    post.disabled = false;
    const kw = await setJobKeywords(id, keywords);
    if(kw.error){ msg.textContent = (editingId ? 'Saved' : 'Posted') + ', but the keywords were refused: ' + kw.error; msg.style.color = '#b3261e'; renderJobs(); return; }
    setMode(null);
    msg.textContent = editingId ? 'Saved.' : 'Listed. It goes live on the Job Board once Circuits.com approves it, free. See it under Jobs Posted below.'; msg.style.color = '#3f6300';
    renderJobs();
  });
}

/* Board search (Jacob, 2026-09-13; named after its board 2026-09-21): one box on each Recruiting tab, a
   keyword search of the board that tab feeds. Hire Talent searches the
   Talent Board, Search Jobs searches the Job Board, each in a new tab like
   the View buttons beside them. */
function wireMarketSearch(){
  [['pt-market-recruits', 'pt-market-recruits-q', '/talent'], ['pt-market-jobs', 'pt-market-jobs-q', '/jobs']].forEach(([formId, qId, page]) => {
    const form = el(formId); if(!form) return;
    form.addEventListener('submit', e => {
      e.preventDefault();
      const q = val(qId);
      window.open(page + (q ? '?q=' + encodeURIComponent(q) : ''), '_blank', 'noopener');
    });
  });
}

function renderReviews(){
  el('pt-reviews').innerHTML = (PT.reviews.map(r => `
    <div class="pt-item">
      <div class="pt-item-head">
        <div class="pt-review-who">
          <span class="stars">${'★'.repeat(r.rating)}<span class="stars-off">${'★'.repeat(5 - r.rating)}</span></span>
          <b>${escapeHtml(r.author_name)}</b>
          <span class="badge ${r.status === 'Approved' ? 'live' : ''}">${escapeHtml(r.status)}</span>
        </div>
        <div class="pf-note">${new Date(r.created_at).toLocaleDateString()}</div>
      </div>
      <p class="pt-quote-body">${escapeHtml(r.body)}</p>
      <div class="pt-reply">
        <label for="rp-${r.id}">Your public reply</label>
        <textarea id="rp-${r.id}" rows="3" placeholder="Answer publicly. This appears under the review.">${escapeHtml(r.reply || '')}</textarea>
        <button class="mini-btn green" data-reply="${r.id}">Save reply</button>
      </div>
    </div>`).join('') || `<div class="pt-empty">
      <b>No reviews yet</b>
      <p>Buyers can leave a review once you switch reviews on under Profile. You are notified here, and you can reply publicly to each one.</p>
    </div>`);

  el('pt-reviews').onclick = async e => {
    const b = e.target.closest('[data-reply]'); if(!b) return;
    b.disabled = true;
    await replyToReview(b.dataset.reply, (el('rp-' + b.dataset.reply).value || '').trim());
    b.disabled = false;
    toast('Reply saved. It shows under the review once the review is approved.', true);
  };
  el('pt-reviews-note').textContent = PT.reviews.some(r => r.status === 'Pending')
    ? 'Pending reviews are not public yet. Circuits.com checks them first. You cannot approve your own.'
    : '';
}
