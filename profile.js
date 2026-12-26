/* ===== Circuits.com, public company profile =====
   Renders circuits.com/<handle>. See profileHandle() for where the handle
   comes from; profiles are reached from search results, not a browsable list. */

/* (opening hours removed 2026-08-20, the DAYS table went with them) */
const SOCIALS = [['linkedin','LinkedIn'],['x','X'],['facebook','Facebook'],['youtube','YouTube'],['instagram','Instagram'],['github','GitHub']];

/* Where the handle comes from, in order:
   1. the tag baked in by tools/build-profiles.js on a generated page
   2. ?c= on the shared template
   3. the URL itself, circuits.com/zzzelec, which is how 404.html resolves a
      profile whose static page has not been generated yet */
function profileHandle(){
  const meta = document.querySelector('meta[name="company-handle"]');
  if(meta && meta.content && meta.content !== '{{HANDLE}}') return meta.content;
  const q = new URLSearchParams(location.search).get('c');
  if(q) return q.toLowerCase();
  const m = location.pathname.match(/^\/([a-z0-9][a-z0-9_-]*)\/?$/i);
  return m ? m[1].toLowerCase() : '';
}

function stars(n){
  const full = Math.round(n);
  return '<span class="stars" aria-label="' + n.toFixed(1) + ' out of 5">'
    + '★★★★★'.slice(0, full) + '<span class="stars-off">' + '★★★★★'.slice(0, 5 - full) + '</span></span>';
}

function safeUrl(u){
  const s = (u || '').trim();
  if(!s) return '';
  if(/^https?:\/\//i.test(s)) return s;
  if(/^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(s)) return 'https://' + s;
  return '';               // never emit javascript: or data: from stored text
}

/* A field only earns its place on the page if the value actually fits it.
   Someone typing a sentence into the phone box shouldn't produce a dead tel:
   link, and a pasted URL in the address box shouldn't stretch the sidebar. */
function looksPhone(v){
  const s = (v || '').trim();
  if(s.length > 32 || !/^[0-9+()\-.,\s]|ext/i.test(s)) return false;
  if(/[a-z]/i.test(s.replace(/ext\.?/ig, ''))) return false;
  return (s.match(/\d/g) || []).length >= 7;
}
function looksEmail(v){
  const s = (v || '').trim();
  return s.length <= 320 && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s);
}
/* one short line, no line breaks, not a URL someone pasted into the wrong box */
function fitsLine(v, max){
  const s = (v || '').trim();
  return !!s && s.length <= max && !/[\r\n]/.test(s) && !/^https?:\/\//i.test(s);
}

/* The exclusive sponsor of a Circuits-Keyword (Jacob, 2026-09-22: "clean yet
   noticeable", and not a star, not a black pill, not a flag). The keyword pill
   itself is outlined in green with a soft halo and carries the word Sponsored
   in small green capitals after the keyword; a listing heading carries a
   light green Sponsored tag in the site's own pill style. */
const SPONSOR_TITLE = 'Exclusive sponsor: this company holds the banner above this Circuits-Keyword\'s results.';
/* The sponsor mark is a star (Jacob, 2026-09-22): flat, one colour, no
   gradient, no edge line, no shadow. A single dark shape reads as expensive;
   a shaded gold one read as cheap. It sits between the keyword and its badge. */
function starHtml(){
  return `<svg class="kw-star" viewBox="0 0 24 24" role="img" aria-label="Exclusive sponsor"><title>${SPONSOR_TITLE}</title>`
    + `<path d="M12 2.6l2.85 6.1 6.65.8-4.9 4.6 1.25 6.6L12 17.4l-5.85 3.3 1.25-6.6-4.9-4.6 6.65-.8z" fill="currentColor"/></svg>`;
}

function section(title, inner, extra){
  if(!inner) return '';
  return `<section class="pf-sec"${extra || ''}><h2 class="pf-sec-h">${escapeHtml(title)}</h2>${inner}</section>`;
}

/* One contact row in the sidebar card. */
/* An icon beside each part of the contact card (Jacob, 2026-09-03), so the
   eye finds the phone or the address without reading the labels. Plain
   stroke shapes on one 24-unit grid, drawn inline so nothing is fetched. */
const ICON_PATHS = {
  Contact:  '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  Phone:    '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6.2 6.2l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  Email:    '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  Website:  '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  Address:  '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  Founded:  '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  Projects: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/>',
  Employees:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4.5-6.2"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7"/>',
  x:        '<path d="M4 4l16 16M20 4L4 20"/>',
  facebook: '<path d="M14 8h3V4h-3a4 4 0 0 0-4 4v3H7v4h3v7h4v-7h3l1-4h-4V8z"/>',
  youtube:  '<rect x="2" y="6" width="20" height="12" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  instagram:'<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5v.01"/>',
  github:   '<path d="M9 19c-4 1.5-4-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.7 11.7 0 0 0-6 0C6.6 2.5 5.6 2.8 5.6 2.8a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4.2 9.2c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>'
};
function iconHtml(key){
  const d = ICON_PATHS[key];
  return d ? `<svg class="pf-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>` : '';
}
/* The banner strip. With a picture it is that picture; without, the default,
   which styles.css draws (a green sweep with a faint circuit trace), so the
   logo always has something to stand on. */
function coverHtml(url, name){
  return url
    ? `<div class="pf-cover" style="background-image:url('${escapeHtml(url)}')" role="img" aria-label="${escapeHtml(name)} banner"></div>`
    : '<div class="pf-cover pf-cover-default" aria-hidden="true"></div>';
}
function row(label, value, opts){
  if(!value) return '';
  const o = opts || {};
  const inner = o.href
    ? `<a href="${escapeHtml(o.href)}"${o.id ? ` id="${o.id}"` : ''}${o.ext ? ' target="_blank" rel="noopener nofollow ugc"' : ''}>${escapeHtml(value)}</a>`
    : escapeHtml(value);
  // title carries the full value, since long emails and URLs are truncated
  return `<div class="pf-row"><span class="pf-row-l">${iconHtml(label)}${escapeHtml(label)}</span>`
       + `<span class="pf-row-v" title="${escapeHtml(value)}">${inner}</span></div>`;
}

/* The experience a person filled in under Seeking Employment: position
   desired, years, statement, certifications, keywords. Shared by the company
   page (folded in below About) and the plain person page. */
function personExperience(p){
  const creds = (Array.isArray(p.credentials) ? p.credentials : []).filter(c => c && (c.name || '').trim());
  /* nothing filled in, no box: every person page used to carry an empty
     Resumes Posted box with only a button in it (audit item, 2026-09-21) */
  if(!p.title && p.years == null && !p.bio && !creds.length && !(p.keywords || []).length) return '';
  let inner = '';
  if(p.title || (p.years != null)) inner += `<p class="pf-prose"><b>${escapeHtml(p.title || 'Circuits industry professional')}</b>${p.years != null ? ` &middot; ${p.years} year${p.years === 1 ? '' : 's'} of experience` : ''}</p>`;
  if(p.bio) inner += `<p class="pf-prose">${escapeHtml(p.bio)}</p>`;
  if(creds.length) inner += `<h3 class="pf-sub">Certifications &amp; Degrees</h3><ul class="pf-certs" title="Listed by the person. Circuits.com has not checked these.">${creds.map(c =>
      `<li><b>${escapeHtml(c.name.trim())}</b>${c.issuer ? `, ${escapeHtml(c.issuer)}` : ''}${c.year ? ` (${escapeHtml(String(c.year))})` : ''}</li>`).join('')}</ul>`;
  if((p.keywords || []).length) inner += `<div class="kw-tags">${p.keywords.map(k => `<span class="kw-tag">${escapeHtml(k)}</span>`).join('')}</div>`;
  /* their own posting, on the board it sits on (Jacob, 2026-09-15) */
  inner += `<p class="pf-job-act"><a class="mini-btn" href="/talent">View on Talent Board</a></p>`;   // the whole board (Jacob, 2026-09-16)
  return section('Resumes Posted', inner, ' data-box="1"');   // its own box (Jacob, 2026-09-14)
}

