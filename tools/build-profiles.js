#!/usr/bin/env node
/* Generates circuits.com/<handle> for every company with a live listing, and
   refreshes sitemap.xml. GitHub Pages has no rewrites, so a real file has to
   exist at the repo root for each vanity URL.

   Run from the repo root:  node tools/build-profiles.js
   Re-run after approving, removing or renaming listings, then commit.
   It refuses to drop a page or profile URL that is in the current sitemap;
   pass --force when that is really what you want (a page retired). Keyword
   result pages come and go with their listings and may drop on their own,
   a few at a time (2026-12-11: one keyword leaving stopped the nightly build
   for three days).

   Reads through the public anon key, same data any visitor can already see. */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SUPABASE_URL = 'https://ghpruernzhjwsgsezdyn.supabase.co';
const SUPABASE_KEY = 'sb_publishable_zmOQinynNkuWdHUeHrFdDA_y6UnLyL4';
const SITE = 'https://circuits.com';
const ROOT = path.join(__dirname, '..');
const FORCE = process.argv.includes('--force');
/* --data <file.json>: build from a saved {live, companies, keywords} snapshot
   instead of asking Supabase, for when the machine running this cannot reach
   it. The snapshot holds what the three requests below read. */
const DATA = (i => i > 0 ? process.argv[i + 1] : '')(process.argv.indexOf('--data'));

/* Which root files this script created last time. Only these may be deleted, without it, a stale handle could take about.html with it on cleanup. */
const MANIFEST = path.join(__dirname, '.generated-profiles.json');

/* Every hand-written page that search engines may index, as [url, file].
   tools/check.js holds this list against the pages themselves, so a new
   public page that is left out here fails the checks instead of silently
   dropping out of the sitemap on the next run (SEO audit, 2026-11-10).
   /browse exists but is hidden for now (no links, noindexed), keep it out of
   the sitemap until Jacob decides to switch it on. */
const STATIC_PAGES = [
  ['/', 'index.html'], ['/join', 'join.html'], ['/jobs', 'jobs.html'], ['/talent', 'talent.html'],
  ['/clubs', 'clubs.html'], ['/global', 'global.html'], ['/about', 'about.html'],
  ['/contact', 'contact.html'], ['/register', 'register.html'], ['/terms', 'terms.html'], ['/privacy', 'privacy.html'],
  ['/parts', 'parts.html'], ['/suppliers', 'suppliers.html']
  // ['/alvexis-edge-ai-challenge', 'alvexis-edge-ai-challenge.html'] back in once the ALVEXIS showcase leaves test mode
];

async function api(q) {
  const res = await fetch(SUPABASE_URL + '/rest/v1/' + q, {
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
  });
  if (!res.ok) throw new Error(q + ' → ' + res.status + ' ' + (await res.text()));
  return res.json();
}

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* JSON for a <script> block: nothing in a company's own words may close the tag */
const ldJson = o => JSON.stringify(o, (k, v) => (v === '' || v == null || (Array.isArray(v) && !v.length)) ? undefined : v, 2)
  .replace(/</g, '\\u003c');

/* The test fixture under the keyword "sample". These profiles have to be
   reachable, that is the whole point of test data, but they are fake
   companies on a live domain, so they must never reach a search engine.
   Keyed off the slug prefix the seed function uses. */
const isSample = co => /^sample-/.test(co.slug || '') || /^sample-/.test(co.handle || '');

/* The page's main content, written into the HTML so a crawler that runs no
   JavaScript, or a visit where the data fetch fails, still reads who the
   company is and what it is listed under. profile.js replaces it with the
   full live page as soon as the data arrives. */