/* The short link with Save and Copy as links (Jacob, 2026-09-14), one small
   box in the sidebar card. Save keeps the profile in this browser's list,
   Copy puts the address on the clipboard. */
function linkBoxHtml(handle, co){
  /* a club page says Profile URL (Jacob, 2026-10-28) */
  const club = co && co.kind === 'club';
  const saveL = club ? 'Save This Profile URL' : 'Save this Profile', copyL = club ? 'Copy This Profile URL' : 'Copy this Profile';
  return `<div class="pf-linkbox">
      <span class="pf-url">circuits.com/${escapeHtml(handle)}</span>
      <div class="pf-linkacts">
        <a href="#" class="pf-linkact" id="pf-save" data-label="${saveL}" data-slug="${escapeHtml(co.slug || '')}" data-handle="${escapeHtml(handle || '')}" data-name="${escapeHtml(co.name || '')}">${saveL}</a>
        <a href="#" class="pf-linkact" id="pf-copy" data-label="${copyL}" data-url="https://circuits.com/${escapeHtml(handle)}">${copyL}</a>
      </div>
      <p class="pf-save-note" id="pf-save-note" hidden></p>
    </div>`;
}

/* ===== college clubs and student profiles (Jacob's hiring brief, 2026-09-29) =====
   A club is a page with the college's name and logo beside its own. Badges on
   a student's page are earned, not typed: Leadership comes from being an
   officer on a club page, Project from being on a project's team. */
function handleLink(h){ return '/' + encodeURIComponent(String(h || '').toLowerCase()); }
let CLUB_PROJECTS = [];   // the club page's projects, for the card a thumbnail opens
/* The head from Jacob's sketch (2026-10-01): the college's logo on the left,
   the club's on the right, the name between them with the college under it,
   two lines of description and a Join Club button. */
/* outside the template below: tools/check.js scans braces inside templates */
const FOUR_DIGITS = /^\d{4}$/;
function clubHeroHtml(co){
  const college = (co.college_name || '').trim();
  const desc = (co.tagline || co.description || '').trim();
  const join = safeUrl(co.club_join_url) || (looksEmail(co.email) ? `mailto:${co.email.trim()}?subject=${encodeURIComponent('Joining ' + co.name)}` : '');
  const site = safeUrl(co.website), other = safeUrl(co.other_link);
  /* Links (Jacob, 2026-10-28): the website and one other link, small, on the
     right; each slot shows once it is filled in on Club Details */
  const short = u => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 40);
  const links = [site, other].filter(Boolean);
  const linksHtml = links.length ? `<div class="pf-club-links"><span class="pf-club-links-k">Links</span>${links.map(u => `<a class="web-link" href="${escapeHtml(u)}" target="_blank" rel="noopener nofollow ugc">${escapeHtml(short(u))}</a>`).join('')}</div>` : '';
  /* the Project Badge staff type in Project Admin. No text, no badge: it used
     to fall back to the page's own name, which only repeated the heading
     beside it (2026-11-23 list) */
  const cb = co.club_badge && typeof co.club_badge === 'object' ? co.club_badge : {};
  const cbColor = /^#[0-9a-f]{6}$/i.test(cb.color || '') ? cb.color : '';
  const cbText = (cb.text || '').trim();
  const badge = co.club_status === 'Approved' && cbText ? `<span class="pf-club-badge"${cbColor ? ` style="background:${cbColor}"` : ''}>${escapeHtml(cbText)}</span>` : '';
  const logoBox = (url, alt, fallback) => `<div class="pf-club-logo">${isLogoUrl(url) ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}">` : `<span class="pf-club-logo-ph">${escapeHtml(fallback)}</span>`}</div>`;
  return `<div class="pf-club-head">
    ${logoBox(co.college_logo, (college || 'College') + ' logo', (college || 'C').slice(0, 1).toUpperCase())}
    <div class="pf-club-id">
      <h1>${escapeHtml(co.name)}</h1>
      ${badge}
      ${college ? `<p class="pf-club-college">${escapeHtml(college)}</p>` : ''}
      ${desc ? `<p class="pf-club-desc">${escapeHtml(desc)}</p>` : ''}
      <div class="pf-club-acts">
        ${join ? `<a class="btn btn-primary" href="${escapeHtml(join)}"${/^https?:/i.test(join) ? ' target="_blank" rel="noopener nofollow ugc"' : ''}>Join</a>` : ''}
      </div>
      ${(() => {
        const n = CLUB_PROJECTS.filter(p => p && p.title && p.published !== false).length;
        const officers = livePeople(co.team).length;
        const chips = [
          n ? `<a class="pf-chip pf-chip-link" href="#showcase">${iconHtml('Projects')}${n} project${n === 1 ? '' : 's'}</a>` : '',
          '',   // officers are gone (2026-11-27)
          (() => { const m = livePeople(co.members).length;
            return m ? `<a class="pf-chip pf-chip-link" href="#officers">${iconHtml('Contact')}${m} team member${m === 1 ? '' : 's'}</a>` : ''; })(),
          FOUR_DIGITS.test((co.founded || '').trim()) ? `<span class="pf-chip">${iconHtml('Founded')}Est. ${escapeHtml(co.founded.trim())}</span>` : '',
          fitsLine(co.address, 60) ? `<span class="pf-chip">${iconHtml('Address')}${escapeHtml(co.address)}</span>` : ''].filter(Boolean);
        return chips.length ? `<div class="pf-meta">${chips.join('')}</div>` : '';
      })()}
    </div>
    <div class="pf-club-right">
      ${logoBox(co.logo, co.name + ' logo', co.name.slice(0, 1).toUpperCase())}
      ${linksHtml}
    </div>
  </div>`;
}
const PROMO_KEYS = [
  ['members', 'New members', 'Thinking of joining?', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/><path d="M19 8h4M21 6v4"/>'],
  /* Alumni came off (2026-11-23 list); Sponsor the Project is new */
  ['employers', 'Employers', 'Hire from the Project.', '<rect x="3" y="7.5" width="18" height="12.5" rx="2"/><path d="M8.5 7.5V5.8A1.8 1.8 0 0 1 10.3 4h3.4a1.8 1.8 0 0 1 1.8 1.8v1.7"/><path d="M3 12.5h18"/>'],
  ['sponsors', 'Sponsor the Project', 'Back this build.', '<path d="M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10z"/>']];
function promoHubHtml(co){
  const promo = co.club_promo && typeof co.club_promo === 'object' ? co.club_promo : {};
  const cards = PROMO_KEYS.filter(([k]) => (promo[k] || '').trim()).map(([k, title, kicker, icon]) =>
    `<div class="pf-promo"><span class="pf-promo-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg></span><span class="pf-promo-k">${kicker}</span><h3>${title}</h3><p>${escapeHtml(promo[k].trim())}</p></div>`);
  return cards.length ? section('Promo Hub', `<div class="pf-promos">${cards.join('')}</div>`) : '';
}
function teamTagsHtml(team){
  const list = (Array.isArray(team) ? team : []).filter(t => t && ((t.handle || '').trim() || (t.name || '').trim()));
  if(!list.length) return '';
  return `<div class="pf-tags">${list.map(t => {
    const label = escapeHtml((t.name || t.handle || '').trim()) + (t.role ? ` <i>${escapeHtml(t.role)}</i>` : '');
    return (t.handle || '').trim()
      ? `<a class="pf-tag" href="${handleLink(t.handle)}" title="circuits.com/${escapeHtml(String(t.handle).toLowerCase())}">${label}</a>`
      : `<span class="pf-tag">${label}</span>`;
  }).join('')}</div>`;
}
/* A video link is embedded only when it is a YouTube or Vimeo id we can read
   out of it; anything else stays a plain link, never an iframe. */