function bodyFor(co, keywords, parts = []) {
  const logo = /^https?:\/\//i.test(co.logo || '')
    ? `<img class="pf-static-logo" src="${esc(co.logo)}" alt="${esc(co.name)} logo" width="96" height="96" loading="lazy">\n    ` : '';
  const kw = keywords.length
    ? `\n    <h2>Circuits-Keywords&trade;</h2>\n    <ul class="pf-static-kw">${keywords.map(k =>
        `<li><a href="/results?q=${encodeURIComponent(k)}">${esc(k)}</a></li>`).join('')}</ul>` : '';
  /* Parts Keywords (2026-12-13) are searched on the Global Parts Directory */
  const pt = parts.length
    ? `\n    <h2>Parts</h2>\n    <ul class="pf-static-kw">${parts.map(k =>
        `<li><a href="/parts?q=${encodeURIComponent(k)}">${esc(k)}</a></li>`).join('')}</ul>` : '';
  const desc = co.description && co.description !== co.tagline ? `\n    <p>${esc(co.description)}</p>` : '';
  return `<article class="pf-static">
    ${logo}<h1>${esc(co.name)}</h1>${co.tagline ? `\n    <p class="pf-static-tag">${esc(co.tagline)}</p>` : ''}${desc}${kw}${pt}
    <p class="pf-static-load"><span class="spin" aria-hidden="true"></span>Loading contact details&hellip;</p>
  </article>`;
}

/* ProfilePage + Organization + BreadcrumbList, in the HTML rather than
   injected by script. profile.js leaves its own Organization block out when
   this one is on the page. */
function jsonLdFor(co, keywords, canonical) {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ProfilePage', '@id': canonical + '#page', url: canonical,
        isPartOf: { '@id': SITE + '/#website' },
        breadcrumb: { '@id': canonical + '#breadcrumb' },
        mainEntity: { '@id': canonical + '#org' },
        dateModified: co.updated_at || undefined
      },
      {
        '@type': 'Organization', '@id': canonical + '#org', name: co.name, url: canonical,
        description: co.description || co.tagline || undefined,
        logo: /^https?:\/\//i.test(co.logo || '') ? co.logo : undefined,
        knowsAbout: keywords
      },
      {
        '@type': 'BreadcrumbList', '@id': canonical + '#breadcrumb',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Circuits.com', item: SITE + '/' },
          { '@type': 'ListItem', position: 2, name: co.name, item: canonical }
        ]
      }
    ]
  };
  return '\n<script type="application/ld+json" data-static-profile>\n' + ldJson(data) + '\n</script>';
}

/* house rule: no em dashes anywhere a reader sees. Companies type them into
   their own descriptions; the static page shows a comma instead (the live
   page script draws the company's text as stored). */
const noDash = v => typeof v === 'string' ? v.replace(/\s*[\u2014\u2013]\s*/g, ', ') : v;
/* The search-result snippet: tagline, then description, then what the page
   lists, cut at a word near 155 characters. Most taglines alone ran 20 to 60
   characters, which Google pads with whatever it finds (SEO audit 2026-12-21). */
function metaDescription(co, keywords = []) {
  const clean = v => String(v || '').replace(/\s+/g, ' ').trim().replace(/[.!\s]+$/, '');
  const parts = [...new Set([clean(co.tagline), clean(co.description)].filter(Boolean))];
  let raw = parts.join('. ');
  if (raw.length < 110 && keywords.length) raw += (raw ? '. ' : '') + 'On Circuits.com for ' + keywords.slice(0, 4).join(', ');
  if (raw.length < 60) raw += (raw ? '. ' : '') + 'See contact details and documentation, or request a quote on Circuits.com';
  raw += '.';
  if (raw.length <= 155) return raw;
  const cut = raw.slice(0, 153); return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:.\s]+$/, '') + '...';
}
/* A company page with no live keyword or part says little; Google rates a
   site down for pages like that, so it stays up but noindexed and out of the
   sitemap until something goes live (SEO check 2026-12-21: three staff pages) */