function videoHtml(url){
  const u = safeUrl(url); if(!u) return '';
  const yt = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  const vm = u.match(/vimeo\.com\/(?:video\/)?(\d{5,})/);
  if(yt) return `<iframe class="pf-video" src="https://www.youtube-nocookie.com/embed/${yt[1]}" title="Video" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  if(vm) return `<iframe class="pf-video" src="https://player.vimeo.com/video/${vm[1]}" title="Video" loading="lazy" allow="picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  /* uploaded from the dashboard (2026-10-28): only our own videos bucket plays inline */
  if(typeof UPLOADED_VIDEO_RE !== 'undefined' && UPLOADED_VIDEO_RE.test(u)) return `<video class="pf-video" src="${escapeHtml(u)}" controls preload="metadata" playsinline></video>`;
  return '';
}
/* Project Parts (Jacob, 2026-10-28): the table on the project card. Links
   stacks Directory (our search for the part) over Datasheet (the upload). */
function partsTableHtml(parts){
  const list = (Array.isArray(parts) ? parts : []).filter(p => p && (p.name || '').trim());
  if(!list.length) return '';
  return `<div class="pf-parts-wrap"><table class="pf-parts"><thead><tr><th>Part Name</th><th>What It Does</th><th>Quantity</th><th>Links</th></tr></thead><tbody>${list.map(p => {
    const ds = p.datasheet && safeUrl(p.datasheet.url);
    return `<tr><td><b>${escapeHtml(p.name)}</b></td><td>${escapeHtml(p.does || '')}</td><td>${escapeHtml(String(p.qty || ''))}</td>
      <td><span class="pj-links"><a class="web-link" href="/results?q=${encodeURIComponent(p.name.trim())}">Directory</a>${ds ? `<a class="web-link" href="${escapeHtml(ds)}" target="_blank" rel="noopener nofollow ugc">Datasheet</a>` : ''}</span></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
/* a link that is not YouTube or Vimeo is listed under the players as a chip */
function videoLinkHtml(url){
  const u = safeUrl(url); if(!u || videoHtml(u)) return '';
  return `<a class="doc-link" href="${escapeHtml(u)}" target="_blank" rel="noopener nofollow ugc">${escapeHtml(u.replace(/^https?:\/\//, '').slice(0, 60))}</a>`;
}
function docChips(list){
  const docs = (Array.isArray(list) ? list : []).filter(d => d && safeUrl(d.url));
  return docs.length ? `<div class="pf-ldocs">${docs.map(d => `<a class="doc-link" href="${escapeHtml(safeUrl(d.url))}" target="_blank" rel="noopener nofollow ugc">${escapeHtml(d.name || 'Document')}</a>`).join('')}</div>` : '';
}
/* the thumbnail: cover, title, year; the summary rises on hover */
function projectTileHtml(p, i){
  const pics = (Array.isArray(p.pics) ? p.pics : []).filter(x => x && safeUrl(x.url));
  const cover = safeUrl(p.cover_url) || (pics[0] && safeUrl(pics[0].url)) || '';
  const sum = String(p.summary || '').replace(/\s+/g, ' ').trim();
  return `<button type="button" class="pf-tile" data-pj="${i}" id="project-${escapeHtml(String(p.id))}" aria-label="Open project: ${escapeHtml(p.title)}">
      ${cover ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy">` : `<span class="pf-tile-ph" aria-hidden="true">${escapeHtml(p.title.slice(0, 1).toUpperCase())}</span>`}
      <span class="pf-tile-open" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M9 7h8v8"/></svg></span>
      <span class="pf-tile-cap"><b>${escapeHtml(p.title)}</b>${p.year ? `<i>${escapeHtml(String(p.year))}</i>` : ''}${sum ? `<span class="pf-tile-sum">${escapeHtml(sum.length > 140 ? sum.slice(0, 140) + '…' : sum)}</span>` : ''}</span>
    </button>`;
}
function projectsShowcaseHtml(projects, co){
  const list = (projects || []).filter(p => p && p.title && p.published !== false);
  return list.length ? section(`Project Showcase · ${list.length}`, `<div class="pf-grid">${list.map((p, i) => projectTileHtml(p, i)).join('')}</div>
    <p class="pf-note">Open a project for the team, the build pictures, the documents and the videos.</p>`, ' id="showcase"') : '';
}
/* the project card: everything the sketch lists, in one overlay */
function projectCardHtml(p, co){
  const pics = (Array.isArray(p.pics) ? p.pics : []).filter(x => x && safeUrl(x.url));
  const cover = safeUrl(p.cover_url) || (pics[0] && safeUrl(pics[0].url)) || '';
  const vids = Array.isArray(p.videos) ? p.videos : [];
  const videos = vids.map(videoHtml).filter(Boolean), vlinks = vids.map(videoLinkHtml).filter(Boolean);
  const sec = (title, inner) => inner ? `<div class="pf-modal-sec"><h3>${title}</h3>${inner}</div>` : '';
  return `<div class="pf-modal-box" role="dialog" aria-modal="true" aria-label="${escapeHtml(p.title)}">
      <button type="button" class="pf-modal-x" aria-label="Close">&times;</button>
      ${cover ? `<img class="pf-modal-cover" src="${escapeHtml(cover)}" alt="${escapeHtml(p.title)}">` : ''}
      <div class="pf-modal-body">
        <h2>${escapeHtml(p.title)}${p.year ? `<span class="pf-year">${escapeHtml(String(p.year))}</span>` : ''}</h2>
        ${co && co.name ? `<p class="pf-note" style="margin:-8px 0 0">${escapeHtml(co.name)}${co.college_name ? `, ${escapeHtml(co.college_name)}` : ''}</p>` : ''}
        ${p.summary ? `<p class="pf-prose">${escapeHtml(p.summary).replace(/\n+/g, '<br>')}</p>` : ''}
        ${sec('Project Team', teamTagsHtml(p.team))}
        ${sec('Project Parts', partsTableHtml(p.parts))}
        ${sec('Pictures', pics.length ? galleryHtml(pics, p.title) : '')}
        ${sec('Project build documents', docChips(p.docs))}
        ${sec('Videos', (videos.length ? `<div class="pf-videos">${videos.join('')}</div>` : '') + (vlinks.length ? `<div class="pf-ldocs"${videos.length ? ' style="margin-top:10px"' : ''}>${vlinks.join('')}</div>` : ''))}
        ${sec('Other documents', docChips(p.other_docs))}
      </div>
    </div>`;
}
function openProjectCard(p, co){
  if(!p) return;
  const box = document.createElement('div');
  box.className = 'pf-modal';
  box.innerHTML = projectCardHtml(p, co);
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  const onKey = e => { if(e.key === 'Escape') close(); };
  box.addEventListener('click', e => { if(e.target === box || e.target.closest('.pf-modal-x')) close(); });
  box.querySelectorAll('.bd-shot').forEach(b => b.addEventListener('click', () => openLightbox(b.dataset.full, b.dataset.cap)));
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(box);
  box.querySelector('.pf-modal-x').focus();
}
/* A project page (2026-12-01) is one build: its head is the project's logo,
   name, organization and summary, and the build (pictures, videos,
   documents, parts) sits on the page itself, not behind a thumbnail.
   clubHeroHtml, promoHubHtml and the showcase above stay dormant. */
function projectHeroHtml(co){
  const org = (co.college_name || '').trim();
  const sum = (co.tagline || '').trim();
  const cb = co.club_badge && typeof co.club_badge === 'object' ? co.club_badge : {};
  const cbColor = /^#[0-9a-f]{6}$/i.test(cb.color || '') ? cb.color : '';
  const cbText = (cb.text || '').trim();
  const badge = co.club_status === 'Approved' && cbText ? `<span class="pf-club-badge"${cbColor ? ` style="background:${cbColor}"` : ''}>${escapeHtml(cbText)}</span>` : '';
  const m = livePeople(co.members).length;
  return `<div class="pf-head pf-head-covered pf-project-head">
    <div class="pf-logo">${isLogoUrl(co.logo) ? `<img src="${escapeHtml(co.logo)}" alt="${escapeHtml(co.name)} logo">` : `<span class="pf-club-logo-ph">${escapeHtml((co.name || 'P').slice(0, 1).toUpperCase())}</span>`}</div>
    <div class="pf-id">
      <h1>${escapeHtml(co.name)}</h1>
      ${badge}${programBadgeHtml(co)}
      ${org ? `<p class="pf-club-college">${escapeHtml(org)}</p>` : ''}
      ${sum ? `<p class="pf-tagline">${escapeHtml(sum)}</p>` : ''}
      ${m ? `<div class="pf-meta"><a class="pf-chip pf-chip-link" href="#officers">${iconHtml('Contact')}${m} team member${m === 1 ? '' : 's'}</a></div>` : ''}
    </div>
  </div>`;
}
function projectBuildHtml(p){
  if(!p) return '';
  const pics = (Array.isArray(p.pics) ? p.pics : []).filter(x => x && safeUrl(x.url));
  const vids = Array.isArray(p.videos) ? p.videos : [];
  const videos = vids.map(videoHtml).filter(Boolean), vlinks = vids.map(videoLinkHtml).filter(Boolean);
  const media = (pics.length ? galleryHtml(pics, p.title || 'Project') : '')
    + (videos.length ? `<div class="pf-videos"${pics.length ? ' style="margin-top:14px"' : ''}>${videos.join('')}</div>` : '')
    + (vlinks.length ? `<div class="pf-ldocs" style="margin-top:10px">${vlinks.join('')}</div>` : '');
  const docs = [...(Array.isArray(p.docs) ? p.docs : []), ...(Array.isArray(p.other_docs) ? p.other_docs : [])];
  return (media ? section('Pictures and videos', media, ' id="build"') : '')
    + section('Documents', docChips(docs))
    + section('Parts used', partsTableHtml(p.parts));
}
/* who shows on the club page: approved people, and everyone listed before
   approvals existed (no status). Pending and denied stay off. */
function livePeople(list){
  /* no approval (2026-12-26): everyone the project lists shows, except an
     invite to an account not yet accepted (2026-12-01) and anyone staff denied before */
  return (Array.isArray(list) ? list : []).filter(t => t && ((t.name || '').trim() || (t.handle || '').trim()) && t.status !== 'Denied' && !(t.handle && t.confirmed === false));
}
/* Team Members (2026-11-27; it was Officers & Members): every approved team
   member by name. Officers are gone. */
function officersHtml(co){
  const members = livePeople(co.members);
  if(!members.length) return '';
  /* a plain list, no dropdown (2026-12-01); names only, no links: team
     members do not get pages of their own (Jacob, 2026-12-18) */
  return section(`Team Members \u00b7 ${members.length}`, `<ul class="pf-members-list">${members.map(m =>
        `<li>${escapeHtml((m.name || m.handle || '').trim())}${(m.role || '').trim() ? ` <span class="pf-member-role">${escapeHtml(m.role.trim())}</span>` : ''}</li>`).join('')}</ul>`, ' id="officers"');
}
/* the student's side: skills they typed, badges they earned, projects they are on */
function badgeIcon(kind){
  if(kind === 'member') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
  return kind === 'lead'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.85 6.1 6.65.8-4.9 4.6 1.25 6.6L12 17.4l-5.85 3.3 1.25-6.6-4.9-4.6 6.65-.8z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4.5 19.5 9.5 9 20H4v-5z"/><path d="m12.5 6.5 5 5"/></svg>';
}
function personClubSections(p){
  let html = '';
  const skills = (Array.isArray(p.skills) ? p.skills : []).map(s => String(s || '').trim()).filter(Boolean);
  if(skills.length) html += section('Technical Skills', `<div class="pf-skills">${skills.map(s => `<span class="pf-skill">${escapeHtml(s)}</span>`).join('')}</div>`);
  if(p.show_clubs === false) return html;
  const roles = Array.isArray(p.club_roles) ? p.club_roles : [];
  const projects = (Array.isArray(p.club_projects) ? p.club_projects : []).filter(x => x && x.title);
  /* the badge text and colour staff set in Club Admin (2026-10-28) */
  const HEX = /^#[0-9a-f]{6}$/i;
  const bText = r => HEX.test(r.color || '') ? '<b style="color:' + r.color + '">' : '<b>';
  const pills = roles.map(r => r.kind === 'member'
      ? `<a class="pf-badge pf-badge-member" href="${handleLink(r.handle)}"><span class="pf-badge-k">${badgeIcon('member')}Member</span>${bText(r)}${escapeHtml(r.badge || r.name || '')}</b><span>${escapeHtml(r.badge && r.badge !== r.name ? r.name + (r.college_name ? ', ' + r.college_name : '') : r.college_name || '')}</span></a>`
      : `<a class="pf-badge pf-badge-lead" href="${handleLink(r.handle)}"><span class="pf-badge-k">${badgeIcon('lead')}Leadership</span>${bText(r)}${escapeHtml(r.badge || r.role || 'Officer')}</b><span>${escapeHtml(r.name || '')}${r.college_name ? `, ${escapeHtml(r.college_name)}` : ''}</span></a>`)
    .concat(projects.map(x => {
      const c = x.companies || {};
      const me = (Array.isArray(x.team) ? x.team : []).find(t => t && String(t.handle || '').toLowerCase() === String(p.handle || '').toLowerCase()) || {};
      return `<a class="pf-badge pf-badge-proj" href="${handleLink(c.handle)}#project-${escapeHtml(String(x.id))}"><span class="pf-badge-k">${badgeIcon('proj')}Project</span><b>${escapeHtml(x.title)}</b><span>${escapeHtml(me.role || '')}${me.role && c.name ? ' at ' : ''}${escapeHtml(c.name || '')}</span></a>`;
    }));
  if(pills.length) html += section('Badges', `<div class="pf-badges">${pills.join('')}</div><p class="pf-note">Badges are awarded by the project pages that list this person, not written here.</p>`);
  if(projects.length) html += section('Projects', `<div class="pf-showcase pf-showcase-mini">${projects.map(x => {
      const c = Object(x.companies);   // no brace literal: tools/check.js scans braces inside templates
      const cover = safeUrl(x.cover_url);
      const me = (Array.isArray(x.team) ? x.team : []).find(t => t && String(t.handle || '').toLowerCase() === String(p.handle || '').toLowerCase()) || {};
      return `<a class="pf-project pf-project-link" href="${handleLink(c.handle)}#project-${escapeHtml(String(x.id))}">
        ${cover ? `<img class="pf-project-cover" src="${escapeHtml(cover)}" alt="${escapeHtml(x.title)}" loading="lazy">` : ''}
        <div class="pf-project-body"><h3 class="pf-project-t">${escapeHtml(x.title)}${x.year ? `<span class="pf-year">${escapeHtml(String(x.year))}</span>` : ''}</h3>
        ${me.role ? `<p class="pf-project-role">${escapeHtml(me.role)}</p>` : ''}
        <p class="pf-note">${escapeHtml(c.name || '')}${c.college_name ? `, ${escapeHtml(c.college_name)}` : ''}</p></div></a>`;
    }).join('')}</div>`);
  return html;
}
/* the printable resume page for anyone with something on their profile */
function resumeExportHtml(p){
  const has = p && (p.title || p.bio || (p.credentials || []).length || (p.skills || []).length || (p.keywords || []).length);
  return has ? `<a class="btn btn-outline pf-cta-2" href="/resume?u=${encodeURIComponent(String(p.handle || '').toLowerCase())}">Export resume (PDF)</a>` : '';
}

/* A person's profile with no company row behind it (accounts older than the
   one-account model). */
function personProfile(p, staffRun){
  const name = p.display_name || p.handle;
  document.title = name + ' | Profile | Circuits.com';
  setMeta('description', name + ' on Circuits.com.');
  return `
  ${coverHtml('', name)}
  <div class="pf-head pf-head-covered">
    <div class="pf-logo pf-photo">${p.photo_url ? `<img src="${escapeHtml(p.photo_url)}" alt="${escapeHtml(name)}">` : avatarSvg()}</div>
    <div class="pf-id">
      <h1>${escapeHtml(name)}</h1>
      <p class="pf-tagline">circuits.com/${escapeHtml(p.handle)}</p>
    </div>
  </div>
  <div class="pf-layout"><div class="pf-main">
    ${(personExperience(p) + personClubSections(p)) || section('About', `<p class="pf-prose">This is a Circuits.com profile.</p>`)}
  </div>
  <aside class="pf-side">
    <div class="pf-side-card">
      ${linkBoxHtml(p.handle, { slug: '', name: name })}
      ${resumeExportHtml(p)}
    </div>
    <p class="pf-claim">Is this you? <a href="/portal">Sign in</a> to manage your profile.</p>
  </aside></div>`;
}

async function initProfile(){
  const handle = profileHandle();
  const root = document.getElementById('profile-body');
  if(!handle){ root.innerHTML = notFound(''); return false; }

  /* One namespace, one kind of account (2026-09-03): every account has a
     profiles row (the person) and usually a companies row that shares the
     address (the page, the listings, the jobs). The company page is drawn
     when that row exists, with the person's experience folded in; an address
     with only a profiles row (older accounts) gets the plain person page.
     A failed lookup must never reach notFound(), that page tells the visitor
     the address is free to claim, and this address may well belong to someone. */
  let co, person;
  try {
    [co, person] = await Promise.all([fetchCompanyByHandle(handle), fetchProfileByHandle(handle)]);
    if(person && typeof fetchTalentKeywords === 'function') person.keywords = await fetchTalentKeywords(person.user_id);
    /* badges and projects come from club pages, never from the person's own
       row; one switch on the profile (show_clubs) hides them all */
    if(person && person.show_clubs !== false){
      const [roles, projects] = await Promise.all([
        typeof fetchClubRoles === 'function' ? fetchClubRoles(person.handle).catch(() => []) : [],
        typeof fetchProjectsForHandle === 'function' ? fetchProjectsForHandle(person.handle).catch(() => []) : []]);
      person.club_roles = roles || []; person.club_projects = projects || [];
    } else if(person){ person.club_roles = []; person.club_projects = []; }
  } catch(err){
    console.error('profile lookup failed', err);
    root.innerHTML = loadErrorHtml('circuits.com/' + handle);
    return false;
  }
  if(!co){
    if(person){
      /* the Circuits.com mark on an admin's own page, same database-decided
         rule as on staff-run company profiles */
      const staffRun = await profileRunByStaff(person.handle).catch(() => false);
      root.innerHTML = personProfile(person, staffRun); wireCopyLink(); return true;
    }
    root.innerHTML = notFound(handle);
    return false;
  }

  const slug = co.slug;   // internal key: everything else still hangs off this
  const isClub = co.kind === 'club';
  const [kws, staffRun, jobs, projects] = await Promise.all([
    fetchCompanyKeywords(slug), companyRunByStaff(slug), fetchCompanyJobs(slug),
    isClub && typeof fetchProjects === 'function' ? fetchProjects(slug).catch(() => []) : []
  ]);
  /* Buyer reviews are off the site (Jacob, 2026-09-03). The rows, reviewForm()
     and submitReview stay dormant in case they come back. */
  const reviews = [];

  const docs = [];
  const seenDoc = new Set();
  for(const k of kws) for(const d of (Array.isArray(k.docs) ? k.docs : []))
    if(d && d.url && !seenDoc.has(d.url)){ seenDoc.add(d.url); docs.push(d); }

  const avg = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;
  const site = safeUrl(co.website);

  /* Profile Title (2026-10-28): a student heads the page with their own
     name, a business with the company's; a club is always the club */
  const heading = !isClub && co.title_source === 'contact' && (co.contact || '').trim() ? co.contact.trim() : co.name;
  document.title = heading + ' | Profile | Circuits.com';
  setMeta('description', (co.tagline || co.description || (co.name + ' on the Circuits.com directory.')).slice(0, 155));

  /* ---- hero ---- */
  const logo = isLogoUrl(co.logo)
    ? `<img src="${escapeHtml(co.logo)}" alt="${escapeHtml(co.name)} logo">`
    : avatarSvg();

  /* a banner sits behind every logo (Jacob, 2026-09-03): the company's own
     picture if it uploaded one, otherwise the site's default drawn in CSS,
     with the head overlapping its bottom edge so the logo stands on it */
  const cover = isLogoUrl(co.cover_url) ? co.cover_url : '';
  CLUB_PROJECTS = isClub ? (projects || []) : [];
  /* a project has a banner too (2026-12-18) */
  let html = coverHtml(cover, co.name) + (isClub ? projectHeroHtml(co) : `
  <div class="pf-head pf-head-covered">
    <div class="pf-logo">${logo}</div>
    <div class="pf-id">
      <h1>${escapeHtml(heading)}</h1>
      ${co.tagline ? `<p class="pf-tagline">${escapeHtml(co.tagline)}</p>`
        : person && person.title ? `<p class="pf-tagline">${escapeHtml(person.title)}</p>` : ''}
      <div class="pf-meta">
        ${reviews.length ? `<span class="pf-rating">${stars(avg)} ${avg.toFixed(1)} <i>(${reviews.length})</i></span>` : ''}
        ${fitsLine(co.address, 60) ? `<span class="pf-chip">${iconHtml('Address')}${escapeHtml(co.address)}</span>` : ''}
        ${/^\d{4}$/.test((co.founded || '').trim()) ? `<span class="pf-chip">${iconHtml('Founded')}Est. ${escapeHtml(co.founded.trim())}</span>` : ''}
        ${fitsLine(co.employees, 20) ? `<span class="pf-chip">${iconHtml('Employees')}${escapeHtml(co.employees)} employees</span>` : ''}
      </div>
    </div>
  </div>`) + `
  <div class="pf-layout"><div class="pf-main">`;

  /* only the owner and staff can open a project waiting for approval (2026-12-18) */
  if(isClub && co.club_status !== 'Approved') html += `<p class="pf-pending-note">Waiting for Circuits.com to approve this project. Only you and Circuits.com can see this page until then.</p>`;
  /* ---- about ---- */
  html += section('About ' + co.name, co.description
    ? `<p class="pf-prose">${escapeHtml(co.description).replace(/\n+/g, '</p><p class="pf-prose">')}</p>` : '');

  /* ---- a club page (Jacob's hiring brief, 2026-09-29): who it is for, what
     it has built, who runs it. Each section draws only when it has content. */
  /* order (Jacob, 2026-10-28): the showcase right under About, then
     Officers & Members, then the Promo Hub */
  /* a project: the build (its oldest row, the one the dashboard edits), then the team (2026-12-01) */
  if(isClub) html += projectBuildHtml((projects || []).filter(p => p && p.published !== false).slice(-1)[0]) + officersHtml(co);

  /* ---- keywords ----
     The badge belongs against the keyword it applies to, "PCB Design
     (Authorized)", not "Jacob (Authorized)".

     It is also a PAID label the company chose for itself, so it is marked as
     one. A buyer deciding who to trust must be able to tell the difference
     between this and a certification somebody actually assessed. The wording
     is deliberately plain; a subtle visual difference alone would not do it. */
  /* Only explain the star when there is a star to explain. fetchCompanyKeywords
     already drops paused and unapproved listings, so a banner here is a live
     sponsorship, a company with none never sees a note about one. */
  /* Each tag walks the visitor to the results page for that keyword and
     highlights this company's row there (?hl= picks it out), the listing is
     where the position, the sponsor banner and the quote button live. */
  const anyBanner = kws.some(k => k.banner);
  /* a club's keywords live in the club search (2026-10-28) */
  const kwHref = k => isClub ? '/clubs?q=' + encodeURIComponent(k.keyword) : `/results?q=${encodeURIComponent(k.keyword)}&hl=${encodeURIComponent(slug)}`;
  /* Parts Keywords (2026-12-13) are their own platform: their own section,
     searched on the Global Parts Directory */
  const dirKws = kws.filter(k => !k.is_part), partKws = kws.filter(k => k.is_part);
  html += section(isClub ? 'Keywords' : 'Keyword Listings', dirKws.length
    ? `<div class="kw-tags pf-kws">${dirKws.map(k =>
        `<a class="kw-tag${k.banner ? ' kw-sponsored' : ''}" href="${kwHref(k)}"${k.banner ? ` title="${SPONSOR_TITLE}"` : ''}>${escapeHtml(k.keyword)}${k.banner ? starHtml() : ''}`
        + badgeHtml(k.badge, 'kw-lb')
        + `</a>`
      ).join('')}</div>`
      + (anyBanner ? `<p class="pf-note">A starred keyword is one this company exclusively sponsors: its banner stands above that keyword's results.</p>` : '')
    : '');
  if(partKws.length) html += section('Parts', `<div class="kw-tags pf-kws">${partKws.map(k =>
      `<a class="kw-tag" href="/parts?q=${encodeURIComponent(k.keyword)}">${escapeHtml(k.keyword)}</a>`).join('')}</div>`);

  /* Listing documents deliberately do NOT get their own section here, they
     belong to the keyword listing, not the profile. The only place one may
     surface is as evidence behind a certification below. */

  /* ---- one section per keyword listing (2026-09-02) ----
     Certifications, team, gallery and buyer reviews belong to the listing, not
     the company: a distributor's "PCB Assembly" listing shows its IPC people
     and its line photos; its "Connectors" listing shows something else. */
  const byListing = {};
  for(const r of reviews) (byListing[r.application_id || ''] = byListing[r.application_id || ''] || []).push(r);
  const certDoc = (ldocs, name) => ldocs.find(d =>
    (d.name || '').toLowerCase().includes((name || '').toLowerCase().slice(0, 12)) && (name || '').length > 3);
  for(const k of kws){
    const ldocs = (Array.isArray(k.docs) ? k.docs : []).filter(d => d && d.url);
    /* a picture attached to the listing is a picture, not a file to download
       (Jacob, 2026-09-22): it joins the gallery, named after its file */
    const files = ldocs.filter(d => !isImageUrl(d.url));
    const gallery = ldocs.filter(d => isImageUrl(d.url)).map(d => ({ url: d.url, caption: String(d.name || '').replace(/\.[a-z0-9]+$/i, '') }))
      .concat(Array.isArray(k.gallery) ? k.gallery.filter(g => g && g.url) : []);
    const certs = (Array.isArray(k.certifications) ? k.certifications : []).filter(c => c && (c.name || '').trim());
    const team = (Array.isArray(k.team) ? k.team : []).filter(t => t && ((t.name || '').trim() || t.photo));
    const rv = byListing[k.id] || [];
    let inner = '';
    if(k.description) inner += `<p class="pf-prose">${escapeHtml(k.description)}</p>`;
    if(files.length) inner += `<p class="pf-ldocs">${files.map(d =>
      `<a class="doc-link" href="${escapeHtml(safeUrl(d.url))}" target="_blank" rel="noopener nofollow ugc">${escapeHtml(d.name || 'Document')}</a>`).join(' ')}</p>`;
    if(gallery.length) inner += `<h3 class="pf-sub">Gallery</h3><div class="pf-gallery">${gallery.map(g =>
        `<figure><img src="${escapeHtml(g.url)}" alt="${escapeHtml(g.caption || co.name)}" loading="lazy"
           data-full="${escapeHtml(g.url)}" data-cap="${escapeHtml(g.caption || '')}">
         ${g.caption ? `<figcaption>${escapeHtml(g.caption)}</figcaption>` : ''}</figure>`).join('')}</div>`;
    /* Certifications are typed in by the company. Nobody at Circuits.com checks
       them, so the tooltip says whose claim it is and the row points at the
       evidence when a matching certificate is attached to this listing. */
    if(certs.length) inner += `<h3 class="pf-sub">Certifications &amp; Approvals</h3>
      <ul class="pf-certs" title="Listed by the company. Circuits.com has not checked these.">${certs.map(c => {
        const doc = certDoc(ldocs, c.name);
        return `<li><b>${escapeHtml(c.name.trim())}</b>`
          + (c.issuer ? `, ${escapeHtml(c.issuer)}` : '')
          + (c.year ? ` (${escapeHtml(String(c.year))})` : '')
          + (doc ? ` <a class="doc-link" href="${escapeHtml(safeUrl(doc.url))}" target="_blank" rel="noopener nofollow ugc">certificate</a>` : '')
          + `</li>`;
      }).join('')}</ul>`;
    if(team.length) inner += `<h3 class="pf-sub">Team</h3><div class="pf-team">${team.map(t => `
        <div class="founder-card">
          <div class="founder-avatar">${t.photo ? `<img src="${escapeHtml(t.photo)}" alt="${escapeHtml(t.name || '')}">` : escapeHtml((t.name || '?').slice(0, 1).toUpperCase())}</div>
          <div><div class="founder-name">${escapeHtml(t.name || '')}</div>
          <div class="founder-role">${escapeHtml(t.role || '')}</div>
          ${t.email ? `<a class="founder-line" href="mailto:${escapeHtml(t.email)}">${escapeHtml(t.email)}</a>` : ''}</div>
        </div>`).join('')}</div>`;
    if(rv.length) inner += `<h3 class="pf-sub">Buyer Reviews</h3><div class="pf-reviews">${rv.map(r => `
      <div class="pf-review">
        <div class="pf-review-head">${stars(r.rating)} <b>${escapeHtml(r.author_name)}</b>
          <span class="pf-note">${new Date(r.created_at).toLocaleDateString()}</span></div>
        <p>${escapeHtml(r.body)}</p>
        ${r.reply ? `<div class="pf-reply"><b>${escapeHtml(co.name)} replied:</b> ${escapeHtml(r.reply)}</div>` : ''}
      </div>`).join('')}</div>`;
    if(!inner) continue;
    html += `<section class="pf-sec pf-listing" id="kw-${escapeHtml(k.id)}">
      <h2 class="pf-sec-h"><a href="${kwHref(k)}" class="tc">${escapeHtml(k.keyword)}</a>${k.banner ? starHtml() : ''}${badgeHtml(k.badge, 'kw-lb')}</h2>
      ${inner}</section>`;
  }

  /* ---- Jobs Posted: the live roles this company has posted (Jacob,
     2026-09-03: "add any jobs posted to the profile"), each on the Job Board
     where it sits (2026-09-15). ---- */
  if(jobs.length) html += section('Jobs Posted', `<div class="pf-jobs">${jobs.map(j => `
      <div class="pf-job">
        <div><b>${escapeHtml(j.title)}</b>${j.location ? ` <span class="pf-note">${escapeHtml(j.location)}</span>` : ''}
          ${(j.keywords || []).length ? `<div class="kw-tags">${j.keywords.map(k => `<a class="kw-tag" href="/jobs?q=${encodeURIComponent(k)}">${escapeHtml(k)}</a>`).join('')}</div>` : ''}</div>
        <a class="mini-btn" href="/jobs">View on Job Board</a>
      </div>`).join('')}</div>`, ' data-box="1"');   // its own box (Jacob, 2026-09-14)

  /* ---- the person behind the account: experience from the Seeking
     Employment tab, public bits only (name and picture are the page's own) ---- */
  if(person) html += personExperience(person) + personClubSections(person);

  /* The in-page quote form is OFF (Jacob, 2026-08-21: "Request a quote part
     of the profile should be removed. Just make it provide their emails and
     stuff"). rfqForm() and its wiring stay below, dormant, in case it comes
     back, buyers now reach the company by the contact details themselves. */

  /* ---- sidebar: one place for everything a buyer needs to act ---- */
  /* Get in touch is the same box on a company and a project (Jacob,
     2026-12-18): the email button, contact rows and social links. A project
     keeps Share this project for copying its address. */
  const touchRows = `
      <div class="pf-rows">
        ${fitsLine(co.contact, 80) ? row('Contact', co.contact) : ''}
        ${looksPhone(co.phone) ? row('Phone', co.phone, { href: 'tel:' + co.phone.replace(/[^\d+]/g, ''), id: 'pf-phone' }) : ''}
        ${looksEmail(co.email) ? row('Email', co.email, { href: 'mailto:' + co.email.trim(), id: 'pf-email' }) : ''}
        ${site ? row('Website', site.replace(/^https?:\/\//, '').replace(/\/$/, ''), { href: site, id: 'pf-site', ext: true }) : ''}
        ${fitsLine(co.address, 120) ? row('Address', co.address) : ''}
      </div>
      ${socialLinks(co.socials)}`;
  const emailCta = looksEmail(co.email)
    ? `<a class="btn btn-primary pf-cta" id="pf-email-cta"
         href="mailto:${escapeHtml(co.email.trim())}?subject=${encodeURIComponent('Enquiry via Circuits.com: ' + co.name)}">Email ${escapeHtml(co.name)}</a>`
    : '';
  html += `</div><aside class="pf-side">
    <div class="pf-side-card">
      <h2 class="pf-sec-h">Get in touch</h2>
      ${emailCta}
      ${isClub ? '' : linkBoxHtml(co.handle, co)}
      ${!isClub && person ? resumeExportHtml(person) : ''}${touchRows}
    </div>
    ${isClub ? `<div class="pf-side-card">
      <h2 class="pf-sec-h">Share this project</h2>
      ${linkBoxHtml(co.handle, co)}
    </div>` : ''}

  </aside></div>
  <p class="pf-source">Details, certifications and badges on this page are supplied by the company.
    <a href="/terms#what-we-check">What Circuits.com checks</a></p>`;

  root.innerHTML = html;
  jsonLd(co, avg, reviews.length, site);
  wireProfile(slug, co);
  return true;
}

/* openLightbox lives in app.js now: the Job Board opens pictures too. */

function socialLinks(socials){
  const s = socials && typeof socials === 'object' ? socials : {};
  const links = SOCIALS.filter(([k]) => safeUrl(s[k]))
    .map(([k, label]) => `<a class="web-link" href="${escapeHtml(safeUrl(s[k]))}" target="_blank" rel="noopener nofollow ugc">${iconHtml(k)}${label}</a>`);   // hyperlink blue (Jacob, 2026-10-12)
  return links.length ? `<div class="pf-socials">${links.join('')}</div>` : '';
}

function reviewForm(appId){
  return `
  <form class="pf-form review-form" data-app="${escapeHtml(appId)}" autocomplete="off">
    <h3>Leave a Review</h3>
    <div class="form-row">
      <div class="auth-field"><label>Your name</label><input class="rv-name" type="text" required maxlength="80"></div>
      <div class="auth-field"><label>Your email <span class="pf-note">(not published)</span></label><input class="rv-email" type="email" required></div>
      <div class="auth-field"><label>Rating</label>
        <select class="rv-rating">${[5,4,3,2,1].map(n => `<option value="${n}">${'★'.repeat(n)} (${n})</option>`).join('')}</select>
      </div>
    </div>
    <div class="auth-field"><label>Your experience</label><textarea class="rv-body" rows="4" maxlength="1500" required></textarea></div>
    <div class="err-msg rv-msg"></div>
    <button class="mini-btn green" type="submit">Submit review</button>
    <p class="pf-note">Reviews are checked by Circuits.com before they appear.</p>
  </form>`;
}