const isThin = (co, keywords, parts) => co.kind !== 'club' && !keywords.length && !parts.length;
function pageFor(template, co, keywords = [], parts = []) {
  co = Object.fromEntries(Object.entries(co).map(([k, v]) => [k, noDash(v)]));
  keywords = keywords.map(noDash);
  /* a page named "Circuits.com" (our own staff) took "Circuits.com | Supplier
     Profile | Circuits.com" twice over; the contact's name tells them apart */
  const byContact = co.kind !== 'club' && (co.contact || '').trim() && (co.title_source === 'contact' || /circuits\.com/i.test(co.name || ''));
  const who = byContact ? co.contact.trim() : co.name;
  let title = who + (co.kind === 'club' ? ' | Project' : ' | Supplier Profile') + ' | Circuits.com';
  if (title.length > 65) title = who + ' | Circuits.com';   // Google cuts titles near 65; the name matters more (2026-12-21)
  const desc = metaDescription(co, keywords);
  const og = /^https?:\/\//i.test(co.logo || '') ? co.logo : SITE + '/assets/og-card.png';
  const canonical = SITE + '/' + co.handle;
  return template
    .split('{{ROBOTS}}').join(isSample(co) ? '\n<meta name="robots" content="noindex,nofollow">'
      : isThin(co, keywords, parts) ? '\n<meta name="robots" content="noindex,follow">' : '')
    .split('{{HANDLE}}').join(esc(co.handle))
    .split('{{TITLE}}').join(esc(title))
    .split('{{DESC}}').join(esc(desc))
    .split('{{CANONICAL}}').join(canonical)
    .split('{{OGIMAGE}}').join(esc(og))
    /* the company's own words go in last, so text like {{TITLE}} inside a
       description is left as typed */
    .split('{{JSONLD}}').join(isSample(co) ? '' : jsonLdFor(co, keywords, canonical))   // test data carries no schema
    .split('{{BODY}}').join(bodyFor(co, keywords, parts));
}

/* lastmod for a hand-written page is the date of the last commit that
   touched it, not the day the script ran; Google stops trusting lastmod
   that moves without the page changing. Falls back to the date already in
   the sitemap (a shallow clone has no real history), then to today. */
function lastmodFor(file, current, loc, today) {
  try {
    const d = execFileSync('git', ['log', '-1', '--format=%cs', '--', file], { cwd: ROOT, encoding: 'utf8' }).trim();
    const shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: ROOT, encoding: 'utf8' }).trim() === 'true';
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && !shallow) return d;
  } catch (e) { /* no git here, fall through */ }
  return current.get(loc) || today;
}

function readSitemap() {
  const p = path.join(ROOT, 'sitemap.xml');
  const map = new Map();
  if (!fs.existsSync(p)) return map;
  for (const m of fs.readFileSync(p, 'utf8').matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?/g)) {
    map.set(m[1].replace(SITE, '').replace(/&amp;/g, '&') || '/', m[2]);
  }
  return map;
}