function rfqForm(co){
  return `
  <section class="pf-sec" id="rfq">
    <h2 class="pf-sec-h">Request a quote from ${escapeHtml(co.name)}</h2>
    <form class="pf-form" id="rfq-form" autocomplete="off">
      <div class="form-row">
        <div class="auth-field"><label>Your name *</label><input id="rq-name" type="text" required maxlength="80"></div>
        <div class="auth-field"><label>Your email *</label><input id="rq-email" type="email" required></div>
        <div class="auth-field"><label>Company</label><input id="rq-company" type="text" maxlength="120"></div>
      </div>
      <div class="form-row">
        <div class="auth-field"><label>Phone</label><input id="rq-phone" type="text" maxlength="40"></div>
        <div class="auth-field"><label>Part number</label><input id="rq-pn" type="text" maxlength="80"></div>
        <div class="auth-field"><label>Quantity</label><input id="rq-qty" type="text" maxlength="40"></div>
      </div>
      <div class="auth-field"><label>What do you need? *</label><textarea id="rq-body" rows="5" maxlength="4000" required></textarea></div>
      <div id="rq-msg" class="err-msg"></div>
      <button class="btn btn-primary" type="submit" id="rq-submit">Send request</button>
      <p class="pf-note">Your request goes straight to this supplier. Circuits.com never charges buyers.</p>
    </form>
  </section>`;
}

function notFound(handle){
  return `<div class="empty"><div class="big">No profile at circuits.com/${escapeHtml(handle)}</div>
    <p>That name is not taken yet. <a href="/join">Claim it here</a>, or <a href="/">search for a company</a>.</p></div>`;
}

function setMeta(name, content){
  let m = document.querySelector(`meta[name="${name}"]`);
  if(!m){ m = document.createElement('meta'); m.name = name; document.head.appendChild(m); }
  m.content = content;
}

/* Organization + AggregateRating structured data so the profile can win a
   rich result rather than a plain blue link. */
function jsonLd(co, avg, count, site){
  /* a generated page already carries ProfilePage + Organization in its HTML
     (tools/build-profiles.js); a second Organization would only compete with it */
  if(document.querySelector('script[data-static-profile]')) return;
  const data = {
    '@context': 'https://schema.org', '@type': 'Organization',
    name: co.name,
    url: 'https://circuits.com/' + co.handle,
    description: co.description || co.tagline || undefined,
    logo: isLogoUrl(co.logo) ? co.logo : undefined,
    sameAs: site ? [site] : undefined,
    telephone: co.phone || undefined,
    email: co.email || undefined,
    address: co.address || undefined
  };
  if(count) data.aggregateRating = { '@type': 'AggregateRating', ratingValue: avg.toFixed(1), reviewCount: count };
  const s = document.createElement('script');
  s.type = 'application/ld+json';
  s.textContent = JSON.stringify(data, (k, v) => v === undefined ? undefined : v);
  document.head.appendChild(s);
}