if (require.main !== module) {
  module.exports = { STATIC_PAGES, pageFor, bodyFor, jsonLdFor, metaDescription };
} else (async () => {
  const template = fs.readFileSync(path.join(ROOT, 'company.html'), 'utf8');
  const previous = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : [];
  const current = readSitemap();

  const snap = DATA ? JSON.parse(fs.readFileSync(DATA, 'utf8')) : null;
  const live = snap ? snap.live : await api('applications?status=eq.Approved&select=company_slug,paused,keyword,keyword_norm,is_club,is_part');

  /* Keyword result pages worth indexing: at least one live, non-sample listing.
     robots.txt allows /results and app.js noindexes empty pages, so the sitemap
     is what tells Google which keyword pages actually answer a search. */
  const kwSeen = new Map();
  /* and each company's live keywords, for its own page */
  const kwBySlug = new Map(), partsBySlug = new Map();
  for (const r of live) {
    if (r.paused || !r.keyword || !r.keyword_norm) continue;
    if (r.is_part) {   // Parts Keywords: listed on the page, searched on /parts
      if (r.company_slug) {
        if (!partsBySlug.has(r.company_slug)) partsBySlug.set(r.company_slug, new Map());
        partsBySlug.get(r.company_slug).set(r.keyword_norm, r.keyword);
      }
      continue;
    }
    if (r.company_slug) {
      if (!kwBySlug.has(r.company_slug)) kwBySlug.set(r.company_slug, new Map());
      kwBySlug.get(r.company_slug).set(r.keyword_norm, r.keyword);
    }
    if (r.keyword_norm === 'sample' || /^sample-/.test(r.company_slug || '')) continue;
    if (r.is_club) continue;   // project keywords are searched on /clubs, not /results
    /* one address per keyword, the same rule as canonicalKeyword() in app.js:
       lowercased, single-spaced, first in sort order (Google, 2026-11-29) */
    const spelled = String(r.keyword || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (spelled && (!kwSeen.has(r.keyword_norm) || spelled < kwSeen.get(r.keyword_norm))) kwSeen.set(r.keyword_norm, spelled);
  }
  const keywordsOf = co => [...(kwBySlug.get(co.slug) || new Map()).values()].sort((a, b) => a.localeCompare(b));
  const partsOf = co => [...(partsBySlug.get(co.slug) || new Map()).values()].sort((a, b) => a.localeCompare(b));

  /* The keyword pages Google should hold, asked of the database itself
     (sitemap_keywords, tools/search-plurals.sql): each live keyword searched
     the way /results searches it, kept only when the page has exact listings,
     and spelled as the page's own canonical. "pcb design" and "circuit board
     design" are synonyms and one page, so only the canonical one is listed
     (Search Console, 2026-12-03: pages in the sitemap marked noindex). */
  const canonical = snap ? snap.keywords : await api('rpc/sitemap_keywords');
  const kwPages = Array.isArray(canonical)
    ? canonical.map(r => typeof r === 'string' ? r : r && r.sitemap_keywords).filter(Boolean)
    : [...kwSeen.values()];

  /* Every published page gets a real file, not only companies with a live
     listing (Search Console, 2026-12-01): an approved project, or a company
     page with no listing yet, was drawn by 404.html and so answered Google
     with a 404 it could never index. A project counts once staff approve it. */
  const pageWanted = c => c.handle && (c.kind !== 'club' || c.club_status === 'Approved');
  let companies = [];
  if (snap) companies = snap.companies.filter(pageWanted);
  else {
    companies = (await api(
      'companies?select=slug,handle,name,tagline,description,logo,updated_at,kind,contact,title_source,club_status&published=is.true&suspended_at=is.null&handle=not.is.null'
    )).filter(pageWanted);
  }

  // what the new sitemap will hold, worked out before anything is written
  const today = new Date().toISOString().slice(0, 10);
  const willWrite = companies.filter(co => {
    const file = co.handle + '.html';
    return !(fs.existsSync(path.join(ROOT, file)) && !previous.includes(file));
  });
  const entries = STATIC_PAGES.map(([loc, file]) => [loc, lastmodFor(file, current, loc, today)])
    .concat(willWrite.filter(c => !isSample(c) && !isThin(c, keywordsOf(c), partsOf(c)))   // test data and empty pages stay out of the sitemap
      .map(co => ['/' + co.handle, (co.updated_at || today).slice(0, 10)]))
    .concat([...new Set(kwPages)].sort()
      .map(kw => ['/results?q=' + encodeURIComponent(kw), current.get('/results?q=' + encodeURIComponent(kw)) || today]));

  const next = new Set(entries.map(([loc]) => loc));
  const lost = [...current.keys()].filter(loc => !next.has(loc));
  /* a keyword page leaves when its last listing does; that is routine. A page,
     a profile, or a quarter of the keyword pages at once is not. */
  const isKw = loc => loc.startsWith('/results?q=');
  /* a page staff suspended, or the bot score put in jail, leaves on purpose
     (tools/bot-jail.sql, 2026-12-21) */
  const hiddenRows = snap ? (snap.hidden || []) : await api('rpc/sitemap_hidden_handles').catch(() => []);
  const hidden = new Set(hiddenRows.map(h => '/' + (typeof h === 'string' ? h : h.sitemap_hidden_handles)));
  for (const c of companies) if (isThin(c, keywordsOf(c), partsOf(c))) hidden.add('/' + c.handle);   // empty pages leave on purpose too
  if (lost.some(loc => hidden.has(loc))) console.log('dropping suspended pages: ' + lost.filter(loc => hidden.has(loc)).join(', '));
  const lostKw = lost.filter(isKw), lostOther = lost.filter(loc => !isKw(loc) && !hidden.has(loc));
  const kwNow = [...current.keys()].filter(isKw).length;
  if ((lostOther.length || lostKw.length > Math.max(10, Math.floor(kwNow / 4))) && !FORCE) {
    console.error('Refusing to write: these URLs are in sitemap.xml now and would disappear:\n  ' +
      (lostOther.length ? lostOther : lostKw).join('\n  ') + '\nIf that is intended, run again with --force.');
    process.exit(1);
  }

  // remove pages for companies that went away or changed handle
  const keep = new Set(companies.map(c => c.handle + '.html'));
  for (const f of previous) {
    if (!keep.has(f)) {
      const p = path.join(ROOT, f);
      if (fs.existsSync(p)) { fs.unlinkSync(p); console.log('removed', f); }
    }
  }

  const written = [];
  for (const co of companies) {
    const file = co.handle + '.html';
    const target = path.join(ROOT, file);
    // never clobber a hand-written page; reserved_handles should prevent this,
    // but a rename slipping through must not silently eat about.html
    if (fs.existsSync(target) && !previous.includes(file)) {
      console.error('SKIPPED ' + file + ', a file with that name already exists.');
      continue;
    }
    fs.writeFileSync(target, pageFor(template, co, keywordsOf(co), partsOf(co)));
    written.push(file);
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(written.sort(), null, 2) + '\n');

  /* /suppliers: every indexable company as a plain link, so a crawler reaches
     each profile from the site itself and not only from the sitemap */
  const listed = companies.filter(c => c.kind !== 'club' && !isSample(c) && !isThin(c, keywordsOf(c), partsOf(c)) && written.includes(c.handle + '.html'))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base' }));
  const supFile = path.join(ROOT, 'suppliers.html');
  const sup = fs.readFileSync(supFile, 'utf8');
  const list = '<!-- suppliers:start, written by tools/build-profiles.js -->\n  <ul class="sup-list">\n' +
    listed.map(c => `    <li><a href="/${esc(c.handle)}">${esc(noDash(c.name))}</a>${c.tagline ? ` <span>${esc(noDash(c.tagline))}</span>` : ''}</li>`).join('\n') +
    '\n  </ul>\n  <!-- suppliers:end -->';
  fs.writeFileSync(supFile, sup.replace(/<!-- suppliers:start[\s\S]*?<!-- suppliers:end -->/, list));
  console.log('suppliers.html → ' + listed.length + ' companies');
  console.log('wrote ' + written.length + ' profile page(s) at the site root');

  // Google ignores <priority>, so it is no longer written
  const urls = entries.map(([loc, mod]) => `  <url><loc>${SITE}${esc(loc)}</loc><lastmod>${mod}</lastmod></url>`);
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.join('\n') + '\n</urlset>\n');
  console.log('sitemap.xml → ' + urls.length + ' urls' + (lost.length ? ' (dropped' + (FORCE ? ' with --force' : '') + ': ' + lost.join(', ') + ')' : ''));
})().catch(e => { console.error(e.message); process.exit(1); });