function wireProfile(slug, co){
  trackEvent(slug, 'view');

  /* a thumbnail opens its project card; a badge's link (#project-<id>) opens it on arrival */
  document.querySelectorAll('.pf-tile[data-pj]').forEach(t =>
    t.addEventListener('click', () => openProjectCard(CLUB_PROJECTS[+t.dataset.pj], co)));
  const want = (location.hash || '').match(/^#project-(.+)$/);
  if(want){ const i = CLUB_PROJECTS.findIndex(p => String(p.id) === decodeURIComponent(want[1])); if(i >= 0) openProjectCard(CLUB_PROJECTS[i], co); }

  /* a project's build pictures open full size (2026-12-01) */
  document.querySelectorAll('#build .bd-shot').forEach(b => b.addEventListener('click', () => openLightbox(b.dataset.full, b.dataset.cap)));
  /* Gallery photos open full size, a 140px thumbnail of a warehouse tells a
     buyer nothing. */
  document.querySelectorAll('.pf-gallery img[data-full]').forEach(img => {
    img.addEventListener('click', () => openLightbox(img.dataset.full, img.dataset.cap));
  });

  wireCopyLink();
  wireSave();

  /* Everything below needs `slug` and `co`, so it belongs to wireProfile. It
     once sat in wireCopyLink() because that function was missing its closing
     brace, which put the quote form out of reach of the company it was for:
     every request threw on `slug` and the buyer was told it had not sent. */
  const hit = (id, kind) => { const el = document.getElementById(id); if(el) el.addEventListener('click', () => trackEvent(slug, kind)); };
  hit('pf-site', 'website'); hit('pf-phone', 'phone'); hit('pf-email', 'email');
  hit('pf-email-cta', 'email');
  document.querySelectorAll('[data-doc]').forEach(a => a.addEventListener('click', () => trackEvent(slug, 'doc')));

  const open = document.getElementById('rfq-open');
  if(open) open.addEventListener('click', () => {
    document.getElementById('rfq').scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('rq-name').focus({ preventScroll: true });
  });

  /* The Request a Quote buttons on the results page link here as /handle#rfq.
     The browser resolves that hash while the page is still empty, this profile
     is rendered after the data arrives, so the jump silently does nothing.
     Land the buyer on the form now that it exists. */
  if(location.hash === '#rfq'){
    const sec = document.getElementById('rfq');
    if(sec){
      sec.scrollIntoView({ block: 'start' });
      const first = document.getElementById('rq-name');
      if(first) first.focus({ preventScroll: true });
    }
  }

  const rf = document.getElementById('rfq-form');
  armSpamTrap(rf);
  if(rf) rf.addEventListener('submit', async e => {
    e.preventDefault();
    if(looksLikeSpam(rf)){ fakeSuccess(rf, 'Request sent.'); return; }
    const v = id => (document.getElementById(id).value || '').trim();
    const msg = document.getElementById('rq-msg');
    if(!isValidEmail(v('rq-email'))){ msg.textContent = 'Please enter a valid email address.'; return; }
    if(v('rq-phone') && !isValidPhone(v('rq-phone'))){ msg.textContent = 'Please enter a valid phone number (at least 10 digits), or leave it blank.'; return; }
    const btn = document.getElementById('rq-submit');
    btn.disabled = true; msg.textContent = '';
    try{
      const sent = await submitInquiry(slug, {
        name: v('rq-name'), email: v('rq-email'), company: v('rq-company'), phone: v('rq-phone'),
        part_number: v('rq-pn'), quantity: v('rq-qty'), body: v('rq-body'),
        subject: 'Quote request via Circuits.com'
      });
      trackEvent(slug, 'rfq');

      /* The supplier themselves, the whole point of the product. Goes through
         our own sending service because FormSubmit can only deliver to
         addresses that have confirmed themselves, which a customer's address
         has not. Deliberately not awaited: the request is already saved and
         will appear in their portal regardless. */
      /* the token comes back from the insert and is the buyer's only route to
         this conversation later, it goes into their confirmation email */
      notifySupplier(slug, {
        name: v('rq-name'), email: v('rq-email'), company: v('rq-company'),
        phone: v('rq-phone'), part_number: v('rq-pn'), quantity: v('rq-qty'), body: v('rq-body')
      }, sent && sent.token);

      /* and the founders, so nothing is missed while the above beds in */
      sendFounderEmail('New quote request: ' + co.name, {
        supplier: co.name, supplier_email: co.email || '(none)', name: v('rq-name'),
        email: v('rq-email'), company: v('rq-company') || '(none)', phone: v('rq-phone') || '(none)',
        part_number: v('rq-pn') || '(none)', quantity: v('rq-qty') || '(none)', message: v('rq-body')
      }, 'Thanks, your quote request has been sent to ' + co.name + ' via Circuits.com. They typically reply directly to this email address.');
      /* Say where the answer will arrive. "They will reply directly" was true
         only if the supplier used their email client; a reply sent from the
         portal now reaches the buyer too, and this is the page it lands on. */
      rf.innerHTML = '<div class="success show">Request sent to ' + escapeHtml(co.name) + '.'
        + ' We have emailed you a copy'
        + (sent && sent.token ? ' with a link to follow the conversation' : '')
        + '. Their reply arrives at ' + escapeHtml(v('rq-email')) + '.</div>';
    }catch(err){
      btn.disabled = false;
      msg.textContent = rateLimitMessage(err)
        || 'Sorry, that didn’t send. Please try again or email the supplier directly.';
    }
  });

  /* one review form per listing that allows reviews */
  document.querySelectorAll('form.review-form').forEach(rv => {
    armSpamTrap(rv);
    rv.addEventListener('submit', async e => {
      e.preventDefault();
      if(looksLikeSpam(rv)){ fakeSuccess(rv, 'Thanks. Your review is with our team for checking.'); return; }
      const v = cls => (rv.querySelector('.' + cls).value || '').trim();
      const msg = rv.querySelector('.rv-msg');
      if(!isValidEmail(v('rv-email'))){ msg.textContent = 'Please enter a valid email address.'; return; }
      try{
        await submitReview(slug, { application_id: rv.dataset.app, name: v('rv-name'), email: v('rv-email'), rating: +v('rv-rating'), body: v('rv-body') });
        rv.innerHTML = '<div class="success show">Thanks. Your review is with our team for checking.</div>';
      }catch(err){
        msg.textContent = rateLimitMessage(err) || 'Sorry, that didn’t send. Please try again.';
      }
    });
  });
}

/* ---- saved profiles ----
   A buyer comparing five distributors needs somewhere to put them, and making
   them create an account first would lose most of them. This lives in their
   own browser: no account, no server, nothing sent to us, so it is not
   tracking and needs no consent. The trade-off is honest and stated, it does
   not follow them to another device. */
const SAVED_KEY = 'cx_saved';

function savedList(){
  try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); return Array.isArray(v) ? v : []; }
  catch(e){ return []; }
}
function isSaved(slug){ return savedList().some(c => c.slug === slug); }
function toggleSaved(entry){
  const list = savedList();
  const i = list.findIndex(c => c.slug === entry.slug);
  if(i >= 0) list.splice(i, 1);
  else list.unshift({ slug: entry.slug, handle: entry.handle, name: entry.name, at: Date.now() });
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 50))); }
  catch(e){ console.warn('could not save', e); }   // private mode, quota, etc.
  return i < 0;
}

function wireSave(){
  const btn = document.getElementById('pf-save');
  if(!btn) return;
  const entry = { slug: btn.dataset.slug, handle: btn.dataset.handle, name: btn.dataset.name };
  const note = document.getElementById('pf-save-note');
  /* say where it went (Jacob, 2026-09-22): the Saved profiles strip that sits
     above every search result on this browser */
  const paint = () => {
    const on = isSaved(entry.slug);
    btn.textContent = on ? 'Saved ✓' : (btn.dataset.label || 'Save this Profile');
    btn.classList.toggle('is-saved', on);
    btn.title = on
      ? 'Saved in this browser only. Click to remove.'
      : 'Keeps this profile in a list in this browser. No account needed.';
    if(note){
      note.hidden = !on;
      note.innerHTML = on ? 'Saved. You will find it under <b>Saved profiles</b> at the top of every search result on this browser.' : '';
    }
  };
  btn.addEventListener('click', e => { e.preventDefault(); toggleSaved(entry); paint(); });
  paint();
}

/* Copy the short link, this is what goes on adverts and email signatures.
   Person profiles need it too, and they never reach wireProfile(). */
function wireCopyLink(){
  const copy = document.getElementById('pf-copy');
  if(copy) copy.addEventListener('click', async e => {
    e.preventDefault();
    try{
      await navigator.clipboard.writeText(copy.dataset.url);
      copy.textContent = 'Copied ✓';
    }catch(err){
      /* clipboard blocked (http, permissions), select it so Ctrl+C still works */
      const url = copy.closest('.pf-linkbox') && copy.closest('.pf-linkbox').querySelector('.pf-url');
      if(url){ const r = document.createRange(); r.selectNodeContents(url); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
      copy.textContent = 'Press Ctrl+C';
    }
    setTimeout(() => { copy.textContent = copy.dataset.label || 'Copy this Profile'; }, 2200);
  });
}
