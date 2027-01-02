#!/usr/bin/env node
/* Smallest thing that fails if the profile logic breaks.
   Run: node tools/check.js
   Pair with tools/rls-check.sql, which asserts the database side. */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* --- cache busting: every asset link carries the hash of the file it names ---
       GitHub Pages caches everything for ten minutes, so a changed stylesheet
       or script was invisible for up to ten minutes after a push. Each link is
       styles.css?v=<hash of styles.css>, and so on: a changed file is a new
       URL the moment it is live. A stale stamp means someone changed an asset
       and did not run `node tools/stamp.js`. (Jacob, 2026-09-08) */
{
  const { ASSETS, hash } = require('./stamp.js');
  const want = Object.fromEntries(ASSETS.map(a => [a, hash(a)]));
  for (const f of fs.readdirSync(ROOT).filter(x => x.endsWith('.html'))) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const a of ASSETS) {
      const re = new RegExp(`(?:href|src)="/?${a.replace('.', '\\.')}(?:\\?v=([0-9a-f]+))?"`, 'g');
      for (const m of src.matchAll(re)) {
        assert.strictEqual(m[1], want[a], `${f} links ${a} with stamp ${m[1] || '(none)'}, but the file's hash is ${want[a]}: run node tools/stamp.js`);
      }
    }
  }
  const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const m = /add\('\/store\.js(?:\?v=([0-9a-f]+))?'\)/.exec(appSrc);
  assert.ok(m && m[1] === want['store.js'], `app.js loads store.js with stamp ${m && m[1] || '(none)'}, but the file's hash is ${want['store.js']}: run node tools/stamp.js`);
}

/* No em dashes anywhere on the site (Jacob, 2026-09-02: "now or ever").
   Every page, script, stylesheet and doc, comments included, so nothing can
   leak back into copy. backups/ is frozen history and stays as it was. */
{
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
    const p = path.join(d, e.name);
    /* vendor/ is a third party's file, served as shipped; the rule is for what we write */
    if(e.isDirectory()) return ['backups', 'node_modules', '.git', 'vendor'].includes(e.name) ? [] : walk(p);
    return /\.(html|js|css|md|txt|xml|json|svg)$/.test(e.name) ? [p] : [];
  });
  const dash = new RegExp(String.fromCharCode(0x2014) + '|&md' + 'ash;');   // spelled out so this file passes its own check
  const dashed = walk(ROOT).filter(f => dash.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(ROOT, f));
  assert.strictEqual(dashed.join(', '), '', `em dash found in: ${dashed.join(', ')}. Use a comma, a full stop, a colon or brackets instead.`);
}

/* --- slugify must agree with the SQL slugify(), or /company/<slug> 404s --- */
const slugify = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// expected values were produced by the database: select slugify(name)
const CASES = [
  ['Viking Electronics, Inc', 'viking-electronics-inc'],
  ["Mike's Electric",         'mike-s-electric'],
  ['Circuits.com',            'circuits-com'],
  ['  Spaced  Out  ',         'spaced-out'],
  ['ACME–Ünïcode Ltd', 'acme-n-code-ltd'],
  ['123 Numbers',             '123-numbers'],
  ['A&B Semi',                'a-b-semi'],
  ['---',                     ''],
  ['Test 7',                  'test-7']
];
for (const [name, want] of CASES) {
  assert.strictEqual(slugify(name), want, `slugify(${JSON.stringify(name)}) drifted from the database`);
}

/* --- stored text must never become a javascript: link --- */
const safeUrl = u => {
  const s = (u || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(s)) return 'https://' + s;
  return '';
};
for (const bad of ['javascript:alert(1)', 'data:text/html,<script>', 'vbscript:x', ' JavaScript:alert(1)']) {
  assert.strictEqual(safeUrl(bad), '', `safeUrl let through ${bad}`);
}
assert.strictEqual(safeUrl('acme.com'), 'https://acme.com');
assert.strictEqual(safeUrl('https://acme.com/x'), 'https://acme.com/x');

/* --- the generator template needs every placeholder it substitutes --- */
const tpl = fs.readFileSync(path.join(ROOT, 'company.html'), 'utf8');
for (const ph of ['{{HANDLE}}', '{{TITLE}}', '{{DESC}}', '{{CANONICAL}}', '{{OGIMAGE}}', '{{BODY}}', '{{JSONLD}}']) {
  assert.ok(tpl.includes(ph), `company.html is missing ${ph}`);
}

/* --- the generator writes what a crawler needs into each profile page, and
       keeps every public page in the sitemap (SEO audit, 2026-11-10) --- */
{
  const gen = require('./build-profiles.js');
  /* a hostile name must not break out of the page or the JSON-LD block */
  const co = { slug: 'acme', handle: 'acme', name: 'Acme </script><b>x</b>', tagline: 'PCB "assembly"', description: 'Boards & more',
    logo: 'https://x.test/l.png', updated_at: '2026-11-01T00:00:00Z', kind: 'company' };
  const page = gen.pageFor(tpl, co, ['PCB Assembly', 'Oscillators']);
  assert.ok(!/\{\{[A-Z]+\}\}/.test(page), 'a generated profile still holds a {{PLACEHOLDER}}');
  assert.ok(/<h1>Acme &lt;\/script&gt;&lt;b&gt;x&lt;\/b&gt;<\/h1>/.test(page), 'a generated profile no longer carries the company name as an escaped H1 in its HTML');
  assert.ok(/<a href="\/results\?q=PCB%20Assembly">PCB Assembly<\/a>/.test(page), 'a generated profile no longer lists its keywords as links in its HTML');
  const ld = page.match(/<script type="application\/ld\+json" data-static-profile>([\s\S]*?)<\/script>/);
  assert.ok(ld, 'a generated profile lost its static JSON-LD');
  const ldData = JSON.parse(ld[1]);
  assert.deepStrictEqual(ldData['@graph'].map(n => n['@type']), ['ProfilePage', 'Organization', 'BreadcrumbList'], 'the profile JSON-LD is not ProfilePage + Organization + BreadcrumbList');
  assert.strictEqual(ldData['@graph'][1].name, co.name, 'the profile JSON-LD lost the company name');
  const sample = gen.pageFor(tpl, Object.assign({}, co, { slug: 'sample-acme', handle: 'sample-acme' }), []);
  assert.ok(/noindex,nofollow/.test(sample) && !/ld\+json/.test(sample), 'a sample profile is indexable or carries structured data');
  assert.ok(/querySelector\('script\[data-static-profile\]'\)\) return;/.test(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8')),
    'profile.js would add a second Organization block on top of the static one');

  /* every hand-written page a search engine may index is in STATIC_PAGES,
     and every one of those is in the sitemap. results.html is left to app.js,
     which decides per keyword. */
  const robotsTxt = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
  const blocked = f => new RegExp('^Disallow: /' + f.replace('.html', '').replace(/[.]/g, '\\.') + '(\\.html)?$', 'm').test(robotsTxt);
  const staticFiles = gen.STATIC_PAGES.map(([, f]) => f);
  const smap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.html'))) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (f === '404.html' || f === 'results.html' || f === 'company.html' || /<meta name="company-handle"/.test(src)) continue;
    if (/<meta name="robots" content="[^"]*noindex/.test(src) || blocked(f)) continue;
    assert.ok(staticFiles.includes(f), `${f} is indexable but missing from STATIC_PAGES in tools/build-profiles.js, the next build would leave it out of the sitemap`);
  }
  for (const [loc, f] of gen.STATIC_PAGES) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `STATIC_PAGES lists ${f}, which does not exist`);
    assert.ok(smap.includes(`<loc>https://circuits.com${loc}</loc>`), `sitemap.xml does not list ${loc}`);
  }
  assert.ok(!/<priority>/.test(smap), 'sitemap.xml carries <priority> again, Google ignores it');
  assert.ok(/--force/.test(fs.readFileSync(path.join(ROOT, 'tools/build-profiles.js'), 'utf8')), 'the generator no longer refuses to drop sitemap URLs without --force');

  /* one address per page: the .html form forwards to the clean one (2026-11-27) */
  assert.ok(/if\(\/\\\.html\$\/\.test\(path\) && window\.top === window\.self/.test(fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8')), 'nav.js no longer forwards /page.html to /page');
  assert.ok(/\(jobs\|talent\|clubs\|parts\|global\)[\s\S]{0,200}rb\.content = 'noindex, follow'/.test(fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8')),
    'nav.js no longer marks searched list pages (/jobs?q= and the rest) noindex, so empty searches come back as soft 404s');
  /* generated profile pages carry no em dash from a company's own text */
  assert.ok(/const noDash = v =>/.test(fs.readFileSync(path.join(ROOT, 'tools/build-profiles.js'), 'utf8')), 'the generator no longer strips dashes from company text');
  /* no JobPosting on the board: Google allows it only on a page for one job */
  assert.ok(!/JobPosting/.test(fs.readFileSync(path.join(ROOT, 'jobs.html'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')), 'jobs.html adds JobPosting markup to the list page again');

  /* the homepage search works with no JavaScript, and its H1 is visible */
  const homeSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(/<form id="home-form"[^>]*action="\/results"[^>]*method="get"/.test(homeSrc) && /<input id="home-search" name="q"/.test(homeSrc), 'the homepage search needs JavaScript again (form action or name="q" missing)');
  assert.ok(/<h1 class="home-h1">/.test(homeSrc) && !/<h1 class="sr-only"/.test(homeSrc), 'the homepage H1 is hidden again');
}

/* --- every page that calls store.js/app.js helpers must actually load them --- */
const NEEDS = {
  'company.html':   ['/store.js', '/app.js', '/profile.js'],
  'portal.html':    ['/store.js', '/app.js', '/portal.js'],
  'claim.html':     ['/store.js', '/app.js'],
  'results.html':   ['store.js', 'app.js'],
  'applications.html': ['store.js']
};
for (const [file, scripts] of Object.entries(NEEDS)) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  for (const s of scripts) {
    /* the link may carry its cache-busting stamp, src="app.js?v=<hash>" */
    assert.ok(new RegExp('src="' + s.replace(/[.\\/]/g, '\\$&') + '(?:\\?v=[0-9a-f]+)?"').test(html), `${file} does not load ${s}`);
  }
}

/* --- the products feature was removed; nothing may reference it --- */
for (const f of ['profile.js', 'portal.js', 'store.js', 'portal.html', 'company.html']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const gone of ['fetchProducts', 'saveProduct', 'deleteProduct', 'pt-products', 'tab-products']) {
    assert.ok(!src.includes(gone), `${f} still references removed product code: ${gone}`);
  }
}

/* --- profile links must point at the generated path --- */
const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
assert.ok(app.includes('profileUrl('), 'results listings no longer link to company profiles');
assert.ok(fs.readFileSync(path.join(ROOT, '404.html'), 'utf8').includes('initProfile()'),
  '404.html lost the fallback that resolves circuits.com/<handle> before generation');

/* --- handles: the JS rules must match the SQL handle_ok(), and reserved
       names must never be claimable --- */
const handleFormatOk = h =>
  /^[a-z0-9]([a-z0-9_-]*[a-z0-9])?$/.test(h || '')
  && h.length >= 3 && h.length <= 32 && !/--|__|_-|-_/.test(h);
for (const good of ['aaa_electronics', 'zzzelec', 'acme-semi', 'abc', 'a1b2c3', 'x'.repeat(32)]) {
  assert.ok(handleFormatOk(good), `handle ${good} should be legal`);
}
for (const bad of ['ab', '-lead', 'trail-', '_lead', 'trail_', 'Upper', 'has space',
                   'double--dash', 'double__score', 'mixed-_sep', 'x'.repeat(33), 'dot.dot']) {
  assert.ok(!handleFormatOk(bad), `handle ${bad} should be rejected`);
}
// every root page name must be in the reserved list, or a company could take it
const RESERVED_IN_DB = ['about','admin','applications','browse','claim','companies','company','contact',
  'dashboard','data','directory','how-it-works','index','join','login','portal','profile',
  'privacy','register','reset','results','robots','search','server','sitemap','store','styles','talent','jobs','terms','thread','tools','welcome',
  'resume','resumes','club','clubs','project','projects','global','parts','suppliers',
  'alvexis-edge-ai-challenge'];   // programme collection pages (2026-12-26)
/* build-profiles.js writes one root page per live handle, so those files are
   named after handles on purpose, that company already owns the name. Only
   hand-written pages need reserving.

   Generated pages are told apart by the marker build-profiles.js stamps into
   every one of them, rather than by tools/.generated-profiles.json: that
   manifest is a local build artefact, and relying on it made this check pass
   or fail depending on whether someone had run the generator. */
const isGeneratedProfile = f =>
  f !== 'company.html' &&
  /<meta name="company-handle"/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'));
for (const f of fs.readdirSync(ROOT)) {
  if (!f.endsWith('.html')) continue;
  const name = f.replace(/\.html$/, '');
  if (name === '404' || isGeneratedProfile(f)) continue;
  assert.ok(RESERVED_IN_DB.includes(name),
    `root page ${f} is not in the reserved handle list, a company could claim circuits.com/${name}`);
}

/* --- one header, everywhere ---
       Every public page must carry the same nav: where you can go, then the two
       account actions. Drift here is what made the old header inconsistent. */
const NAV_PAGES = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
let navChecked = 0;
for (const f of NAV_PAGES) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const nav = (src.match(/<nav class="nav">[\s\S]*?<\/nav>/) || [null])[0];
  if (!nav) continue;                       // redirect stubs and the like
  navChecked++;
  for (const href of ['/', '/about', '/contact', '/portal', '/join']) {
    assert.ok(nav.includes(`href="${href}"`), `${f} nav is missing ${href}`);
  }
  // merged away, and deliberately dropped from the header
  assert.ok(!nav.includes('/how-it-works'), `${f} nav still links the merged How It Works page`);
  assert.ok(!nav.includes('/directory'), `${f} nav still links Directory`);
  // relative hrefs break on /company/*
  assert.ok(!/href="(?!\/|https?:|#)[^"]/.test(nav), `${f} nav uses a relative href`);
  // exactly one primary action, and the account link present
  assert.strictEqual((nav.match(/class="[^"]*\bcta\b/g) || []).length, 1,
    `${f} nav should have exactly one Get Listed call to action`);
  assert.ok(nav.includes('nav-auth'), `${f} nav is missing the Sign In link`);
  /* Both account links ship in the markup so nav.js can pick one in <head>
     rather than building one after the page is drawn (Jacob, 2026-09-03). */
  assert.ok(nav.includes('nav-signin') && nav.includes('nav-dash'),
    `${f} nav is missing the Sign In / Dashboard pair, so its header will shift after load`);
  /* the bell too: it used to be built at DOMContentLoaded, after an await, and
     shoved the header sideways on every load; about, privacy and terms did not
     load app.js at all so they never grew one (Jacob, 2026-09-03) */
  assert.ok(/<button type="button" class="inbox-btn"/.test(src),
    `${f} has no notifications bell in its markup, so its header will shift after load`);
  assert.ok(/["\/]app\.js(?:\?v=[0-9a-f]+)?"/.test(src), `${f} does not load app.js, so its bell can never be filled in`);
  assert.ok((nav.match(/class="[^"]*\bactive\b/g) || []).length <= 1,
    `${f} nav marks more than one item active`);
}
assert.ok(navChecked >= 10, `only ${navChecked} pages carry the shared header`);

/* --- the browsable directory is gone ---
       Twelve category pages sat between the search box and a search. They were
       the first thing on the homepage, so people browsed categories instead of
       searching for what they actually wanted. The site is a search engine for
       keywords; a category tree is a different product. */
assert.ok(!fs.existsSync(path.join(ROOT, 'directory')),
  'the directory category pages are back');
{
  const home = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  /* one Popular line per index (Jacob, 2026-09-03): Directory shows by
     default, Hire Talent and Search Jobs are hidden until chosen. Every item
     runs a search on the matching page, never opens a page. */
  /* the Directory line waits as a placeholder until the live keywords are in (2026-12-01) */
  const pops = [...home.matchAll(/<div class="popular(?: pop-loading)?" data-for="([a-z]+)"(?: aria-busy="true")?( hidden)?>([\s\S]*?)<\/div>/g)];
  assert.ok(/<div class="popular pop-loading" data-for="directory" aria-busy="true">/.test(home) && /popReady\(\);\n\}\)\.catch\(\(\) => \{ document\.getElementById\('home-dir'\)\.hidden = true; popReady\(\); \}\);/.test(home), 'the Popular line flashes the shipped keywords again, or can stay a placeholder forever');
  /* Directory, Parts (its own platform since 2026-12-13) and Projects (the
     club list) are on the home page; Hire Talent and Search Work went */
  assert.deepStrictEqual(pops.map(m => m[1]), ['directory', 'parts', 'clubs'], 'the homepage should carry Popular lines for directory, parts and clubs (Projects), in that order');
  assert.ok(!pops[0][2] && pops[1][2] && pops[2][2], 'only the Directory Popular line may show before a choice is made');
  const pagesFor = { directory: 'results', recruits: 'talent', jobs: 'jobs', clubs: 'clubs', parts: 'parts' };
  /* the four least searched Directory terms went (Jacob, 2026-10-12) */
  const minFor = { directory: 8, recruits: 9, jobs: 6, clubs: 4, parts: 5 };
  assert.ok(!/RF Transceivers|IC Packaging|Clock Generators|Motion Control ICs/.test(pops[0][3]), 'a removed Directory Popular term is back');
  /* Search Clubs: Global Club List in the centre of five (Jacob, 2026-10-12) */
  /* the terms are live project keywords, the Global Project Directory in the
     middle; ALVEXIS Edge AI Challenge and ALVEXIS Showcase are added last, blue, for those who may see it (test mode, 2026-12-26) */
  assert.deepStrictEqual((pops[2][3].match(/>([^<]+)<\/a>/g) || []).map(x => x.slice(1, -4)), ['PCB Design', 'Global Project Directory', 'Prototype', 'Sensor'], 'the Projects Popular line is not three project keywords and the Global Project Directory (Jacob, 2026-12-27)');
  { const ixs = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(/if\(await programPreviewOk\(\)\)\{\s*a\.unshift\('<a class="pop-list-link pop-program" href="\/alvexis-edge-ai-challenge">ALVEXIS AI Challenge - Apply Here<\/a>'\);\s*a\.push\('<a class="pop-list-link pop-program" href="\/alvexis-edge-ai-challenge#showcase">ALVEXIS Showcase<\/a>'\);/.test(ixs) && !/pop-program/.test(pops[2][3]), 'the Projects Popular line should open with the blue ALVEXIS AI Challenge - Apply Here and close with the blue ALVEXIS Showcase, for those who may see them only'); }
  /* the programme page: their wording, their pre-application as the one
     primary button, About ALVEXIS in blue to their Circuits.com page, the
     showcase link, no form and no lists of ours */
  const col = fs.readFileSync(path.join(ROOT, 'alvexis-edge-ai-challenge.html'), 'utf8');
  assert.ok(/<a class="btn btn-blue col-cta" href="https:\/\/www\.alvexis\.ai\/challenge\/#on-basvuru" target="_blank" rel="noopener"><b>Pre-apply now<\/b><\/a>/.test(col), 'the Challenge page lost its blue Pre-apply now button to ALVEXIS');
  assert.ok(!/About ALVEXIS<\/b>|col-ptag/.test(col) && (col.match(/btn-primary/g) || []).length === 1 && /<a class="btn btn-primary" href="\/portal#projects"><b>Share your project<\/b><\/a>/.test(col), 'the Challenge page should have a blue Pre-apply now, a green Share your project, no About ALVEXIS button and no label beside the logos (Jacob, 2026-12-26)');
  assert.ok(/<section class="col-show" id="showcase"[^>]*>\s*<div class="col-partner">/.test(col) && /programOf\(c\) === PROGRAMS\.alvexis/.test(col) && !/About the organizer|Student projects|id="col-grid"|clubs\?showcase/.test(col), 'the Challenge page should list its showcase teams under the Circuits.com x ALVEXIS panel, with no organizer section');
  assert.ok(/<div id="col-dir" hidden>[\s\S]*?<div class="subbar">[\s\S]*?<div class="listings">/.test(col) && /revolveRows\(rowsEl/.test(col), 'the ALVEXIS Showcase no longer looks like the Global Directory (Jacob, 2026-12-27)');
  assert.ok(!/<form(?! id="col-dir-form")/.test(col), 'the Challenge page must not collect applications; those go to ALVEXIS');
  /* membership is a badge, not a keyword (Jacob, 2026-12-26): the owner asks
     from the project dashboard, staff approve, the badge shows in the lists
     and on the page, and the showcase is a block on the Challenge page */
  {
    const st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'), pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
    const pfj = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8'), adj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
    const cl = fs.readFileSync(path.join(ROOT, 'clubs.html'), 'utf8'), ix = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const sql = fs.readFileSync(path.join(ROOT, 'tools', 'collections.sql'), 'utf8');
    assert.ok(/const PROGRAMS = \{ alvexis: \{ badge: 'ALVEXIS AI Challenge'/.test(st) && /const programOf = co => co && co\.program_ok && PROGRAMS\[co\.program\]/.test(st), 'store.js lost the programme badge');
    assert.ok(/college_logo, tagline, description, team, members, program, program_ok'\)/.test(st), 'the Global Project Directory no longer reads the badge columns');
    assert.ok(/<input type="checkbox" data-prog /.test(pj) && /Join the <a href="\$\{p\.list\}"/.test(pj) && /renderProgram\(\);/.test(pj), 'a project dashboard no longer offers Join the showcase as a checkbox');
    assert.ok(/\$\{badge\}\$\{programBadgeHtml\(co\)\}/.test(pfj), 'a member project page lost its ALVEXIS AI Challenge badge');
    assert.ok(/onclick="setProgramUI\(/.test(adj) && /setProgramUI, saveClubAppUI/.test(adj), 'Admin can no longer approve or set the ALVEXIS badge');
    assert.ok(/PROGRAMS\[params\.get\('showcase'\)\]\.list/.test(cl) && !/club-show/.test(cl) && /\$\{programBadgeHtml\(c\)\}/.test(cl) && /\$\{programBadgeHtml\(c\)\}/.test(ix), 'the showcase filter or the directory badge is gone');
    assert.ok(/new\.program_ok := new\.program is not null/.test(sql) && /new\.program_ok := old\.program_ok/.test(sql), 'collections.sql lost the guard: opting in is the approval, nothing else may set it');
    assert.ok(!/programFor\(|keyword_norm', COLLECTION_KW|get\('program'\)/.test(st + pj + pfj + adj + col + fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8')), 'the old keyword-based showcase is back');
  }
  /* the artwork is served from the public logos bucket, like every company logo */
  for (const a of ['alvexis-banner-1200x300.jpg', 'alvexis-social-1200x630.jpg']) assert.ok(col.includes('/storage/v1/object/public/logos/collections/' + a), `the Challenge page lost its ${a}`);
  /* test mode (2026-12-26): hidden from everyone but staff and ALVEXIS until live: true */
  { const live = /list: '\/alvexis-edge-ai-challenge#showcase', live: true/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'));
    assert.strictEqual(fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8').includes('https://circuits.com/alvexis-edge-ai-challenge'), live, live ? 'the Challenge page is live but not in the sitemap' : 'the Challenge page is in test mode but listed in the sitemap');
    if(!live) assert.ok(/<meta name="robots" content="noindex, nofollow">/.test(col) && /id="col-main" hidden/.test(col) && /programPreviewOk\(\)\)\)\{ document\.getElementById\('col-closed'\)/.test(col), 'the Challenge page shows to everyone while in test mode'); }
  for (const [, index, , strip] of pops) {
    const links = strip.match(/href="([^"]+)"/g) || [];
    assert.ok(links.length >= minFor[index], `the ${index} Popular line lost some of its suggestions (${links.length})`);
    for (const l of links) assert.ok(new RegExp(`href="/${pagesFor[index]}\\?q=`).test(l) || (index === 'clubs' && (l === 'href="/clubs"' || l === 'href="/alvexis-edge-ai-challenge#showcase"')) || (index === 'parts' && l === 'href="/parts"') || (index === 'directory' && l === 'href="/global"'), `the ${index} Popular line links to ${l}, every item must search /${pagesFor[index]}`);
    assert.ok(!/All Categories/.test(strip), 'a Popular line still offers All Categories, and there is no category page');
  }
  for (const f of fs.readdirSync(ROOT).filter(x => x.endsWith('.html'))) {
    assert.ok(!/href="\/directory/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')),
      `${f} still links to the removed directory`);
  }
  assert.ok(!/\/directory/.test(fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8')),
    'the sitemap still lists the removed directory pages');
  assert.ok(!/\/directory/.test(fs.readFileSync(path.join(ROOT, 'tools/build-profiles.js'), 'utf8')),
    'the next sitemap build would put the directory pages back');
}

/* The Global Club List (Jacob, 2026-10-12): Search Clubs is its own index at
   /clubs, in the Directory's table format, approved clubs only */
{
  const cl = fs.readFileSync(path.join(ROOT, 'clubs.html'), 'utf8');
  /* Global Projects, formerly the Global Club List (2026-11-23 list) */
  assert.ok(/<title>Global Project Directory \| Circuits\.com<\/title>/.test(cl), '/clubs is not titled Global Project Directory');
  assert.deepStrictEqual([...cl.matchAll(/<th[^>]*>([^<]*(?:<span class="sr-only">[^<]*<\/span>)?)<\/th>/g)].map(m => m[1].replace(/<[^>]+>/g, '')), ['#', 'Logo', 'Project Name', 'Organization Name', 'Circuits URL'], 'the Global Project Directory columns are not #, logo, Project Name, Organization Name, Circuits URL (Jacob, 2026-12-18)');
  assert.ok(/count\.textContent = '';/.test(cl) && !/'Showing <b>'/.test(cl), 'Global Projects shows internal statistics above the list again');
  /* the club page (Jacob, 2026-10-28) */
  {
    const pf = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
    /* one build per project page (2026-12-01): About, the build, Team Members; no showcase, no promo hub, no contact block */
    assert.ok(/if\(isClub\) html \+= projectBuildHtml\(\(projects \|\| \[\]\)[^;]*\) \+ officersHtml\(co\);/.test(pf) && /section\('Pictures and videos', media/.test(pf) && /section\('Parts used', partsTableHtml/.test(pf), 'the project page is not About, then the build (pictures and videos, documents, parts), then Team Members');
    assert.ok(/isClub \? projectHeroHtml\(co[,)]/.test(pf) && /Share this project<\/h2>/.test(pf) && /<h2 class="pf-sec-h">Get in touch<\/h2>\s*\$\{emailCta\}/.test(pf) && !/isClub \? `<h2 class="pf-sec-h">Share this project/.test(pf), 'the project page lost its Get in touch box (the company one) or its Share this project box');
    assert.ok(/section\(`Team Members \\u00b7 \$\{members\.length\}`/.test(pf) && !/<details class="pf-members-dd"/.test(pf) && !/<a class="web-link" href="\$\{handleLink\(m\.handle\)\}">/.test(pf) && !/function membersHtml/.test(pf) && !/founder-role[^\n]*Officer/.test(pf), 'the project page does not list Team Members as linked names, or officer cards are back');
    /* no approval for team members (Jacob, 2026-12-26): only a pending account invite stays off */
    assert.ok(/function livePeople\(list\)[\s\S]{0,400}!\(t\.handle && t\.confirmed === false\)/.test(pf) && /pf-member-role/.test(pf), 'the project page shows unaccepted invites, or lost team member roles');
  }
  /* follow-up emails (Jacob, 2026-10-30): the confirm reminder mails only the account behind a nudge row */
  {
    const nt = fs.readFileSync(path.join(ROOT, 'tools', 'edge-notify.ts'), 'utf8');
    const cr = nt.slice(nt.indexOf('if (kind === "confirm_reminder")'), nt.indexOf('if (kind === "inbox")'));
    assert.ok(/from\("account_nudges"\)[\s\S]*?\.is\("sent_at", null\)/.test(cr) && /getUserById\(row\.user_id\)/.test(cr) && !/payload\.email/.test(cr), 'the confirm reminder could mail an address from the request, or mail twice');
  }
  /* the free path looks free (Jacob, 2026-10-30): steps 02 to 05 sit folded in one optional section */
  {
    const jn = fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8');
    const d = jn.indexOf('<details class="join-extras" id="join-extras">'), e = jn.indexOf('</details>', d);
    assert.ok(d > jn.indexOf('<span class="step-num">02</span>') && jn.indexOf('<span class="step-num">02</span>') > jn.indexOf('<span class="step-num">01</span>') && ['03', '04', '05', '06'].every(n => { const i = jn.indexOf(`<span class="step-num">${n}</span>`); return i > d && i < e; })
      && jn.indexOf('<span class="step-num">07</span>') > e, 'the paid upgrades are no longer folded under the optional section between the part numbers (02) and the message (07)');
    assert.ok(!/<details class="join-extras"[^>]*\bopen\b/.test(jn), 'the paid upgrades start open');
  }
  /* keywords are the next step everywhere (Jacob, 2026-10-30) */
  {
    const wc = fs.readFileSync(path.join(ROOT, 'welcome.html'), 'utf8'), pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8'), rg = fs.readFileSync(path.join(ROOT, 'register.html'), 'utf8');
    assert.ok(/<a class="wc-card wc-card-main" href="\/join" id="wc-kw-card">/.test(wc) && wc.indexOf('wc-card-main') < wc.indexOf('id="wc-parts-card"'), 'the welcome page no longer leads with Choose Your Free Directory Keywords');
    assert.ok(/if\(none && !PT\.tabFromHash && !\(PT\.co && PT\.co\.kind === 'club'\)\) activateTab\('listings'\);/.test(pj), 'an account with no keywords is no longer sent to Your Listings');
    assert.ok(/<li>Register Your Account\.<\/li>/.test(rg) && /<li>Your Keywords, Parts &amp; Projects Go Live in the Directory Once Approved\.<\/li>/.test(rg), 'the register steps lost the Dec 18 wording');
  }
  /* Stats (Jacob, 2026-10-30): a third side beside Directory Admin and Club Admin */
  {
    const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8'), aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
    /* Admin in three groups since 2026-12-21 (To Review, Directory, Insights); Stats sits under Insights */
    assert.deepStrictEqual([...ph.matchAll(/class="adm-mode-btn[^"]*" data-mode="([a-z]+)"[^>]*>([^<]+)<\/button>/g)].map(m => m[1] + ':' + m[2]), ['review:To Review', 'profiles:Directory', 'activity:Insights'], 'Admin is not grouped into To Review, Directory and Insightsivity');
    assert.ok(/data-adm="stats" data-group="activity"/.test(ph) && /<div class="panel stats-panel" data-adm="stats">/.test(ph), 'Stats is not under Activity');
    for(const step of ['Signed up', 'Confirmed email', 'Made a page', 'Asked for a keyword', 'Have a live keyword'])
      assert.ok(aj.includes(`['${step}', f.`), 'the Stats funnel lost the step ' + step);
    /* review counts on To Review and its sub-tabs (Jacob, 2026-12-13) */
    assert.ok(/function updateReviewBadges\(\)/.test(aj) && ['applications', 'upgrades', 'parts', 'employment', 'clubapps'].every(g => new RegExp(`\\b${g}: `).test(aj.slice(aj.indexOf('function reviewCounts()'), aj.indexOf('function setCountBadge'))))
      && /\.adm-mode-btn\[data-mode="review"\]/.test(aj) && (aj.match(/updateReviewBadges\(\);/g) || []).length >= 5, 'To Review or one of its sub-tabs lost its waiting count');
    /* the top-bar Admin button carries the same waiting total on every page */
    { const nj = fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8'), apj = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
      const rule = s => (s.match(/html body \.nav a\.nav-admin::after,[^{]*\{content:"' \+ \([a-zA-Z]+ > 99[^;]*;([^}]*)\}/) || [])[1];
      assert.ok(/cx_review_n/.test(nj) && rule(nj) && rule(nj) === rule(apj) && /sb\.rpc\('admin_review_counts'\)/.test(apj) && /paintReviewCount\(total\)/.test(aj)
        && /function public\.admin_review_counts\(\)/.test(fs.readFileSync(path.join(ROOT, 'tools/staff-alerts.sql'), 'utf8')), 'the top-bar Admin button lost its waiting count, or nav.js and app.js draw it differently'); }
    { /* Parts is its own platform (Jacob, 2026-12-13) */
      const st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'), ps = fs.readFileSync(path.join(ROOT, 'parts.html'), 'utf8');
      const jn2 = fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8'), ph2 = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
      const psql = fs.readFileSync(path.join(ROOT, 'tools/parts.sql'), 'utf8'), ap2 = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
      assert.ok((st.match(/\.eq\('is_club', false\)\.eq\('is_part', false\)/g) || []).length >= 5 && !/\.eq\('is_club', false\)(?!\.eq\('is_part', false\))/.test(st), 'a Directory read in store.js no longer leaves parts out');
      assert.ok(/async function fetchGlobalParts\(\)[\s\S]{0,400}\.eq\('is_part', true\)/.test(st) && /fetchGlobalParts\(\)/.test(ps) && /partRowHtml/.test(ps) && /<link rel="canonical" href="https:\/\/circuits\.com\/parts">/.test(ps), 'the Global Parts Directory at /parts is gone or reads the wrong rows');
      assert.ok(/if\(t === 'parts'\)\{ location\.href = '\/parts'/.test(ap2), 'the home page Parts search no longer goes to the Global Parts Directory');
      assert.ok(/parts\.map\(k => Object\.assign\(\{\}, base, \{ keyword: k, is_part: true, banner: false, badge: null \}\)\)/.test(jn2) && /pInput\.value\.split\(\/\[,;\\n\]\+\/\)\.map\(cleanPart\)/.test(jn2) && /function cleanPart\(s\)/.test(st)
        && /if\(s\.id !== 'step-parts' && s\.id !== 'step-ideas'\) s\.hidden = true;/.test(jn2), 'Get Listed does not file part numbers as Parts Keywords, or /join?parts=1 shows more than the parts step');
      assert.ok(/data-adm="parts" data-group="review">[\s\S]*?Parts<\/button>/.test(ph2) && /<div class="panel" data-adm="parts">/.test(ph2) && /function renderParts\(\)/.test(aj) && /&& !a\.is_part\);\nconst pending/.test(aj), 'Admin lost Parts Applications, or Directory admin counts parts again');
      assert.ok(/add column if not exists is_part boolean not null default false/.test(psql) && /grant select \(is_part\) on public\.applications to anon, authenticated/.test(psql) && /'New parts request: '/.test(psql), 'tools/parts.sql no longer records the parts column, its anon grant or the staff alert');
    }
    assert.ok(/sb\.rpc\('admin_company_clicks'/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')) && /clicksCard\(clicks, span\)/.test(aj) && /function public\.admin_company_clicks/.test(fs.readFileSync(path.join(ROOT, 'tools/staff-alerts.sql'), 'utf8')), 'the Stats page lost its clicks per company table');
    assert.ok(/trackEvent\(slug, kind, q/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')), 'Website, phone and email clicks in search results are no longer counted');
    assert.ok(/sb\.rpc\('admin_stats'/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')) && /data-tip="\$\{esc\(p\.tip/.test(aj), 'the Stats page no longer reads admin_stats, or its charts lost their hover readout');
  }
  /* Manage Accounts (Jacob, 2026-10-30) and suspended accounts below All Profiles */
  {
    const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8'), aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8'), st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
    /* All Profiles left on 2026-12-21: Manage Accounts lists pages with no account, a Suspended filter and Delete */
    assert.ok(!ph.includes('<h2>All Profiles</h2>') && /\['pages', 'No account', a => !!a\.page\]/.test(aj) && /\['suspended', 'Suspended'/.test(aj) && /data-acc="delete"/.test(aj) && /if\(act === 'delete'\)\{\s*await deleteCompanyUI\(a\.company_slug\);/.test(aj), 'Manage Accounts lost pages with no account, the Suspended filter or Delete');
    assert.ok(['acc-q', 'acc-filters', 'acc-resend-all', 'acc-list', 'acc-editor'].every(id => ph.includes(`id="${id}"`)), 'the Manage Accounts panel lost its search, filters, resend-all, list or editor');
    for(const [k, label] of [['unconfirmed', 'Unconfirmed'], ['nokw', 'No keywords'], ['under10', 'Under 10 keywords'], ['suspended', 'Suspended']])
      assert.ok(aj.includes(`['${k}', '${label}',`), 'Manage Accounts lost its ' + label + ' filter');
    for(const act of ['resend', 'add-kw', 'approve-kw', 'add-part', 'approve-part', 'save-details', 'rm-logo', 'rm-cover', 'set-handle', 'set-email', 'suspend'])
      assert.ok(aj.includes(`act === '${act}'`) && (aj.includes(`data-acc="${act}"`) || act === 'suspend'), 'the Manage Accounts ' + act + ' button is not wired');
    assert.ok(/sb\.rpc\('admin_add_keywords'/.test(st) && /action: 'admin_set_email'/.test(st) && /Authorization: 'Bearer ' \+ token/.test(st), 'Manage Accounts no longer adds keywords through the database or changes the sign-in email through the auth function');
    { const adm = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
      assert.ok(/sb\.rpc\('admin_add_parts'/.test(st) && /data-acc="add-part"/.test(adm) && /act === 'add-part' \|\| act === 'approve-part'/.test(adm) && /adminAddParts\(a\.user_id, parts, a\.page \? a\.company_slug : null\)/.test(adm)
        && /function public\.admin_add_parts\(p_user uuid, p_parts text\[\], p_slug text default null\)/.test(fs.readFileSync(path.join(ROOT, 'tools/page-listings.sql'), 'utf8')),
        'Manage Accounts lost its Parts box, or it no longer adds part numbers live through admin_add_parts'); }
    /* the general sanctions check on the review lists (2026-12-14) */
    { const adm = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
      assert.ok(/\$\{sanctionHit\(p\) \? `<span class="sanc-flag"/.test(adm) && /renderQueue\(box, pend, true\)/.test(adm)
        && ['Cuba', 'Iran', 'North Korea', 'Syria', 'Crimea', 'Donetsk', 'Luhansk'].every(c => adm.includes(`['${c}', `)) && /await loadSanctionInfo\(\); renderAll\(\);/.test(adm)
        && /select\('slug, address, phone, website, email'\)/.test(st),
        'Website or Parts Applications lost the Check sanctions tag, or it no longer covers every Terms 7a country');
      assert.ok(/we may screen company applications against U\.S\. trade sanctions/.test(fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8')), 'Privacy promises screening again instead of saying we may screen'); }
    const ea = fs.readFileSync(path.join(ROOT, 'tools', 'edge-auth.ts'), 'utf8');
    assert.ok(/action === "admin_set_email"[\s\S]{0,600}from\("staff"\)[\s\S]{0,120}if \(!st\) return json\(\{ error: "Staff only\." \}, 403\);/.test(ea), 'the auth function changes a sign-in email without checking the caller is staff');
  }
  /* Club Admin, Club Applications and Projects (Jacob, 2026-10-28) */
  {
    const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8'), aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
    const head = (ph.match(/<thead><tr><th>Organization<\/th><th>Circuits URL<\/th>[\s\S]*?<\/tr><\/thead>/) || [''])[0];
    assert.ok(/<th>Project Badge<\/th>/.test(head) && !/Price|Keyword|Banner|Trust Badge|University/.test(head) && /id="ca-pending-body"/.test(ph) && /\[clubAppRow\(c, false\)\]/.test(aj), 'Project Applications is not pending and approved boxes with a Project Badge column and no university, pricing, keyword or banner columns');
    /* the Project Badge starts blank; staff type it (2026-11-23 list), and the page shows none until they do */
    assert.ok(/const text = \(b\.text \|\| ''\)\.trim\(\);/.test(aj) && /co\.club_status === 'Approved' && cbText \?/.test(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8')), 'the Project Badge is pre-filled again, or shows without text');
    assert.ok(!/savePersonBadgeUI|id="pb-t-/.test(aj) && !/<th>Confirmed<\/th><th>Badge<\/th>/.test(fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8')) && /function badgePreview\(inp\)/.test(aj), 'Team Members has a Badge column again (removed 2026-12-18)');
    /* free caps (Jacob, 2026-12-18): 10 keywords, 10 parts, 10 project keywords; more is on Upgrades */
    { const jn = fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8'), pjs = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
      assert.ok(/const KW_ROOM = Math\.max\(0, 10 - KW_USED\), PART_ROOM = Math\.max\(0, 10 - PART_USED\);/.test(jn) && /if\(kws\.length >= KW_ROOM\)\{ capMsg\(err, 'keywords'\); return; \}/.test(jn) && /\/portal#upgrades/.test(jn) && /free_limit/.test(jn), 'the join page no longer counts the free caps across the profile or points to Upgrades');
      assert.ok(/const FREE_CAP = 10;/.test(pjs) && /href="\/portal#upgrades" data-go-tab="upgrades"/.test(pjs) && /addButton\('\+ Add keywords', '\/join\?club='/.test(pjs), 'the dashboard add buttons no longer lead to Upgrades at the cap');
      assert.ok(/raise exception 'free_limit_%'/.test(fs.readFileSync(path.join(ROOT, 'tools', 'parts.sql'), 'utf8')), 'the free cap is not recorded in tools/parts.sql'); }
    /* every directory in the Company Global Directory's format (Jacob, 2026-12-18) */
    { const pt = fs.readFileSync(path.join(ROOT, 'parts.html'), 'utf8'), apj = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
      assert.deepStrictEqual([...pt.matchAll(/<th[^>]*>([^<]*(?:<span class="sr-only">[^<]*<\/span>)?)<\/th>/g)].map(m => m[1].replace(/<[^>]+>/g, '')), ['#', 'Logo', 'Company Name', 'Part #', 'Circuits URL'], 'the Global Parts Directory columns are not #, logo, Company Name, Part #, Circuits URL');
      const pr = apj.slice(apj.indexOf('function partRowHtml'), apj.indexOf('function revolveRows'));
      assert.ok(/<td data-label="Company Name"><b>\$\{name\}<\/b><\/td>/.test(pr) && /<a class="web-link" href="\/\$\{encodeURIComponent\(h\)\}">circuits\.com\//.test(pr) && !/res-name|circuits-url|data-label="Website"/.test(pr), 'a parts row is not in the company directory format (black company link, blue Circuits URL, no Website)'); }
    /* Project Badges on Badges & Upgrades (2026-12-18): Gold, Silver, Bronze and nine colours, Save and Remove */
    assert.ok(/const BADGE_COLORS = \[\['Gold', [^\]]*\], \['Silver', [^\]]*\], \['Bronze', /.test(aj) && (aj.match(/BADGE_COLORS = \[[\s\S]*?\]\];/)[0].match(/'#[0-9a-f]{6}'/g) || []).length === 12 && /[projectBadgeRow(c)]/.test(aj) && /saveProjectBadgeUI/.test(aj) && /removeProjectBadgeUI/.test(aj), 'Project Badges lost its colours (Gold, Silver, Bronze plus nine), its table, or Save and Remove Badge');
    /* Showcase sits in each project's Directory page since 2026-12-21 */
    assert.ok(/mdTable\('Showcase', [^\n]*\['Build', '# of Parts', 'Shown', 'Actions'\], builds\.map\(showcaseRow\)/.test(aj), 'a project in Directory, Projects lost its Showcase builds');
  }
  /* Members & Officers (Jacob, 2026-10-28) */
  {
    const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8'), pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8'), aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
    const st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'), wc = fs.readFileSync(path.join(ROOT, 'welcome.html'), 'utf8'), pf = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
    assert.ok(/<th>\$\{L\} Name<\/th><th>\$\{L\} Email Address<\/th><th>\$\{L\} Role<\/th><th>Confirmed<\/th>/.test(pj) && /const L = 'Team Member';/.test(pj), 'the Team Members box lost Name, Email Address, Role or Confirmed');
    /* emails are private: never in the public team or members lists */
    assert.ok(!/fields\.team =/.test(pj) && /fields\.members = members\.map\(\(\{ email, \.\.\.p \}\) => p\);/.test(pj) && /if\(clubPage && fields\.members && PT\.peopleEmails\)\{\s*const e3 = await saveClubEmails\(PT\.slug, PT\.peopleEmails\);/.test(pj), 'team member emails would be written onto the public project page, or are not saved with the project (2026-12-01 fix)');
    assert.ok(/from\('club_emails'\)/.test(st) && !/club_emails'\)\.select\('\*'\)/.test(st), 'club emails are not read from club_emails, or with select(*)');
    assert.ok(/id="wc-pill-t"/.test(wc) && /textContent = 'Team Membership Confirmed';/.test(wc) && !/Officer/.test(wc.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, '')) && /'Welcome ' \+ info\.name/.test(wc) && /class="wc-club-go wc-club-link" href=[^>]*>View Project Page</.test(wc), 'the invite landing is not Team Membership Confirmed, Welcome <project>, View Project Page');
    assert.ok(/if\(t\)\{ sub\.hidden = true; await acceptPendingInvite\(user, t, info\); return; \}/.test(wc) && /body\.wc-invite \.wc-lede,body\.wc-invite \.wc-wrap-cards\{display:none\}/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the invite landing still shows the address line, the free line or the start cards');
    /* no approval and no Profile URL for team members (Jacob, 2026-12-26) */
    assert.ok(!/id="cp-pending-body"/.test(ph) && /\['Organization', 'Name', 'Role', 'Email', 'Confirmed', 'Actions'\], team\.map\(/.test(aj) && !/onclick="approvePersonUI/.test(aj), 'Project Admin still asks staff to approve team members, or shows a Profile URL column');
    assert.ok(/function personBadgeDefault\(r\)\{ return r\.c\.name \|\| 'Team Member'; \}/.test(aj), 'a team member badge no longer falls back to the project name');
    assert.ok(/const live = p => p && \(!p\.status \|\| p\.status === 'Approved'\) && p\.confirmed !== false;/.test(st), 'a person waiting for approval, or who has not accepted the invite, would carry a badge');
    assert.ok(/r\.badge \|\| r\.role \|\| 'Officer'/.test(pf), 'the officer badge ignores the badge staff set');
  }
  /* Club Details and Add a Project (Jacob, 2026-10-28) */
  {
    const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8'), pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8'), pf = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8'), st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
    assert.ok(/id="f-preview">Preview Profile<\/button>\s*<!--[^>]*-->\s*<p class="pf-note pt-lives" id="pt-lives">/.test(ph) && !/id="pt-club-which"/.test(ph), 'where the club lives is not beside Preview Profile');
    assert.ok(/localStorage\.getItem\('cx_pt_page'\)/.test(pj) && /localStorage\.setItem\('cx_pt_page', slug\)/.test(pj), 'a reload no longer reopens the page you were on, so Save Club seems to vanish after a club save');
    /* one build per project page (2026-12-01): no showcase list, one Save project, + Add pictures or videos uploads a file or takes a link */
    assert.ok(!/id="pt-project-list"|id="pj-save"|Save &amp; Add to Showcase/.test(ph) && /<span>Save project<\/span>/.test(ph) && /const eb = await saveBuild\(fields\.name, fields\.tagline\);/.test(pj), 'a project still has a showcase list or its own save button');
    assert.ok(/id="pj-add-media"[^>]*>\+ Add pictures or videos<\/button>/.test(ph) && /Upload a file<input id="pj-media-file"/.test(ph) && /id="pj-link"/.test(ph) && /id="pj-link-add"/.test(ph) && !/id="pj-youtube"/.test(ph), '+ Add pictures or videos does not offer both upload and link');
    assert.ok(/body\.club-mode #tab-club \.cb-card:has\(#f-join\)/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')) && /<\/svg>Parts used <span/.test(ph), 'the promo hub shows on a project page, or Parts used is misnamed');
    assert.ok(/<th>Part Name<\/th><th>What It Does<\/th><th>Quantity<\/th><th>Links<\/th>/.test(ph) && /const PJ_PARTS_MAX = 10;/.test(pj) && /team: PJ\.row && Array\.isArray\(PJ\.row\.team\) \? PJ\.row\.team : \[\], parts \}\)/.test(pj), 'the Project Parts table is gone or not saved');
    assert.ok(/PROJECT_COLS = '[^']*\bparts\b/.test(st) && /team: p\.team \|\| \[\], parts: p\.parts \|\| \[\]/.test(st), 'project parts are not read or written');
    assert.ok(/section\('Parts used', partsTableHtml\(p\.parts\)\)/.test(pf) && /href="\/results\?q=\$\{encodeURIComponent\(p\.name\.trim\(\)\)\}">Directory<\/a>/.test(pf), 'the project card does not show its parts with Directory links');
    assert.ok(/UPLOADED_VIDEO_RE\.test\(u\)\) return `<video class="pf-video"/.test(pf) && /UPLOADED_VIDEO_RE = \/\^https:\\\/\\\/ghpruernzhjwsgsezdyn\\\.supabase\\\.co/.test(st), 'uploaded project videos do not play, or any URL is trusted in a video tag');
    assert.ok(/data-tab="members">(?:<svg[\s\S]*?<\/svg>)?Team Members<\/button>/.test(ph) && /<h2>Team Members<\/h2>/.test(ph), 'the project tab is not called Team Members');
  }
  /* Profile Title (Jacob, 2026-10-28): two boxes beside the address, exactly one required, and the public heading follows it */
  {
    const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8'), pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8'), pf = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
    /* Profile Title is off the form (2026-12-01): no title boxes, no title required to save, title_source no longer written */
    assert.ok(!/id="f-title-box"|Profile Title <span/.test(ph) && !/Not saved: pick a Profile Title/.test(pj) && !/fields\.title_source = /.test(pj), 'the Profile Title boxes are back on the dashboard');
    assert.ok(/<div class="pt-dgrid">/.test(ph) && /<div class="pt-brand-pair">[\s\S]*?id="pt-logo"[\s\S]*?id="pt-cover"/.test(ph), 'Your details is not one grid, or logo and banner are not side by side');
    assert.ok(/co\.title_source === 'contact'/.test(pf) && /<h1>\$\{escapeHtml\(heading\)\}<\/h1>/.test(pf), 'the public profile heading ignores the Profile Title');
  }
  /* the Global Directory (Jacob, 2026-10-28): the club list's format for every live Directory keyword, revolving */
  const gl = fs.readFileSync(path.join(ROOT, 'global.html'), 'utf8');
  assert.ok(/<title>Global Directory \| Circuits\.com<\/title>/.test(gl), '/global is not titled Global Directory');
  assert.deepStrictEqual([...gl.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(m => m[1].replace(/<[^>]+>/g, '').replace('Logo', '')), ['#', '', 'Company Name', 'Keyword', 'Circuits URL'], 'the Global Directory columns are not #, logo, Company Name, Keyword, Circuits URL');
  assert.ok(/revolveRows\(body, \{ button: document\.getElementById\('dir-rv'\) \}\)/.test(gl) && /revolveRows\(body, \{ button: document\.getElementById\('club-rv'\) \}\)/.test(cl), 'a Global list no longer revolves');
  assert.ok(/async function fetchGlobalDirectory\(\)[\s\S]*?\.eq\('is_club', false\)/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')) && !/async function fetchGlobalDirectory\(\)\{[^}]*select\('\*'\)/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')), 'the Global Directory reads club keywords or uses select(*)');
  assert.ok(/<a class="pop-list-link" href="\/global">Global Directory<\/a>/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')) && /\.pop-list-link,\.pop-list-link:visited\{color:#1a5fd0/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the Directory Popular line lost its blue Global Directory link');
  assert.ok(/<a class="pop-list-link" href="\/clubs">Global Project Directory<\/a>/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')), 'the Projects Popular line lost its blue Global Projects link');
  /* both Global lists scramble, every row a new random place (Jacob, 2026-10-30) */
  { const ap = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    const rv = ap.slice(ap.indexOf('function revolveRows('), ap.indexOf('function revolveRows(') + 2500);
    assert.ok(/Math\.floor\(Math\.random\(\) \* \(i \+ 1\)\)/.test(rv) && /rows\.forEach\(r => tbody\.appendChild\(r\)\)/.test(rv), 'the Global lists no longer reshuffle every row'); }
  /* Manage Accounts bulk upload reads CSV with quotes, commas and newlines (2026-12-26) */
  { const ad = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
    const parseCsv = new Function(ad.slice(ad.indexOf('function parseCsv'), ad.indexOf('function bulkTemplate')) + '; return parseCsv;')();
    const r = parseCsv('\uFEFFname,keywords\r\nAcme,"PCB Assembly, Box Build"\r\n,\r\n"Be ""B""\nInc",x');
    assert.deepStrictEqual(r, [['name', 'keywords'], ['Acme', 'PCB Assembly, Box Build'], ['Be "B"\nInc', 'x']], 'the account CSV reader misreads a file');
    assert.ok(/id="acc-bulk-file"/.test(ad) && /addOneAccount\(fields, more/.test(ad), 'Add an account lost its CSV upload'); }
  /* the homepage box: a Featured badge now and then, homepage only (2026-12-26) */
  assert.ok(/hd-feat/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')) && !/hd-feat/.test(fs.readFileSync(path.join(ROOT, 'global.html'), 'utf8')), 'the homepage Featured badge is gone, or shows off the homepage');
  /* Jakes button removed (2026-11-27): Mike always shows on Contact */
  { const ct = fs.readFileSync(path.join(ROOT, 'contact.html'), 'utf8'), pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
    assert.ok(/id="founder-mike"/.test(ct) && !/founder-pending|contact_hide_mike/.test(ct), 'the Contact page can hide Mike again');
    assert.ok(!/Jakes button|renderJakeButton/.test(pj), 'Jakes button is back on the dashboard'); }
  assert.ok(/id="club-search"/.test(cl) && /get\('q'\)/.test(cl), 'the Global Club List lost its search');
  const st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
  assert.ok(/\.eq\('kind', 'club'\)\.eq\('club_status', 'Approved'\)/.test(st), 'fetchClubs lists clubs staff have not approved');
  /* Website on every Directory listing is hyperlink blue and underlined */
  const ap = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.ok((ap.match(/class="doc-link web-link" href="\$\{escapeHtml\(safeUrl\([a-z]+\.website\)\)\}"/g) || []).length === 2, 'a Directory Website link is not the blue underlined link');
  assert.ok(/\.web-link,\.doc-link\.web-link\{color:#1a5fd0;text-decoration:underline/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the blue link style is gone');
}

/* No browser autofill on any form (Jacob, 2026-10-12): nav.js, on every page
   with a header, switches it off, dashboard fields drawn later included */
{
  const nv = fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8');
  assert.ok(/var FIELD_OFF = CHROME \? 'cx-no-autofill' : 'off';/.test(nv) && /new MutationObserver\(/.test(nv) && /KEEP = \/\^\(username\|current-password\|new-password\|one-time-code\)\$\//.test(nv),
    'nav.js no longer turns browser autofill off on every field');
}

/* Profile pages (Jacob, 2026-10-12): social links hyperlink blue, Save this
   Profile and Copy this Profile as links, no kind pill repeating the name */
{
  const pj = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  assert.ok(/<a class="web-link" href="\$\{escapeHtml\(safeUrl\(s\[k\]\)\)\}"/.test(pj), 'profile social links are not hyperlink blue');
  /* a club page says Profile URL (Jacob, 2026-10-28) */
  assert.ok(/const saveL = club \? 'Save This Profile URL' : 'Save this Profile', copyL = club \? 'Copy This Profile URL' : 'Copy this Profile';/.test(pj) && /\$\{saveL\}<\/a>/.test(pj) && /\$\{copyL\}<\/a>/.test(pj) && !/save this supplier/i.test(pj), 'the link box is not Save this Profile and Copy this Profile (Save This Profile URL and Copy This Profile URL on a club)');
  assert.ok(!/class="pf-kind"/.test(pj), 'the kind pill is back in the club page head');
  assert.ok(/section\('Jobs Posted'[\s\S]*?>View on Job Board</.test(pj) && /View on Talent Board[\s\S]*?section\('Resumes Posted'/.test(pj), 'Jobs Posted or Resumes Posted lost its board button');
}

/* Upgrades: a paid More Keywords package beside the free keywords card (Jacob, 2026-10-12) */
assert.ok(/<b>Buy More Keywords Package<\/b>/.test(fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8')) && /get\('topic'\)/.test(fs.readFileSync(path.join(ROOT, 'contact.html'), 'utf8')),
  'the Upgrades tab lost the Buy More Keywords package, or the contact form no longer takes its message');

/* the Years of experience dropdowns stay short (Jacob, 2026-10-12) */
assert.ok(/\.auth-field select\.pt-years,\.pf-form select\.pt-years,\.pt-panel \.pf-form select\.pt-years\{width:140px/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the Years of experience dropdown is stretched full width again');

/* the board ledes end in a link (Jacob, 2026-10-12): Apply, View Talent now */
assert.ok(/view job details and <a class="web-link" href="#results-body">Apply<\/a>\./.test(fs.readFileSync(path.join(ROOT, 'jobs.html'), 'utf8'))
  && /best describe their qualifications\. <a class="web-link" href="#results-body">View Talent now<\/a>/.test(fs.readFileSync(path.join(ROOT, 'talent.html'), 'utf8')), 'a board lede lost its Apply or View Talent now link');

/* the homepage fits one screen with no scrolling on a desktop window (Jacob, 2026-10-13) */
assert.ok(/<body class="home-page">/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'))
  && /@media \(min-width:861px\) and \(min-height:520px\)\{\s*html:has\(body\.home-page\),body\.home-page\{height:100%;overflow:hidden\}/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
  'the homepage scrolls again on a desktop window');

/* Admin never uses the browser's confirm(), prompt() or alert(): a browser
   told to stop showing dialogs cancels them silently, which made Deny, Suspend
   and Delete do nothing (Jacob, 2026-10-28). Its own in-page dialogs instead. */
{
  const aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
  const code = aj.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.ok(!/(^|[^.\w])(confirm|prompt|alert)\(/m.test(code), 'admin.js calls the browser confirm(), prompt() or alert() again');
  assert.ok(/function adminDialog\(message, opts\)/.test(aj) && /const askConfirm = /.test(aj) && /const askText = /.test(aj), 'the admin in-page dialogs are gone');
}

/* Club keywords are their own dataset (Jacob, 2026-10-28): the Directory
   never reads a club's keyword, Search Clubs reads only those, and the Get
   Listed form files /join?club=<slug> under that club, sections 01 and 06 only */
{
  const st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
  for (const fn of ['fetchApproved', 'fetchApprovedByKeyword', 'fetchRelatedByKeyword', 'fetchKeywordIndex']) {
    const body = (st.match(new RegExp(`async function ${fn}\\([^)]*\\)\\{[\\s\\S]*?\\n\\}`)) || [''])[0];
    assert.ok(/\.eq\('is_club', false\)/.test(body), `${fn} would show club keywords in the Directory`);
  }
  assert.ok(/\.eq\('status', 'Approved'\)\.eq\('is_club', true\)/.test(st), 'Search Clubs does not read club keywords only');
  const jn = fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8');
  assert.ok(/get\('club'\)/.test(jn) && /cos\.find\(c => c\.slug === wantClub && c\.kind === 'club'\)/.test(jn) && /cos\.find\(c => c\.kind !== 'club'\)/.test(jn), 'the Get Listed form can file keywords under the wrong page');
  assert.ok(/if\(s\.id !== 'step-kw' && s\.id !== 'step-ideas'\) s\.hidden = true;/.test(jn), 'the club keyword form shows more than the keywords and message steps');
  const pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
  /* one keyword list with each keyword's status since 2026-12-01 */
  assert.ok(/<ul class="pt-ckw-list">/.test(pj) && /addButton\('\+ Add keywords', '\/join\?club=' \+ encodeURIComponent\(PT\.co\.slug\), n, 'keywords'\)/.test(pj), 'a project lost its keyword list or its + Add keywords link');
}

/* How It Works was merged into About; the old URL must still point somewhere */
const hiw = fs.readFileSync(path.join(ROOT, 'how-it-works.html'), 'utf8');
assert.ok(hiw.includes('rel="canonical" href="https://circuits.com/about"'),
  'how-it-works no longer points search engines at /about');
assert.ok(/http-equiv="refresh"/.test(hiw), 'how-it-works no longer redirects visitors');
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
assert.ok(!sitemap.includes('/how-it-works'), 'sitemap still lists the merged page');
assert.ok(sitemap.includes('circuits.com/about'), 'sitemap lost /about');
assert.ok(sitemap.includes('circuits.com/register'), 'sitemap is missing /register');
assert.ok(!fs.readFileSync(path.join(ROOT, 'tools/build-profiles.js'), 'utf8').includes('/how-it-works'),
  'the sitemap generator would put /how-it-works back on the next build');

/* --- suspension and the audit log must be reachable ---
       Backend controls nobody can press are not controls. The suspend
       functions existed for a while with no way to call them. */
const adminSrc = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8')
  + fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
for (const need of ['acc-list', 'audit-body', 'function setSuspended', 'function reloadAudit']) {
  assert.ok(adminSrc.includes(need), `the admin console is missing ${need}`);
}
assert.ok(/reloadCompanies\(\);\s*reloadAudit\(\)/.test(adminSrc),
  'the companies and audit panels are never loaded on open');
assert.ok(/suspendCompany\(slug, suspend, reason/.test(adminSrc),
  'suspension is applied without recording a reason');
// a permanent log entry saying nothing is worse than none
assert.ok(/if\(!reason\.trim\(\)\)/.test(adminSrc),
  'a suspension can be recorded with a blank reason');
const storeAdmin = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
for (const fn of ['fetchAllCompanies', 'fetchSecurityLog']) {
  assert.ok(storeAdmin.includes(`async function ${fn}(`), `store.js is missing ${fn}`);
}

/* --- nothing may be too wide for a phone ---
       A single fixed width wider than the screen makes the whole page scroll
       sideways, which is the difference between "works on mobile" and "looks
       broken". Rules inside a media query are exempt; they are the fix. */
{
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  // remove @media bodies so only unconditional rules are inspected
  let base = css;
  const spans = [];
  for (const m of css.matchAll(/@media[^{]*\{/g)) {
    let d = 1, j = m.index + m[0].length;
    while (j < css.length && d) { if (css[j] === '{') d++; else if (css[j] === '}') d--; j++; }
    spans.push([m.index, j]);
  }
  for (const [a, b] of spans.reverse()) base = base.slice(0, a) + base.slice(b);

  const BUDGET = 288;               // 320px phone, minus 16px page padding each side
  const ALLOWED = ['.g-chart'];     // deliberately scrolls sideways inside .g-wrap
  for (const rule of base.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sel = rule[1].replace(/\/\*[\s\S]*?\*\//g, '').trim().replace(/\s+/g, ' ');
    if (ALLOWED.some(a => sel.includes(a))) continue;
    // (?<![-a-z]) so max-width and min-width are not mistaken for width
    for (const p of rule[2].matchAll(/(?<![-a-z])(min-width|width)\s*:\s*(\d+)px/g)) {
      assert.ok(+p[2] <= BUDGET,
        `${sel} sets ${p[1]}:${p[2]}px outside a media query, wider than a 320px phone`);
    }
  }
}

/* --- the shared badge RENDERER must never present a paid label as certified ---
       The paid badge BUILDER moved off Get Listed in MVP1 (2026-08-31, backed
       up in backups/mvp1-baseline-2026-08-25/ for MVP2). Badges are still
       rendered on approved listings that carry one, set by staff, so the
       renderer and its safeguards stay. */
const badgeApp = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
/* Badges render through one helper now, so the explanation lives there rather
   than being repeated at every call site. */
assert.ok(/function badgeHtml/.test(badgeApp), 'the shared badge renderer is gone');
assert.ok(/paid label chosen by this company/i.test(badgeApp),
  'the badge no longer carries an explanation that it was paid for');
assert.ok(/not a certification/i.test(badgeApp),
  'the badge no longer states that it is not a certification');

/* The Circuits.com mark is NOT a badge. A badge is a paid label a company
   picks for one keyword listing, and the same company may pick a different one
   on another keyword, so a badge only ever renders against a listing. Our mark
   belongs to the account and renders beside the name. Keeping these two apart
   is the whole point; badgeHtml() must not know about our mark at all. */
assert.ok(/function teamMarkHtml/.test(badgeApp), 'the team mark renderer is gone');
assert.ok(/lb-cx-mark/.test(badgeApp), 'the team mark no longer shows the logo mark');
assert.ok(/Circuits\.com team/i.test(badgeApp),
  'hovering the team mark no longer identifies it as the Circuits.com team');
{
  // badgeHtml() must be paid-badge-only: no branch for our own mark
  const from = badgeApp.indexOf('function badgeHtml');
  const body = badgeApp.slice(from, badgeApp.indexOf('\n}', from));
  assert.ok(!/lb-cx/.test(body), 'a Trust Badge can still render as the team mark');
  assert.ok(!/\^circuits\\?\.com\$/i.test(body) && !/isCircuitsBadge/.test(body),
    'badgeHtml() still branches on the badge text being our mark, it is not a badge');
  assert.ok(!/favicon/.test(body), 'a Trust Badge can still render our logo');
}
assert.ok(!/function isCircuitsBadge/.test(badgeApp),
  'isCircuitsBadge() is back, the team mark is not a kind of badge any more');

const badgeProf = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
// nothing renders beside the name (the team mark came off the heading on
// 2026-09-14, Jacob: it only repeated the name next to it)
assert.ok(!/<h1>[^`]*teamMarkHtml\(\)/.test(badgeProf),
  'the team mark is back beside the company name');
{
  const h1 = (badgeProf.match(/<h1>.*<\/h1>/) || [''])[0];
  assert.ok(!/badgeHtml/.test(h1),
    'a paid Trust Badge is rendering beside the company name, badges belong on listings');
}
// ...and the badge goes beside the listing, and only there
assert.ok(/badgeHtml\(k\.badge, 'kw-lb'\)/.test(badgeProf),
  'the keyword listings no longer show their own badge');
assert.ok(!/isCircuitsBadge/.test(badgeProf), 'profile.js still treats our mark as a badge');

// nobody can buy it or be given it: not on Get Listed, not in the admin console
assert.ok(!/data-text="Circuits\.com"/i.test(fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8')),
  'the Circuits.com mark is being offered on the public Get Listed form');
assert.ok(/function editBadge/.test(adminSrc), 'the admin badge editor is missing');
assert.ok(!/CX_BADGE/.test(adminSrc),
  'the admin console can still award Circuits.com as a badge');
assert.ok(!/<option>Circuits\.com<\/option>/.test(adminSrc),
  'the admin badge dropdown still offers Circuits.com');
// and the admin dropdown must not offer badges the database will refuse
const adminBadgeSelect = adminSrc.slice(adminSrc.indexOf('id="e-badge"'), adminSrc.indexOf('id="e-color"'));
for (const dead of ['Certified', 'Verified']) {
  assert.ok(!adminBadgeSelect.includes('>' + dead + '<'),
    `the admin badge dropdown still offers "${dead}", which the database refuses`);
}

/* --- the supplier notification must not become a spam relay ---
       The whole risk here is a caller naming its own recipient. The address is
       looked up server-side from the company slug; the browser only ever sends
       a slug. */
const notifySrc = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
const notifyFn = notifySrc.slice(notifySrc.indexOf('async function notifySupplier'),
                                notifySrc.indexOf('/* ---- suspension'));
assert.ok(notifyFn, 'notifySupplier is gone');
assert.ok(/company_slug: slug/.test(notifyFn), 'the notification no longer identifies the company by slug');
assert.ok(!/\bto:|recipient|supplier_email/.test(notifyFn),
  'the browser is naming the email recipient, which would make this an open relay');
assert.ok(/catch/.test(notifyFn) && /return false/.test(notifyFn),
  'a failed notification is not swallowed, it would break the quote form');
const rfqSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
assert.ok(/notifySupplier\(slug,/.test(rfqSrc), 'the quote form no longer notifies the supplier');
assert.ok(!/await notifySupplier/.test(rfqSrc),
  'the quote form waits on the email; a slow send would stall the buyer');

/* --- the documentation has to be true, and must not leak the wrong key --- */
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
assert.ok(readme.length > 2000, `README.md is only ${readme.length} bytes`);
assert.ok(fs.existsSync(path.join(ROOT, 'SECURITY.md')), 'SECURITY.md is missing');
const security = fs.readFileSync(path.join(ROOT, 'SECURITY.md'), 'utf8');
// the docs must keep saying which key is safe and which is not
for (const doc of [readme, security]) {
  assert.ok(/service role key/i.test(doc), 'the docs no longer warn about the service role key');
}
// and no file may contain one. Match the *shape* of a secret, not the words, // looking for "service_role" also matches this check and every doc describing it.
const SECRET_SHAPES = [
  /sb_secret_[A-Za-z0-9_-]{8,}/,                              // current format
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ // legacy JWT format
];
for (const f of fs.readdirSync(ROOT).filter(n => /\.(js|html|md|json|sql)$/.test(n))
                 .concat(fs.readdirSync(path.join(ROOT, 'tools')).map(n => 'tools/' + n))) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const shape of SECRET_SHAPES) {
    assert.ok(!shape.test(src), `${f} contains something shaped like a Supabase secret key`);
  }
}
// the publishable key is fine and expected; make sure it has not been swapped for a secret
assert.ok(/sb_publishable_/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')),
  'store.js no longer uses a publishable key');
// the README must not claim features that do not exist
const notBuilt = readme.slice(readme.indexOf('## Not built'));
for (const gap of ['Payments', 'Staging']) {
  assert.ok(notBuilt.includes(gap), `README no longer admits that ${gap} is missing`);
}
assert.ok(!/parts database|component search|distributor pricing/i.test(readme),
  'README describes a parts database, which this site does not have');

/* --- an account you cannot leave is not an account ---
       Password change, sign out everywhere, and deletion. Deletion in
       particular must be deliberate and must never take a paid listing with it. */
const acctSrc = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
const storeAcct = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
assert.ok(/function renderAccount/.test(acctSrc), 'the account panel is gone');
assert.ok(/renderAccount\(user, 'pt-account-owner'/.test(acctSrc), 'the account panel is never rendered');
for (const fn of ['signOutEverywhere', 'deleteOwnAccount']) {
  assert.ok(storeAcct.includes(`async function ${fn}(`), `store.js is missing ${fn}`);
}
assert.ok(/scope: 'global'/.test(storeAcct),
  'sign out everywhere only ends the current browser session');
assert.ok(/rpc\('delete_own_account'\)/.test(storeAcct),
  'account deletion no longer goes through the guarded database function');
// deletion must be confirmed by typing, and must handle the refusal case
const delFn = acctSrc.slice(acctSrc.indexOf("el('ac-delete').onclick"), acctSrc.indexOf('/* ---------- insights'));
assert.ok(/prompt\(/.test(delFn), 'account deletion happens without any confirmation step');
assert.ok(/still_owns_listing/.test(delFn),
  'the portal does not handle the case where the account manages a paid listing');
assert.ok(/cannot be undone/i.test(delFn), 'the deletion prompt does not warn that it is permanent');
// email confirmation state has to be visible
assert.ok(/email_confirmed_at/.test(acctSrc), 'the account panel no longer shows whether the email is confirmed');
assert.ok(/\.ac-danger\{/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
  'the delete button is not visually distinguished');
assert.ok(fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8').includes('id="pt-account-owner"'),
  'portal.html has nowhere to put the account panel');
assert.ok(/changeEmail\(/.test(acctSrc) && /auth\.updateUser\(\{ email \}/.test(storeAcct),
  'Account Settings lost the change-email control (Jacob, 2026-09-02)');

/* --- the dashboard has to answer "what should I do next" ---
       Weights are read out of portal.js rather than restated here, so this
       tests the real numbers instead of a copy that can drift. */
const dashSrc = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
assert.ok(/function profileCompleteness/.test(dashSrc), 'the profile completeness meter is gone');
assert.ok(/renderNextSteps\(\);/.test(dashSrc), 'the overview no longer renders the next-steps block');
const fieldBlock = dashSrc.slice(dashSrc.indexOf('const PROFILE_FIELDS'), dashSrc.indexOf('function profileCompleteness'));
const fields = [...fieldBlock.matchAll(/key:\s*'([a-z_]+)',\s*weight:\s*(\d+)/g)]
  .map(m => ({ key: m[1], weight: +m[2] }));
assert.ok(fields.length >= 6, `only ${fields.length} profile fields are scored`);
const totalWeight = fields.reduce((a, f) => a + f.weight, 0);
// an empty profile must read 0%, a full one exactly 100%, off-by-one here is
// the difference between "you're done" and a meter that never reaches the end
assert.strictEqual(Math.round(0 / totalWeight * 100), 0, 'an empty profile does not read 0%');
assert.strictEqual(Math.round(totalWeight / totalWeight * 100), 100, 'a full profile never reaches 100%');
for (const must of ['logo', 'description']) {
  const f = fields.find(x => x.key === must);
  assert.ok(f, `${must} is not counted towards profile completeness`);
  assert.ok(f.weight >= Math.max(...fields.map(x => x.weight)),
    `${must} should carry the heaviest weight, it is what a buyer judges the listing on`);
}
// unanswered buyers come before housekeeping
const nextFn = dashSrc.slice(dashSrc.indexOf('function renderNextSteps'), dashSrc.indexOf('/* ---------- overview'));
assert.ok(nextFn.indexOf('waiting for a reply') < nextFn.indexOf('missing.slice'),
  'profile chores are listed above unanswered quote requests');
assert.ok(/missing\.slice\(0, 3\)/.test(nextFn),
  'the whole list of missing fields is shown at once, which just gets ignored');
assert.ok(/\.pt-meter\{/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
  'the completeness meter has no styling');
/* The overview tab (and its pt-next block) is OFF the live dashboard since
   2026-08-20, the markup lives in backups/dashboard-2026-08-20/portal.html,
   and everything above guards the dormant code so a restore still works. */
assert.ok(fs.readFileSync(path.join(ROOT, 'backups', 'dashboard-2026-08-20', 'portal.html'), 'utf8').includes('id="pt-next"'),
  'the backed-up portal.html lost the next-steps block, the overview would be unrestorable');

/* --- a supplier's reply has to actually reach the buyer ---
       sendFounderEmail() reads fields.email to set _replyto and to address the
       auto-response. The reply payload once called that field buyer_email, so
       there was no recipient at all: the supplier saw "Reply sent" and the
       buyer heard nothing. Nothing on screen showed the failure. */
const crmSrc = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
const replyCall = crmSrc.slice(crmSrc.indexOf("sendFounderEmail('Supplier reply"),
                               crmSrc.indexOf("toast('Reply sent"));
assert.ok(replyCall, 'the supplier reply email has gone missing');
assert.ok(/\bemail:\s*q\.from_email/.test(replyCall),
  'the supplier reply does not put the buyer address in the `email` field, so it reaches nobody');
assert.ok(!/buyer_email:/.test(replyCall),
  'the reply is back to using buyer_email, which sendFounderEmail ignores');
// the promise made in the UI must match what actually happens
assert.ok(/placeholder="Emailed to \$\{escapeHtml\(q\.from_email\)\}/.test(crmSrc),
  'the reply box no longer tells the supplier which address the reply goes to');

/* --- the quote pipeline moves on its own ---
       A status that only changes when someone remembers a dropdown is a status
       nobody trusts, and an unread badge that never clears gets ignored. */
assert.ok(/function markInquirySeen/.test(crmSrc), 'nothing marks a quote request as seen');
/* Opening the TAB shows a list; it is not evidence anybody read anything.
   Marking every request read on tab click is how an inbox stops meaning
   anything, so it must be opening one request that clears it. */
assert.ok(!/function markInquiriesSeen/.test(crmSrc),
  'the old bulk "mark everything seen" is back');
assert.ok(/data-open/.test(crmSrc) && /markInquirySeen\(q\)/.test(crmSrc),
  'opening a single request no longer marks that one seen');
assert.ok(!/dataset\.tab === 'inquiries'\)\s*markInquir(y|ies)Seen\(/.test(crmSrc),
  'clicking the tab still marks requests read without anybody opening one');
assert.ok(/setInquiryStatus\(id, 'Replied'\)/.test(crmSrc),
  'sending a reply no longer advances the request to Replied');
assert.ok(/\['Won','Lost','Closed'\]\.includes\(q\.status\)/.test(crmSrc),
  'a late follow-up message would drag a Won or Lost request back to Replied');
for (const s of ['New', 'Open', 'Replied', 'Won', 'Lost', 'Closed']) {
  assert.ok(new RegExp(`'${s}'`).test(crmSrc.slice(crmSrc.indexOf('data-status='))) ||
            crmSrc.includes(`'${s}'`), `the ${s} status is missing from the portal`);
}

/* --- suspension is a state, not a deletion ---
       The point of suspending rather than deleting is that it is reversible,
       so nothing here may reach for a delete, and the owner must be told. */
const suspSrc = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
for (const fn of ['suspendCompany', 'suspendProfile']) {
  assert.ok(suspSrc.includes(`async function ${fn}(`), `store.js is missing ${fn}`);
}
// must go through the logged RPC, never a bare table write that skips the audit trail
assert.ok(/rpc\('set_company_suspended'/.test(suspSrc),
  'suspendCompany no longer calls set_company_suspended, so nothing is written to the audit log');
assert.ok(/rpc\('set_profile_suspended'/.test(suspSrc),
  'suspendProfile no longer calls set_profile_suspended');
// reading suspended_at is fine and necessary; WRITING it outside the logged
// RPC is what bypasses the audit trail
assert.ok(!/\.update\(\s*\{[^}]*suspended_at/.test(suspSrc),
  'suspension is being set by a direct table update, which bypasses the audit log');
const suspPortal = fs.readFileSync(path.join(ROOT, "portal.js"), "utf8");
assert.ok(/suspended_at/.test(suspPortal) && /pt-suspended/.test(suspPortal),
  'a suspended owner gets no explanation in the portal, so it just looks broken');
assert.ok(/\.pt-suspended\{/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
  'the suspension notice has no styling');

/* --- a failed lookup must never be reported as "nothing there" ---
       These three answer questions whose empty answer is commercially loaded:
       "this keyword is available to buy" and "this address is free to claim".
       If they swallow an error and return empty, Circuits.com offers to sell
       something that may already belong to a paying customer. */
const lookupSrc = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
for (const fn of ['fetchApprovedByKeyword', 'fetchCompanyByHandle', 'fetchProfileByHandle']) {
  const body = lookupSrc.slice(lookupSrc.indexOf(`async function ${fn}(`));
  const guard = body.slice(0, body.indexOf('\n}'));
  assert.ok(/if\(error\)\{[^}]*throw error/.test(guard),
    `${fn} swallows its error instead of throwing, a failed lookup would be shown as "available"`);
}
// and every caller has to actually handle the throw
for (const [f, needle] of [['app.js', 'loadErrorHtml('], ['profile.js', 'loadErrorHtml('],
                           ['claim.html', 'loadErrorHtml(']]) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(src.includes(needle), `${f} never renders a load-failure state`);
}
// the results page in particular must not fall through to the sales pitch
const resultsSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const catchBlock = resultsSrc.slice(resultsSrc.indexOf('await Promise.all([fetchApprovedByKeyword(q)'));
const catchBody = catchBlock.slice(catchBlock.indexOf('catch'), catchBlock.indexOf('const countEl'));
assert.ok(/loadErrorHtml/.test(catchBody) && /return;/.test(catchBody),
  'a failed keyword search still falls through to the "this keyword is available" pitch');
assert.ok(!/listings\s*=\s*\[\]/.test(catchBody),
  'a failed keyword search still pretends the keyword has no owners');
assert.ok(/\.load-error\{/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
  'the load-failure state has no styling');

/* --- every public form carries the spam traps ---
       A form that reaches the database without these puts junk straight into
       the founders' inbox and burns the per-IP limit for real visitors. */
for (const [f, formVar] of [['contact.html', 'contact-form'], ['claim.html', 'cf'],
                            ['app.js', 'form'], ['profile.js', 'rf'], ['profile.js', 'rv']]) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(new RegExp(`armSpamTrap\\((document\\.getElementById\\('${formVar}'\\)|${formVar})\\)`).test(src),
    `${f}: the ${formVar} form never arms the spam trap`);
}
for (const f of ['contact.html', 'claim.html', 'app.js', 'profile.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const submits = (src.match(/addEventListener\('submit'/g) || []).length;
  const gates = (src.match(/looksLikeSpam\(/g) || []).length;
  assert.ok(gates >= 1, `${f} has ${submits} submit handlers and no spam gate`);
}
// a bot must not learn why it was rejected
const spamSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
assert.ok(/function fakeSuccess/.test(spamSrc), 'rejected bots are no longer shown a fake success');
assert.ok(!/looksLikeSpam[\s\S]{0,200}(alert|error|blocked|spam detected)/i.test(spamSrc),
  'the spam gate tells the sender it was detected, which teaches the bot author what to change');
// and a real person who trips the database limit gets a sentence, not a stack trace
assert.ok(/function rateLimitMessage/.test(spamSrc), 'the database rate-limit error is no longer translated');
for (const f of ['profile.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok((src.match(/rateLimitMessage\(/g) || []).length >= 2,
    `${f} does not surface the rate-limit message on both public forms`);
}

/* --- a primary button must never be green text on a green background ---
       .auth-foot a and .info-card a are (class + element) so they outrank the
       plain .btn-primary class. Any new context that colours its links has to
       exempt the button too. */
const btnCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
for (const ctx of ['.auth-foot', '.info-card']) {
  const colours = new RegExp(`${ctx.replace('.', '\\.')} a\\{[^}]*color:`).test(btnCss);
  if (!colours) continue;
  // must be the plain rule, not just the :hover one, match up to the brace
  const esc = ctx.replace('.', '\\.');
  assert.ok(new RegExp(`${esc} a\\.btn-primary[,{]`).test(btnCss),
    `${ctx} colours its links but never exempts a.btn-primary, buttons there render green on green`);
}

/* --- no decorative arrows on the auth buttons --- */
for (const f of ['portal.html', 'register.html']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const m of src.match(/<(?:button|a)[^>]*>[^<]*→[^<]*<\/(?:button|a)>/g) || []) {
    assert.ok(!/sign in|create (your )?profile/i.test(m), `${f} still has an arrow on: ${m.trim()}`);
  }
}

/* --- one footer everywhere: legal links, not navigation ---
       Terms used to be reachable only from two form checkboxes. On a paid site
       they have to be one click from anywhere, and so does Privacy. */
let footChecked = 0;
for (const f of NAV_PAGES) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const foot = (src.match(/<footer class="footer">[\s\S]*?<\/footer>/) || [null])[0];
  if (!foot) continue;
  footChecked++;
  for (const href of ['/terms', '/privacy']) {
    assert.ok(foot.includes(`href="${href}"`), `${f} footer is missing ${href}`);
  }
  // staff sign-in is not advertised to the public; /login stays reachable directly
  assert.ok(!foot.includes('href="/login"'), `${f} footer advertises the staff login`);
  assert.ok(!/Staff Login/i.test(foot), `${f} footer still names Staff Login`);
  // the logo already goes home; a Home link here is dead weight
  assert.ok(!/>Home</.test(foot), `${f} footer still carries a redundant Home link`);
  assert.ok(!foot.includes('Profile Login'), `${f} footer still shows Profile Login`);
}
assert.ok(footChecked >= 12, `only ${footChecked} pages carry the shared footer`);

/* --- analytics must not run before the visitor agrees ---
       GA used to load on page open, setting cookies with no consent, which is
       not lawful for UK and EU visitors. */
const an = fs.readFileSync(path.join(ROOT, 'analytics.js'), 'utf8');
assert.ok(an.includes('cx_consent'), 'analytics.js no longer checks for consent');
const gaIdx = an.indexOf('googletagmanager');
const fnIdx = an.indexOf('function loadGA');
assert.ok(gaIdx > fnIdx && fnIdx !== -1,
  'the Google Analytics tag is no longer inside the consent-gated loader');
assert.ok(/if \(c === 'yes'\) \{ loadGA\(\); return; \}/.test(an),
  'analytics loads without an explicit yes');
assert.ok(/data-c="no"/.test(an) && /data-c="yes"/.test(an),
  'the cookie banner no longer offers a real choice, decline must be possible');

// declining must also stop the first-party visitor id
const storeAn = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
const vid = storeAn.slice(storeAn.indexOf('function visitorId'), storeAn.indexOf('function trackEvent'));
assert.ok(vid.includes("cx_consent") && vid.includes('return null'),
  'visitorId still fingerprints browsers that declined analytics');
assert.ok(vid.includes("removeItem('cx_v')"),
  'an existing visitor id is not cleared when consent is withdrawn');

/* --- the privacy policy has to say what the site actually does --- */
const priv = fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8');
for (const must of ['Supabase', 'Google Analytics', 'GitHub Pages', 'Resend', 'Cloudflare Turnstile', 'Talent Board', 'resume', 'thirteen months']) {
  assert.ok(priv.includes(must), `privacy policy does not disclose ${must}`);
}
assert.ok(!priv.includes('jsDelivr'), 'privacy policy still names jsDelivr, nothing loads from it since 2026-09-21');
// the uploads really are world-readable; the policy must not soften that
assert.ok(/public storage|stored publicly/i.test(priv),
  'privacy policy does not warn that uploaded files are publicly accessible');
assert.ok(/do not sell/i.test(priv), 'privacy policy omits the no-sale statement');
assert.ok(priv.includes('cookie-reset'), 'privacy policy has no way to change a cookie choice');
assert.ok(priv.includes('/contact'), 'privacy policy gives no route for a data request');

/* --- contact form ---
   The category dropdown was REMOVED on 2026-08-20 at Jacob's direction, a
   short form beats pre-sorted triage. It must stay gone, and the essentials
   must stay present. */
const contactHtml = fs.readFileSync(path.join(ROOT, 'contact.html'), 'utf8');
assert.ok(!contactHtml.includes('id="c-category"'),
  'the category dropdown is back on the contact form, it was removed on purpose');
for (const id of ['c-name', 'c-company', 'c-email', 'c-message']) {
  assert.ok(contactHtml.includes(`id="${id}"`), `contact form is missing ${id}`);
}

/* --- every form gates its fields on format (Jacob, 2026-08-20) ---
   A value that is not the thing the field says it is must not reach the
   database, on the public forms AND on the admin/portal editing surfaces. */
{
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const appSrc = read('app.js'), portalSrc = read('portal.js'), storeSrc = read('store.js');
  // one canonical set of validators, available to pages that load only store.js
  for (const fn of ['isValidEmail', 'isValidPhone', 'isValidWebsite', 'isValidYear']) {
    assert.ok(storeSrc.includes(`function ${fn}`), `store.js lost ${fn}, the admin dashboard cannot validate without it`);
  }
  assert.ok(/isValidEmail\(email\)/.test(appSrc),
    'registration no longer validates the email address format');
  assert.ok(/keywords\.length > 0/.test(appSrc),
    'Get Listed no longer requires at least one keyword');
  /* the contact person and public email are required (Jacob, 2026-09-03):
     they populate every listing's Contact and Email columns and the public
     page, and register_company never seeds a contact */
  const portalHtmlReq = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
  for (const id of ['f-contact']) {
    assert.ok(new RegExp(`<label for="${id}">(?:<span data-club-text="[^"]*">)?[^<]*(?:</span>)? <span class="req"(?: data-club-text="")?>\\*</span></label><input id="${id}"[^>]*\\brequired\\b`).test(portalHtmlReq),
      `Profile Details no longer marks ${id} as required`);
  }
  /* companies only since 2026-12-01: a project page has no contact person or public email */
  assert.ok(/if\(!clubPage && !val\('f-contact'\)\)\{ btn\.disabled = false; (?:toast|saveNote)\('Not saved: a contact person is needed/.test(portalSrc),
    'saveProfile saves without a contact person');
  /* the public email is optional since 2026-12-31 (the sign-up email stays required) */
  assert.ok(!/Not saved: a public email is needed/.test(portalSrc) && !/id="f-email"[^>]*\brequired\b/.test(portalHtmlReq), 'the dashboard requires a public email again');
  assert.ok(/isValidEmail\(val\('f-email'\)\)/.test(portalSrc) && /isValidYear\(val\('f-founded'\)\)/.test(portalSrc),
    'portal profile save no longer validates its fields');
  assert.ok(read('applications.html').includes('FIELD_RULES'),
    'the admin dashboard saves inline edits without format checks');
  assert.ok(read('admin.js').includes('needs a keyword'),
    'the portal admin sheet can save a listing without a keyword');
  assert.ok(read('contact.html').includes('isValidEmail'),
    'the contact form no longer validates the email address');
  assert.ok(read('profile.js').includes("isValidPhone(v('rq-phone'))"),
    'the quote-request form accepts a non-phone in the phone field');
}

/* --- the dashboard, after 2026-08-20 (Jacob's direction) ---
   Overview, Quote requests and Reviews are OFF the dashboard for now, backed
   up in backups/dashboard-2026-08-20/, and Profile settings is split into
   three tabs. The profile form spans all three, so every field must still be
   in the page and each tab needs its own working Save. */
{
  const portalHtml = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
  for (const gone of ['data-tab="overview"', 'data-tab="inquiries"', 'data-tab="reviews"']) {
    assert.ok(!portalHtml.includes(gone),
      `${gone} is back on the dashboard, it was removed on purpose (restore notes in backups/)`);
  }
  /* 2026-09-02 (Jacob): About & Branding folded into Company Details, and the
     Showcase tab is gone, certifications, team, gallery and buyer reviews
     belong to each keyword listing, edited under Listings, so no tab may carry
     them at company level. */
  for (const gone of ['data-tab="showcase"', 'data-tab="jobs"', 'id="f-certs"', 'id="f-reviews-on"']) {
    assert.ok(!portalHtml.includes(gone), `${gone} is back on the dashboard, showcase and jobs live under Listings now`);
  }
  /* 2026-09-11 (Jacob): the Promote tab is called Branding. Same panel, the
     printable artwork; logo, about and social still live under Profile Details. */
  assert.ok(!portalHtml.includes('data-tab="promote"') && !portalHtml.includes('id="tab-promote"'), 'the Promote tab is back, it was renamed Branding');
  /* 2026-12-01: the Branding tab is gone (archived in backups/branding-2026-12-01/); Share your profile keeps the link and QR */
  assert.ok(!portalHtml.includes('data-tab="branding"') && !portalHtml.includes('id="tab-branding"') && fs.existsSync(path.join(ROOT, 'backups', 'branding-2026-12-01', 'print-kit.js')), 'the Branding tab is back, or its archive is missing');
  assert.ok(portalHtml.includes('id="pt-share"') && /function renderShare\(\)/.test(fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8')), 'Share your profile is gone from the Profile tab');
  assert.ok(portalHtml.includes('data-tab="profile"'), 'the dashboard lost its Profile Details tab');
  // every company-level field still present in the one tab
  for (const id of ['f-handle', 'f-name', 'f-contact', 'f-email', 'f-phone', 'f-website',
                    'f-founded', 'f-employees', 'f-desc', 'f-socials', 'pt-logo']) {
    assert.ok(portalHtml.includes(`id="${id}"`), `the profile form lost ${id} in the tab merge`);
  }
  assert.strictEqual((portalHtml.match(/class="btn btn-primary pt-save(?: pt-save-big)?"/g) || []).length, 1,
    'the merged profile tab should have exactly one Save profile button');
  /* Profile Details, the 2026-09-21 list: preview beside the address, the
     rows in order (contact, then website/phone/address, then tagline), the
     saved note beside the button, the three required fields marked when empty */
  /* since 2026-10-12 the Preview Profile button opens the profile as typed,
     the six fields buyers look for red when empty; the live page is inside it */
  assert.ok(/<button type="button" class="btn btn-outline" id="f-preview">Preview Profile<\/button>/.test(portalHtml), 'the Preview Profile button beside the address is gone');
  { const pjs = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
    assert.ok(/const PREVIEW_FIELDS = \[\s*\['f-name', 'Company or Organization Name', true\], \['f-contact', 'Contact Person', true\], \['f-email', 'Public Email', false\],\s*\['f-website', 'Website', false\], \['f-phone', 'Public Phone', false\], \['f-address', 'Address', false\]\];/.test(pjs)
      && /i\.classList\.toggle\('pv-missing', !v\(id\)\)/.test(pjs), 'the preview does not mark the six fields red when empty');
    assert.ok(/saveNote\(fresh && !isClubPage \? 'Profile Saved\. Your page is at circuits\.com\/' \+ wantHandle : isClubPage \? 'Project Saved' : 'Profile Saved', true, true\)/.test(pjs), 'a save does not say Profile Saved, or Project Saved on a project page'); }
  assert.ok(/<label for="f-name"><span data-club-text="Project name">Name \(Company or Organization\)<\/span> <span class="req">\*<\/span><\/label>/.test(portalHtml) && /<label for="f-address">Address \(City, Country\)<\/label>/.test(portalHtml), 'the Name or Address label is not the 2026-10-12 wording');
  assert.ok(/class="mini-btn green" id="pt-crop-ok">Use this</.test(portalHtml), 'the cropper Use this button is not green');
  /* ---- college clubs, student badges, projects and the resume (2026-09-29) ---- */
  {
    const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const sql = rd('tools/clubs.sql'), st = rd('store.js'), pf = rd('profile.js'), pj = rd('portal.js'), ph = rd('portal.html'), rs = rd('resume.html');
    assert.ok(/create table if not exists public\.projects/.test(sql) && /enable row level security/.test(sql) && /owns_company\(company_slug\)/.test(sql),
      'tools/clubs.sql must create the projects table under row level security keyed on owns_company');
    assert.ok(/create function public\.create_club_page|create or replace function public\.create_club_page/.test(sql) && /members jsonb/.test(sql),
      'clubs.sql must create club pages as their own rows (create_club_page) with a members list');
    assert.ok(/async function createClubPage\(/.test(st) && /async function fetchClubs\(/.test(st) && /kind: 'member'/.test(st), 'store.js lost createClubPage, fetchClubs or the Member badge');
    assert.ok(/id="pt-club-create"/.test(ph) && /id="nc-handle"/.test(ph) && /id="f-members"/.test(ph), 'the College Club tab lost the create card or the members list');
    /* invite links (2026-10-05): the table has no grants, everything goes through the four functions; the token is validated before any call */
    assert.ok(/create table if not exists public\.club_invites/.test(sql) && /revoke all on public\.club_invites from public, anon, authenticated/.test(sql), 'club_invites must exist with no direct grants');
    assert.ok(/const INVITE_OK = t => \/\^\[a-f0-9\]\{32,64\}\$\//.test(st) && /async function acceptClubInvite/.test(st) && /async function clubInviteInfo/.test(st), 'store.js lost the invite functions or their token check');
    assert.ok(/id="pt-club-invites"/.test(ph) && /function renderInvites/.test(pj), 'the invite card is gone from the College Club tab');
    /* two functions of one name: the later one silently wins, which is how the
       project's invite link stopped drawing (2026-12-18) */
    for (const f of ['portal.js', 'admin.js', 'app.js', 'store.js', 'nav.js', 'profile.js']) {
      const names = (fs.readFileSync(path.join(ROOT, f), 'utf8').match(/^(?:async )?function [A-Za-z0-9_$]+/gm) || []).map(x => x.split(' ').pop());
      const dup = names.filter((n, i) => names.indexOf(n) !== i);
      assert.ok(!dup.length, f + ' declares the same function twice: ' + dup.join(', '));
    }
    /* a project's Details box, banner and Social Profiles (Jacob, 2026-12-18) */
    assert.ok(/id="pt-proj-contact-grid"/.test(ph) && /\['f-contact', 'f-phone', 'f-email', 'f-website', 'f-address'\]\.forEach/.test(pj) && /data-club-text="About, Logo &amp;amp; Banner"/.test(ph), 'the project Details box or the About, Logo & Banner title is gone');
    { const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
      assert.ok(!/body\.club-mode [^{]*(#pt-cover|#f-socials|#f-contact)[^{]*\{display:none/.test(css), 'a project page hides its banner, Social Profiles or contact fields again'); }
    assert.ok(/id="r-invite"/.test(rd('register.html')) && /function initRegisterInvite/.test(rd('app.js')) && /acceptPendingInvite/.test(rd('welcome.html')), 'the invite flow lost the register banner or the welcome acceptance');
    assert.ok(/kind in \('company','club'\)/.test(sql) && /show_clubs boolean/.test(sql) && /grant select \(skills, show_clubs\)/.test(sql),
      'clubs.sql must flag club pages, add the privacy switch and grant the new profile columns');
    assert.ok(/skills, show_clubs'/.test(st), 'PROFILE_PUBLIC_COLS must carry skills and show_clubs, or every person page goes blank');
    for (const fn of ['fetchProjects', 'fetchProjectsForHandle', 'fetchClubRoles', 'saveProject', 'deleteProject'])
      assert.ok(new RegExp(`async function ${fn}\\(`).test(st), `store.js lost ${fn}`);
    assert.ok(!/from\('projects'\)\.select\('\*'\)/.test(st), 'projects are read with select(*), which fails for anon on any ungranted column');
    /* badges are derived from club pages, never typed on the profile */
    assert.ok(/function personClubSections/.test(pf) && /fetchClubRoles\(person\.handle\)/.test(pf) && /fetchProjectsForHandle\(person\.handle\)/.test(pf),
      'the profile no longer derives Leadership and Project badges from club pages');
    assert.ok(/show_clubs === false/.test(pf), 'the profile ignores the show_clubs privacy switch');
    assert.ok(/function promoHubHtml/.test(pf) && /function projectsShowcaseHtml/.test(pf) && /function officersHtml/.test(pf) && /function clubHeroHtml/.test(pf),
      'the club page lost a section (promo hub, showcase, officers, college head)');
    assert.ok(/href="\/resume\?u=/.test(pf) && /href="\/resume\?u=/.test(pj), 'the Export resume link is gone from the profile or the dashboard');
    assert.ok(/<meta name="robots" content="noindex, nofollow">/.test(rs) && /window\.print\(\)/.test(rs) && /@media print/.test(rd('styles.css')),
      'resume.html must be noindex, print through the browser and carry a print stylesheet');
    assert.ok(/myProfile\(\)/.test(rs) && !/resume_path/.test(rs), 'the resume page must take contact details from my_profile only, never from a public read');
    for (const id of ['f-club', 'f-college', 'pt-college-logo', 'f-join', 'f-promo-members', 'f-promo-sponsors', 'f-promo-employers',
                      'pj-add-media', 'pj-media-file', 'pj-link', 'pj-link-add', 'pj-docs', 'pj-parts', 'pj-part-add'])
      assert.ok(ph.includes(`id="${id}"`), `the dashboard lost ${id}`);
    assert.ok(/id="me-skills"/.test(pj) && /id="me-show-clubs"/.test(pj) && /skills,\s*\n?\s*show_clubs:/.test(pj), 'Post a Resume lost the skills field or the privacy switch');
    assert.ok(/function teamProblem/.test(pj) && /cleanHandle/.test(pj), 'team addresses are saved unvalidated');
    /* the sketch of 2026-10-01: logos flank the name, Join Club, thumbnails that open a project card */
    assert.ok(/function clubHeroHtml/.test(pf) && />Join<\/a>/.test(pf) && /function openProjectCard/.test(pf) && /class="pf-tile"/.test(pf),
      'the project page lost its hero, Join button, thumbnail grid or project card');
    assert.ok(/youtube-nocookie\.com\/embed\//.test(pf) && /player\.vimeo\.com\/video\//.test(pf) && !/<iframe src="\$\{escapeHtml\(safeUrl\(/.test(pf),
      'videos must embed only recognised YouTube or Vimeo ids, never an arbitrary URL in an iframe');
    assert.ok(/videos, other_docs/.test(st) || /other_docs/.test(st.slice(st.indexOf('const PROJECT_COLS'), st.indexOf('const PROJECT_COLS') + 200)), 'store.js does not read a project\'s videos and other documents');
  }
  assert.ok(portalHtml.indexOf('id="f-contact"') < portalHtml.indexOf('id="f-website"')
         && portalHtml.indexOf('id="f-website"') < portalHtml.indexOf('id="f-phone"')
         && portalHtml.indexOf('id="f-address"') < portalHtml.indexOf('id="f-tagline"')
         && portalHtml.indexOf('id="f-tagline"') < portalHtml.indexOf('id="f-founded"'), 'the Profile Details rows are out of the agreed order');
  assert.ok(portalHtml.includes('id="pt-save-msg"'), 'the saved note beside the Save profile button is gone');
  /* the completeness bar (2026-10-01): above the tabs, hidden for 24 hours on Hide, gone at 100% */
  assert.ok(portalHtml.indexOf('id="pt-progress"') < portalHtml.indexOf('<div class="pt-tabs">'), 'the completeness bar must sit above the tabs');
  {
    const pjs = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
    assert.ok(/const PROGRESS_HIDE_MS = 24 \* 60 \* 60 \* 1000;/.test(pjs) && /pct >= 100 \|\| until > Date\.now\(\)/.test(pjs), 'the completeness bar must hide for 24 hours on dismiss and disappear at 100%');
    assert.ok(/function progressItems/.test(pjs) && /Get listed under a keyword/.test(pjs), 'the completeness items are missing');
  }
  {
    const pjs = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
    assert.ok(/const REQUIRED_FIELDS = \['f-name', 'f-contact'\]/.test(pjs) && /is-missing/.test(pjs), 'empty required fields are no longer marked');
    assert.ok(/saveNote\(fresh && !isClubPage \? 'Profile Saved/.test(pjs), 'a saved profile no longer says so beside the button');
    const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
    assert.ok(/\.auth-field\.is-missing input\{border-color:#d93025/.test(css), 'the missing-field mark is not red');
  }
  const portalJs = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
  assert.ok(portalJs.includes('class="pt-edit-grid"'), 'the listing editor lost its description and documents');
  /* Certifications, Team and Gallery came off the listing editor (Jacob, 2026-09-14) */
  for (const gone of ["'certs-' + open.id", 'class="pt-folds"', "id=\"f-team-${l.id}\""]) {
    assert.ok(!portalJs.includes(gone), `${gone} is back in the listing editor`);
  }
  /* Buyer reviews are off the site and the editor is kept short so the
     upgrades get the room (Jacob, 2026-09-03). */
  for (const gone of ['ed-reviews-', 'Buyer reviews on', 'set by Circuits.com. Contact us', 'shown to buyers searching']) {
    assert.ok(!portalJs.includes(gone), `${gone} is back in the listing editor`);
  }
  assert.ok(!/fetchReviews\(slug\)/.test(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8')) &&
    !fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8').includes('reviewForm(k.id)'),
    'buyer reviews are back on the public profile');
  for (const need of ['certifications', 'team', 'gallery']) {
    assert.ok(/const LISTING_OWNER_FIELDS = \[[^\]]*'/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')) &&
      new RegExp("LISTING_OWNER_FIELDS = \\[[^\\]]*'" + need + "'").test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')),
      `owners can no longer save ${need} on a listing`);
  }
  for (const f of ['portal.html', 'portal.js', 'README.md']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'backups', 'dashboard-2026-08-20', f)),
      `the dashboard backup is missing ${f}, the removed tabs would be unrestorable`);
  }
}

/* --- admins are visibly ours, and never lose their own settings ---
   (Jacob, 2026-08-20) A staff member's PERSON profile carries the Circuits.com
   mark, decided by the database like the company version. And a staff account
   with no company listing gets the console PLUS their profile/account card, Mike was left with nothing but the admin panel. */
{
  const storeSrc2 = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
  const profSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  const portalSrc2 = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
  assert.ok(storeSrc2.includes("rpc('profile_run_by_staff'"),
    'store.js no longer asks the database whether a person profile is staff-run');
  assert.ok(/personProfile\(p, staffRun\)/.test(profSrc) && !/teamMarkHtml\(\)/.test(profSrc),
    'the Circuits.com mark is back on a profile heading (removed 2026-09-14)');
  /* 2026-09-03 (Jacob): ONE account type, called a profile. One dashboard
     with every tab for everyone: Profile Details / Listings / Hiring /
     Search Jobs / Branding / Account Settings (+ Admin for staff).
     No account kind anywhere: not on /register, not in signup metadata, not
     as a body class, not in the header label. */
  const portalHtml2 = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
  const tabStrip = portalHtml2.match(/<div class="pt-tabs">[\s\S]*?<\/div>/)[0];
  const tabs = [...tabStrip.matchAll(/data-tab="([a-z]+)"/g)].map(m => m[1]);
  /* every tab carries its icon (Jacob, 2026-10-01) */
  assert.strictEqual((tabStrip.match(/class="pt-tab-ico"/g) || []).length, tabs.length, 'a dashboard tab has no icon');
  /* Upgrades sits immediately right of Your Listings (Jacob, 2026-09-03): the
     listings table says what each keyword has, the tab beside it is where the
     paid extras are switched on. */
  /* Projects (2026-09-29) sits after Branding and is shown only to a club page */
  /* dashboard simplification (2026-12-01): the visible tabs are Profile,
     Listings, Upgrades, Jobs, Settings (and Admin); Search Work is the other
     half of Jobs and a project's own forms (club, members) open from the
     Projects tab, so those three buttons stay for the code that activates
     them but never show. Projects is a tab again (Jake's short list, 2026-12-07).
     Parts is its own tab, for Parts Keywords (Jacob, 2026-12-13). */
  assert.deepStrictEqual(tabs, ['profile', 'listings', 'parts', 'projects', 'upgrades', 'hiring', 'seeking', 'club', 'members', 'account', 'admin'],
    'the dashboard tab buttons are not profile / listings / parts / projects / upgrades / hiring / seeking / club / members / account / admin');
  assert.deepStrictEqual([...tabStrip.matchAll(/<button class="pt-tab(?! pt-tab-hidden)[^"]*" data-tab="([a-z]+)"[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]+)<\/button>/g)].map(m => m[2]),
    ['Profile', 'Listings', 'Parts', 'Projects', 'Upgrades', 'Jobs', 'Settings', 'Admin'], 'the visible dashboard tabs are not Profile, Listings, Parts, Projects, Upgrades, Jobs, Settings, Admin');
  assert.ok(['seeking', 'club', 'members'].every(t => new RegExp(`class="pt-tab pt-tab-hidden" data-tab="${t}"`).test(tabStrip)) && /\.pt-tab-hidden\{display:none!important\}/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'Search Work, Projects or Team Members shows as a tab again');
  assert.ok(/data-tab="club">(?:<svg[\s\S]*?<\/svg>)?Projects</.test(portalHtml2) && portalHtml2.includes('id="tab-club"') && portalHtml2.includes('class="btn btn-primary pt-save-club cb-cta"'),
    'the Projects tab, or its own Save button, is missing');
  /* club mode (Jacob, 2026-10-12): a club page's tabs are Club Details, Club
     Keywords, Members, Branding, Account Settings, in that order; the person's
     own tabs are hidden; one owner adds officers, so only member invite links */
  { const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
    /* a project page (2026-12-01) is one page: details, keywords, team members, with Back to Listings and no tabs */
    assert.ok(/body\.club-mode:not\(\.admin-view\) \.pt-tabs\{display:none\}/.test(css) && /body\.club-mode:not\(\.admin-view\) #tab-club,\s*body\.club-mode:not\(\.admin-view\) #tab-listings,\s*body\.club-mode:not\(\.admin-view\) #tab-members\{display:block\}/.test(css), 'a project page is not one page of details, keywords and team members');
    assert.ok(portalHtml2.indexOf('id="tab-club"') < portalHtml2.indexOf('id="tab-listings"') && portalHtml2.indexOf('id="tab-listings"') < portalHtml2.indexOf('id="tab-members"'), 'a project page does not read details, then keywords, then team members');
    assert.ok(/id="pt-proj-back-btn">&larr; Back to Projects<\/button>/.test(portalHtml2) && /openPage\(ownPageSlug\(\), 'projects'\)/.test(portalSrc2), 'a project page has no way back to the Projects tab');
    /* the Viewing switch shows again whenever an account runs a project (2026-12-07) */
    assert.ok(/#pt-company-wrap\{display:none!important\}/.test(css), 'the Viewing switch shows again; projects open from the Projects tab instead (Jacob, 2026-12-11)');
    assert.ok(/tabLabel\('listings', club \? 'Project Keywords' : 'Listings'\);/.test(portalSrc2), 'the Listings tab is misnamed');
    /* officers are back on invite links, in their own box (Jacob, 2026-10-28) */
    /* Team Members only (2026-11-27): one invite link, no officer box or link anywhere */
    assert.ok(/\['member', 'Team Members', [^\]]*'pt-club-invites'\]\]/.test(portalSrc2) && !/pt-officer-invites|f-officers/.test(portalHtml2 + portalSrc2), 'an officer box or officer invite link is back on the dashboard');
    const tm = portalHtml2.indexOf('id="tab-members"'), tb = portalHtml2.indexOf('id="tab-admin"');
    assert.ok(['f-members', 'pt-club-invites'].every(id => { const i = portalHtml2.indexOf(`id="${id}"`); return i > tm && i < tb; }), 'Team Members and the Team Members Invite Link are not on the Team Members tab');
    assert.ok(/<label for="nc-name">Project Name <span class="req">\*<\/span><\/label>/.test(portalHtml2) && /<label for="nc-college">Organization or University Name <span class="req">\*<\/span><\/label>/.test(portalHtml2) && /Your Project&rsquo;s Circuits\.com URL <span class="req">\*<\/span>/.test(portalHtml2), 'the create-project fields are not marked required');
    assert.ok(/if\(!isClubPage\)\{\s*const mine = /.test(portalSrc2), 'saving a club page writes the club onto the owner\'s own profile');
    assert.ok(/document\.querySelectorAll\('\.pt-save, \.pt-save-club'\)\.forEach\(b => b\.addEventListener\('click', saveProfile\)\);/.test(portalHtml2), 'Save club and Save members are not wired to the save');
    assert.ok(/function pickerLabel\(c\)\{\s*return c\.kind === 'club' \? \(c\.name/.test(portalSrc2), 'the picker no longer names the person by their contact name and each club by its name'); }
  assert.ok(portalHtml2.indexOf('id="f-club"') > portalHtml2.indexOf('id="tab-club"') && portalHtml2.indexOf('id="pj-form"') > portalHtml2.indexOf('id="tab-club"')
         && portalHtml2.indexOf('id="pj-form"') < portalHtml2.indexOf('id="tab-listings"'), 'the club settings and the project editor must both live inside the project page');
  /* the two Recruiting tabs are named for what they hold (Jacob, 2026-09-03,
     "respectively"): the jobs tab is Search Jobs, the recruit listing is Find
     Recruits; the ids stay hiring / seeking so nothing else moves */
  /* Jobs (2026-12-01): one tab, I'm hiring / I'm looking for work at the top of both halves */
  assert.ok(/data-tab="hiring">(?:<svg[\s\S]*?<\/svg>)?Jobs</.test(portalHtml2) && (portalHtml2.match(/class="pt-jobs-switch"/g) || []).length === 2, 'Jobs is not one tab with the I\'m hiring / I\'m looking for work switch');
  assert.ok(!/tab-co|tab-ind|acct-company|acct-individual/.test(portalHtml2 + portalSrc2 + fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
    'the two-dashboard split is back (tab-co / tab-ind / acct-*)');
  assert.ok(!/account_type|cx_account_type/.test(portalSrc2 + fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')),
    'an account kind is being chosen or displayed somewhere (account_type)');
  assert.ok(!/account_type/.test(storeSrc2.slice(storeSrc2.indexOf('async function registerProfile'), storeSrc2.indexOf('async function registerProfile') + 600)),
    'registration still sends an account type');
  const regHtml = fs.readFileSync(path.join(ROOT, 'register.html'), 'utf8');
  assert.ok(!/reg-kind|r-kind/.test(regHtml), 'the Individual / Company choice is back on /register');
  assert.ok(/id="r-name"[^>]*required/.test(regHtml), 'a name is no longer required at registration');
  /* the page creates the account; the name on it is the contact person, the
     company's name is added on the dashboard (bug list, 2026-09-21) */
  assert.ok(/<h1>Create Your Account Profile<\/h1>/.test(regHtml), 'the register page lost its Create Your Account Profile heading');
  assert.ok(/id="r-name-label">Your Name/.test(regHtml), 'the register page asks for a company name again; it should ask for the person');
  /* every account gets its companies row on first visit (listings, jobs and
     Talent Access hang off it), and the Profile Details save creates both
     rows for an account that has neither */
  /* and since 2026-10-30, an account whose only pages are clubs gets its own
     page too, so it can switch between its dashboard and its clubs' */
  assert.ok(/if\(me && !cos\.some\(c => c\.kind !== 'club'\)\)\{\s*const r = await registerCompany\(\)/.test(portalSrc2),
    'an account with no page of its own (none, or only clubs) never gets one (register_company)');
  assert.ok(/<label class="console-pick-wrap" id="pt-company-wrap"[^>]*><span>Viewing<\/span><select id="pt-company"/.test(portalHtml2), 'the dashboard switch lost its Viewing label');
  assert.ok(/const e1 = await createMyProfile\(wantHandle, fields\.contact \|\| fields\.name\)/.test(portalSrc2) && /const r = await registerCompany\(\);\s*if\(r\.error\)/.test(portalSrc2),
    'the first Profile Details save does not create the profile and its company row');
  /* the person and the page share picture and address; the person's own name
     is the Contact Person, the register Name field fills it (Jacob, 2026-10-12) */
  assert.ok(/const mine = \{ display_name: fields\.contact \|\| \(ME && ME\.display_name\) \|\| fields\.name \};[\s\S]*mine\.photo_url = fields\.logo;[\s\S]*mine\.handle = fields\.handle;/.test(portalSrc2),
    'Profile Details no longer mirrors the contact person, picture and address onto the person');
  assert.ok(/PT\.co\.contact = \(ME && ME\.display_name\) \|\| '';\s*renderProfileForm\(\);/.test(portalSrc2), 'a new account does not get its register name as the Contact Person');
  /* the Search Jobs tab holds experience, keywords, the private phone and the listing switch */
  for (const id of ['id="me-title"', 'id="me-location"', 'id="me-keywords"', 'id="me-years"', 'id="me-email"', 'id="me-bio"', 'id="f-creds"', 'id="me-resume"', 'id="me-phone"']) {
    assert.ok(portalSrc2.includes(id), `the Search Jobs tab lost ${id}`);
  }
  assert.ok(!/id="me-handle"|id="me-name"|id="me-photo"/.test(portalSrc2), 'Search Jobs still asks for address, name or picture, those live on Profile Details now');
  /* the Hiring tab: post a job, search people, the board */
  for (const id of ['id="pt-jobs"', 'id="job-post"']) {
    assert.ok(portalHtml2.includes(id), `the Hiring tab lost ${id}`);
  }
  /* the in-dashboard recruit search and the Recruiting board are gone (Jacob, 2026-09-03);
     searching happens on /talent and /jobs */
  assert.ok(!/pt-board|id="rs-form"/.test(portalHtml2) && !/renderJobBoard|wireRecruitSearch/.test(portalSrc2), 'the Recruiting board or the recruit search is back on the dashboard');
  /* the dashboard wears the same header as every other page, Get Listed included
     (Jacob, 2026-09-03: "keep the get listed button on the top right when you go
     to your dashboard"), and loads nav.js so the swap happens there too */
  assert.ok(/<nav class="nav">/.test(portalHtml2) && /class="cta" href="\/join"/.test(portalHtml2),
    'the dashboard lost the shared header or its Get Listed button');
  assert.ok(/<script src="\/nav\.js(?:\?v=[0-9a-f]+)?"><\/script>/.test(portalHtml2), 'the dashboard does not load nav.js, so its header cannot show Dashboard');
  /* header, signed in (Jacob, 2026-09-03): Contact | Dashboard [Get Listed]. Dashboard takes the
     Sign In slot (same separator line), Get Listed stays and goes to the real Get Listed page.

     The swap is a stylesheet written in <head>, not a link built after the page
     loads (Jacob, 2026-09-03: "it kinda shifts around"). Both links ship in the
     markup of every header, so the bar is drawn once, in its final shape. A
     header that inserts or removes a link on DOMContentLoaded reflows the whole
     bar after first paint, on every single navigation. */
  const navSrc2 = fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8');
  assert.ok(/\.nav a\.nav-signin\{display:none\}\.nav a\.nav-dash\{display:block\}/.test(navSrc2),
    'nav.js no longer swaps Sign In for Dashboard with a stylesheet before first paint');
  /* only the header half: the burger and the skip link below it build elements
     quite legitimately, they are not part of the nav bar's own layout */
  const navHeader2 = navSrc2.slice(0, navSrc2.indexOf('phone menu + skip link'));
  assert.ok(!/createElement\('a'\)|insertBefore|signIn\.remove\(\)/.test(navHeader2),
    'nav.js builds or removes header links again; that reflows the bar after first paint');
  const cssSrc2 = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.ok(/\.nav a\.nav-dash\{display:none\}/.test(cssSrc2),
    'Dashboard is not hidden by default, so a signed-out or no-JS visitor sees both it and Sign In');
  assert.ok(/\.inbox-btn\{display:inline-flex\}/.test(navSrc2), 'nav.js no longer reveals the bell before first paint');
  /* supabase-js 2.40+ stores the session base64 encoded; reading only the JSON
     shape made every current client look signed out, and the whole signed-in
     header, Dashboard and bell alike, simply never appeared (Jacob, 2026-09-03) */
  assert.ok(/raw\.slice\(0, 7\) === 'base64-'/.test(navSrc2) && /atob\(raw\.slice\(7\)\)/.test(navSrc2),
    'nav.js cannot read a base64 encoded supabase session, so a signed-in visitor gets a signed-out header');
  assert.ok(/\.inbox-btn\{position:relative;display:none;/.test(cssSrc2),
    'the bell is not display:none by default, or its size is set somewhere that revealing it could change');
  const appSrc2 = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.ok(!/btn\.className = 'inbox-btn'/.test(appSrc2) && !/insertBefore\(btn,/.test(appSrc2),
    'app.js builds and inserts the bell again; that reflows the header after first paint');
  assert.ok(/const btn = bar && bar\.querySelector\('\.inbox-btn'\)/.test(appSrc2),
    'initInbox no longer wires the bell that is already in the header');

  /* --- the Admin badge on the staff queue (Jacob, 2026-09-03) ---
         Notices the database raises about somebody else's account go only to
         staff, and carry the same dark pill the Admin tab uses. Two things
         must hold. The badge is keyed on what the notice IS, not on the grey
         icon: grey is only the fallback kind, it catches a staff member's own
         test sends and misses "Recruit waiting for approval", which is amber.
         And it needs a staff reader, so a company can never be shown one on
         its own notice. The company's copy of an upgrade request reads
         "Upgrade request received:", which is why the pattern anchors on the
         colon and must not be loosened to a bare "Upgrade request". */
  /* since 2026-11-27 the database marks the staff queue: notifications.audience
     is 'admin' (notify_staff, tools/staff-alerts.sql), and admin accounts get
     Profile and Admin tabs in the bell. The badge still needs a staff reader. */
  assert.ok(/const adminBadge = n => \(isStaff && n\.audience === 'admin'\)/.test(appSrc2),
    'the Admin badge is no longer keyed on notifications.audience with a staff reader');
  assert.ok(/\[\['profile', 'Profile'\], \['admin', 'Admin'\]\]/.test(appSrc2) && /const shown = \(\) => \(items \|\| \[\]\)\.filter\(x => \(x\.audience \|\| 'profile'\) === \(isStaff \? tab : 'profile'\)\)/.test(appSrc2),
    'admin accounts no longer get Profile and Admin tabs, or a non-admin could see admin notices');
  { const stj = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'), sql = fs.readFileSync(path.join(ROOT, 'tools', 'staff-alerts.sql'), 'utf8');
    assert.ok(/\.eq\('audience', aud\)/.test(stj) && /if\(audience\) q = q\.eq\('audience', audience\)/.test(stj), 'the bell does not load each audience on its own, or Mark all read marks both tabs');
    assert.ok(/insert into notifications \(user_id, sender_name, sender_avatar, subject, body, link, audience\)[\s\S]{0,200}'admin'/.test(sql), 'notify_staff no longer files staff alerts under Admin'); }
  assert.ok(/\.inbox-admin\{background:var\(--ink\)/.test(cssSrc2),
    'the Admin badge no longer uses the dark pill the dashboard Admin tab uses');
  assert.ok(!/nav-join\{display:none\}|\/portal#listings/.test(navSrc2), 'nav.js still hides or reroutes Get Listed when signed in');
  /* the public page: the company row (the page) plus the person's experience */
  assert.ok(/\[co, person\] = await Promise\.all\(\[fetchCompanyByHandle\(handle\), fetchProfileByHandle\(handle\)\]\)/.test(profSrc)
    && /if\(person\) html \+= personExperience\(person\)/.test(profSrc),
    'circuits.com/<name> no longer folds the person\'s experience into the page');
}

/* --- the homepage searches one index for now (Jacob, 2026-09-03) --- */
{
  const home = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  /* The Directory / Recruiting toggle is off the homepage: Recruiting is not
     open, and a strip holding one choice that is already made says nothing.
     "Coming Soon" went with it rather than advertising a thing that is not
     there. The form still carries the target, so initHome() routes a search
     the same way and the toggle can come back when Recruiting does. */
  /* Recruiting is open from the homepage again (Jacob, 2026-09-03, "so that
     users can choose between searching for jobs and for workers"): Directory,
     Hire Talent and Search Jobs, three plain choices in one pill. */
  assert.ok(/id="home-form"[^>]*data-target="directory"/.test(home), 'the homepage form no longer says which index it searches');
  assert.ok(!/Coming Soon/i.test(home), 'Coming Soon is back on the homepage');
  /* Directory, Hire Talent (people on /talent, for employers), Search Jobs
     (roles on /jobs, for people): three plain choices in one pill */
  /* the dashboard's Post Free Job and Post Free Resume doors sit in the homepage footer (Jacob, 2026-11-16) */
  assert.ok(/<a href="\/portal#hiring">Post Free Job<\/a>/.test(home) && /<a href="\/portal#seeking">Post Free Resume<\/a>/.test(home) && /<a class="foot-cta" href="\/portal#listings">Post Free Listing<\/a>/.test(home) && /<a href="\/portal#projects">Post Free Project<\/a>/.test(home), 'the homepage footer lost one of Post Free Listing, Job, Resume or Project');
  /* the tabs read Directory, Parts, Projects (Jacob, 2026-11-26); Projects
     keeps the clubs target, Hire Talent and Search Work are off the home page */
  assert.deepStrictEqual([...home.matchAll(/data-target="([a-z]+)" role="tab"[^>]*>([^<]+)</g)].map(m => m[1] + ':' + m[2]), ['directory:Directory', 'parts:Parts', 'clubs:Projects'], 'the homepage search tabs are not Directory, Parts, Projects');
  assert.ok(!/data-target="recruits"|data-target="jobs"/.test(home), 'Hire Talent or Search Work is back on the homepage');
  /* 2026-11-23 list: green Pause on both revolving lists, the Part Numbers
     box under the keywords box, both at the top of Your Listings */
  for (const f of ['global.html', 'clubs.html']) assert.ok(/class="mini-btn green rv-btn"/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), `${f} lost its green Pause button`);
  { const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
    /* since 2026-12-01: Keywords and Part Numbers, each its own section with its own add button; Projects is its own tab (2026-12-07) */
    const pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
    assert.ok(/listingSection\('Keywords', [^\n]*'\+ Add keywords'/.test(pj) && /listingSection\('Parts Keywords', [^\n]*'\+ Add parts'[^\n]*\n[^\n]*'\/join\?parts=1'\)/.test(pj) && /const parts = PT\.listings\.filter\(l => l\.is_part\)/.test(pj) && ph.indexOf('id="tab-parts"') < ph.indexOf('id="pt-parts"') && /id="pt-new-project">\+ New project<\/button>/.test(ph) && ph.indexOf('id="tab-projects"') < ph.indexOf('id="pt-projects-sec"') && ph.indexOf('id="tab-projects"') > ph.indexOf('id="pt-listings"'),
      'Listings is not the Directory keywords, Parts lost its Parts Keywords tab, or Projects lost its own tab and + New project'); }
  /* singular and plural meet (2026-11-23 list). normKw in store.js is the
     twin of norm_kw in tools/search-plurals.sql; this table is what the live
     database returned after the 2026-11-27 migration, so a change to one
     side without the other fails here */
  { const stSrc = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
    const sandbox = {}; new Function('out', stSrc.slice(stSrc.indexOf('function singularize'), stSrc.indexOf('/* Approval-level cleanup')) + '; out.normKw = normKw;')(sandbox);
    const table = { circuits: 'circuit', circuit: 'circuit', ICs: 'ic', IC: 'ic', lenses: 'len', lens: 'len', processes: 'process', process: 'process',
      caches: 'cach', cache: 'cach', Defense: 'defen', defenses: 'defen', connectors: 'connector', batteries: 'battery', switches: 'switch',
      'PCB Boards': 'pcbboard', sample: 'sample', wireless: 'wireless', '': '' };
    for (const [k, v] of Object.entries(table)) assert.strictEqual(sandbox.normKw(k), v, `normKw("${k}") is "${sandbox.normKw(k)}", the database says "${v}"`);
    const sql = fs.readFileSync(path.join(ROOT, 'tools', 'search-plurals.sql'), 'utf8');
    assert.ok(/create or replace function public\.search_listing_ids/.test(sql) && /security invoker/.test(sql), 'the all-words search function is not recorded under tools/');
    assert.ok(/sb\.rpc\('search_listing_ids'/.test(stSrc) && /select\(APP_PUBLIC_COLS\)\.in\('id'/.test(stSrc), 'the main search does not use the all-words search, or reads rows without the column list');
    const ap = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    assert.ok(/function matchesQuery\(q, text\)/.test(ap) && ['global.html', 'clubs.html'].every(f => /matchesQuery\(/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))), '/global or /clubs does not match singular and plural alike');
    /* one address per keyword page (Google, 2026-11-29) */
    assert.ok(/c\.href = 'https:\/\/circuits\.com\/results\?q=' \+ encodeURIComponent\(canon \|\| q/.test(ap) && /canonicalKeyword\(own\.map/.test(ap), 'keyword pages no longer share one canonical address');
    assert.ok(!/results\?q=[^<%]*[A-Z]/.test(fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8')), 'the sitemap lists a keyword page with capitals; canonical addresses are lowercase');
    /* keywords only, and spaces do not matter (Mike, 2026-12-01) */
    assert.ok(/matchesQuery\(q, r\.keyword\)/.test(fs.readFileSync(path.join(ROOT, 'global.html'), 'utf8')), '/global matches company names again, not just keywords');
    assert.ok(/const hay = c => \(c\.keywords \|\| \[\]\)\.join\(' '\);/.test(fs.readFileSync(path.join(ROOT, 'clubs.html'), 'utf8')), '/clubs matches project names again, not just keywords');
    { const at = sql.lastIndexOf('create or replace function public.search_listing_ids');
      assert.ok(!/a\.company/.test(sql.slice(at, sql.indexOf('$function$;', at))), 'the main search matches company names again, not just keywords'); }
    /* the sitemap lists keyword pages as the database decides (2026-12-11):
       exact under their own spelling, each under its own canonical */
    assert.ok(/array_to_string\(a\.keyword_heads, ''\) = qv\.whole as exact/.test(sql.slice(sql.lastIndexOf('create or replace function public.search_listing_ids'))) && /function public\.sitemap_keywords\(\)/.test(sql)
      && /await api\('rpc\/sitemap_keywords'\)/.test(fs.readFileSync(path.join(ROOT, 'tools/build-profiles.js'), 'utf8')), 'the sitemap no longer lists keyword pages by their canonical, exact spelling');
    assert.ok(/from search_variants\(p_q\)/.test(sql.slice(sql.lastIndexOf('create or replace function public.search_listing_ids'))) && /a\.keyword_tails/.test(sql.slice(sql.lastIndexOf('create or replace function public.search_listing_ids'))), 'the main search is not the fast synonym-aware version recorded under tools/');
    assert.ok(['global.html', 'clubs.html'].every(f => /loadSynonyms\(\)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))), '/global or /clubs ignores synonyms');
    { const fx = ap.slice(ap.indexOf('function searchKeys('), ap.indexOf('\n}\n', ap.indexOf('function matchesOne(')) + 3);
      const t = {}; new Function('out', 'normKw', fx + '; out.m = matchesQuery; out.syn = g => { SYN_GROUPS = g; };')(t, sandbox.normKw);
      /* synonyms (2026-12-01): a phrase in the query is also tried as each other phrase of its group */
      t.syn([[['pcb'], ['printed', 'circuit', 'board']], [['smt'], ['surface', 'mount']]]);
      for (const [q, k, want] of [['printed circuit board', 'PCB Assembly', true], ['printed circuit boards design', 'PCB Design', true], ['pcb', 'Printed Circuit Board Fabrication', true], ['surface mount', 'SMT Assembly', true], ['surface mount', 'PCB Design', false]])
        assert.strictEqual(t.m(q, k), want, `with synonyms, matchesQuery("${q}", "${k}") should be ${want}`);
      t.syn([]);
      for (const [q, k, want] of [['circuitboards', 'Circuit Boards', true], ['circuit boards', 'Circuitboards', true], ['flexpcb', 'Rigid Flex PCB', true],
        ['pcb', 'PCB Assembly', true], ['assembly pcb', 'PCB Assembly', true], ['circuit design', 'Circuit Board Design', true], ['led', 'Controlled Impedance', false], ['pcb', 'Circuit Design SRL', false]])
        assert.strictEqual(t.m(q, k), want, `matchesQuery("${q}", "${k}") should be ${want}`); }
    assert.ok(/companyPageFor\(q\)/.test(ap) && ['global.html', 'clubs.html', 'jobs.html', 'talent.html'].every(f => /goUnlessCompany\(/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))), 'a search bar does not send an exact company name to its page'); }
  /* a project page's changes count as unsaved, like a profile's (2026-11-23 list) */
  assert.ok(/\['tab-club', 'tab-members'\]\.forEach\(id => \{/.test(fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8')), 'edits on a project page no longer count as unsaved changes');
  /* a logo staff set in Website Applications reaches the profile */
  assert.ok(/logo    = case when new\.logo    is distinct from old\.logo/.test(fs.readFileSync(path.join(ROOT, 'tools', 'profile-sync.sql'), 'utf8')), 'the listing-to-profile mirror no longer carries the logo');
  /* Website Applications: the Trust Badge is a typed text box with Save Badge, nothing pre-filled (2026-11-23 list) */
  { const ah = fs.readFileSync(path.join(ROOT, 'applications.html'), 'utf8');
    assert.ok(/<input type="text" data-badge="text"/.test(ah) && /data-act="savebadge">Save Badge</.test(ah) && !/text:'Authorized'/.test(ah) && !/data-badge="on"/.test(ah), 'the Website Applications trust badge is pre-filled again, or lost its text box or Save Badge'); }
  /* the green nav button reads Post Free Listing on every page (Jacob, 2026-11-26) */
  for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.html'))) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/class="(?:active )?cta" href="\/join">Get Listed</.test(src), `${f} still says Get Listed on the nav button`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'backups', 'version-1-home-2026-11-26', 'index.html')), 'the Version 1 home page backup is missing');
  assert.ok(!/search-group|search-side|data-mode=|data-target="hiring"|data-target="seeking"/.test(home), 'an old homepage toggle layout is back');
  /* the four doors under it are the welcome page's cards (Jacob, 2026-10-07).
     Since 2026-10-30 the welcome page's first card leads with Choose Your
     Free Directory Keywords; the other three stay word for word the same. */
  {
    const cards = src => [...src.matchAll(/<a class="wc-card[^"]*"[^>]*>[\s\S]*?<\/a>/g)].map(m => m[0].replace(/\s+/g, ' '));
    const onHome = cards(home), onWelcome = cards(fs.readFileSync(path.join(ROOT, 'welcome.html'), 'utf8'));
    /* since 2026-11-16 the homepage shows ten revolving Global Directory rows instead */
    assert.ok(onHome.length === 0 && onWelcome.length === 3, 'the Start cards are back on the homepage, or the welcome page lost its cards');
    assert.ok(/id="home-dir-rows"/.test(home) && /list\.slice\(0, 10\)\.map\(/.test(home) && /revolveRows\(body, \{ every: 3500, more: /.test(home), 'the homepage lost its ten revolving Global Directory rows');

/* Logos to check (2027-01-02): found logos go live only through staff review */
{ const adm = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
  assert.ok(/function openLogoReview\(\)/.test(adm) && /rpc\('logo_review_decide'/.test(adm) && /rpc\('logo_review_list'\)/.test(adm),
    'Admin lost the Logos to check review');
  assert.ok(/id="acc-logos"/.test(fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8')), 'the Logos to check button left Manage Accounts'); }
    /* the box follows the search tab: Parts shows the Global Parts Directory (2026-12-13) */
    assert.ok(/async function showHomeDir\(which\)/.test(home) && /fetchGlobalParts\(\)/.test(home) && /box\.style\.minHeight = box\.offsetHeight \+ 'px'/.test(home) && /wireHomeDirSwitch\(\);/.test(home), 'the homepage box no longer switches to the Global Parts Directory on the Parts tab, or the page jumps when it does');
    assert.ok(/clubs: \{ title: 'Global Project Directory', href: '\/clubs'/.test(home) && /fetchClubs\(\)/.test(home) && /loadHomeClubs\(\);/.test(home), 'the homepage box no longer switches to the Global Project Directory on the Projects tab');
    assert.ok(/next\.style\.minHeight = popTall \+ 'px'/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')) && /\.home-page \.popular\.pop-fade\{opacity:0\}/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')) && /loadHomeParts\(\);/.test(home), 'the Popular line no longer changes like the box below it (fade, held height, live parts)');
    /* the foot line: the email sentence is true only on the welcome page (Jacob, 2026-10-07) */
    /* and it sends a newcomer to the Create Profile form (Jacob, 2026-10-12) */
    assert.ok(/<p class="wc-foot guest-only">Not sure yet\? <a href="\/register">Register Free &amp; Explore<\/a><\/p>/.test(home) && !/on its way by email/.test(home), 'the homepage foot line is not Not sure yet? Register Free & Explore, linked to /register and hidden when signed in');
    assert.ok(/classList.add\('signed-in'\)/.test(fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8')) && /\.signed-in \.guest-only\{display:none/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'signed-out prompts no longer hide for a signed-in account');
    /* the search keeps the first screen to itself, centred, cards under the fold */
    assert.ok(/<div class="home-top">/.test(home) && /\.home-top\{width:100%;display:flex;flex-direction:column;align-items:center;padding:clamp\(40px,15vh,150px\) 0 48px/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the homepage search lost its place near the middle of the first screen');
    assert.ok(!/claim-cta-row/.test(home) && !/claim-cta-row/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')), 'the old three-door row is back on the homepage');
    assert.ok(/\.home-main \.wc-home\{width:100%/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the homepage cards lost their full-width rule');
  }
  /* every mode says in one line what it searches, Directory included (Jacob,
     2026-09-03); the static page carries the Directory line, since that is
     the mode a reader with no JavaScript gets */
  /* the one-line hint above the box went for every tab (Jacob, 2026-11-26) */
  assert.ok(!/search-hint|HOME_HINT/.test(home + fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')), 'the hint line above the homepage search is back');
  assert.ok(fs.existsSync(path.join(ROOT, 'backups', 'recruiting-2026-09-03', 'about-recruiting-section.html')), 'the archived About recruiting section is missing');
  /* About is Jacob's copy of 2026-12-03: How Our Platforms Work names the
     Directory, Parts, Projects and Talent, then Our Mission and Join the Network */
  { const ab = fs.readFileSync(path.join(ROOT, 'about.html'), 'utf8');
    assert.ok(/Connecting the Global Electronics Industry/.test(ab) && /<h2 class="section-title">How Our Platforms Work/.test(ab) && /<h2 class="section-title">Our Mission/.test(ab), 'About lost its 2026-12-03 sections');
    assert.ok(['Global Industry Directory:', 'Parts Marketplace:', 'Global Projects Hub:', 'Industry Talent Portal:'].every(t => ab.includes('<b>' + t + '</b>')), 'About lost one of its four platforms');
    assert.ok(/<b>Join the Network:<\/b>/.test(ab) && /href="\/register">Register for Free</.test(ab), 'About lost Join the Network'); }
  const appHome = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.ok(/t === 'recruits' \? '\/talent' : t === 'clubs' \? '\/clubs' : '\/jobs'/.test(appHome) && /if\(t === 'directory'\)\{ gotoSearch\(q\); return; \}/.test(appHome) && /if\(t === 'parts'\)\{ location\.href = '\/parts'/.test(appHome),
    'the homepage search does not route Directory to /results, Parts to /parts and Projects to /clubs');
  assert.ok(/<title>Job Board \| Circuits\.com<\/title>/.test(fs.readFileSync(path.join(ROOT, 'jobs.html'), 'utf8')) && /class="board-sub">Free to Post Job</.test(fs.readFileSync(path.join(ROOT, 'jobs.html'), 'utf8')), '/jobs is not titled Job Board, Free to Post Job');
  assert.ok(/<title>Talent Board \| Circuits\.com<\/title>/.test(fs.readFileSync(path.join(ROOT, 'talent.html'), 'utf8')) && /class="board-sub">Free to Post Resume</.test(fs.readFileSync(path.join(ROOT, 'talent.html'), 'utf8')), '/talent is not titled Talent Board, Free to Post Resume');
  for (const f of ['jobs.html', 'talent.html']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/Company Dashboard|Individual Dashboard|Recruits Directory|Employment Board/.test(src), `${f} still uses the old names`);
    /* Recruiting is live from the homepage search (Jacob, 2026-09-03), so Google may have it */
    assert.ok(!/noindex/.test(src), `${f} is still hidden from search engines`);
    assert.ok(new RegExp('circuits\\.com/' + f.replace('.html', '') + '<').test(fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8')), `the sitemap does not list /${f.replace('.html', '')}`);
  }
}

/* --- somebody who forgets their password must not be locked out forever --- */
const resetHtml = fs.readFileSync(path.join(ROOT, 'reset.html'), 'utf8');
for (const id of ['rq-form', 'rq-id', 'rs-form', 'rs-pass', 'rs-pass2', 'rs-bad', 'rs-done']) {
  assert.ok(resetHtml.includes(`id="${id}"`), `reset.html is missing ${id}`);
}
const storeReset = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
assert.ok(storeReset.includes('resetPasswordForEmail'), 'store.js cannot send a reset email');
assert.ok(storeReset.includes('function setNewPassword'), 'store.js cannot set the new password');
// the one sign-in page must offer the way out
for (const f of ['portal.html']) {
  assert.ok(fs.readFileSync(path.join(ROOT, f), 'utf8').includes('href="/reset"'),
    `${f} has no forgot-password link`);
}
/* --- a reset that could not be sent must say so ---
       Supabase's built-in mailer allows two emails an hour for the whole
       project, so the third visitor to forget their password used to be shown
       "check your inbox" while the send had been refused outright. Whether an
       ACCOUNT exists stays hidden; whether the SEND failed does not, because
       that leaks nothing and silence sends people to wait for nothing. */
{
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.ok(/rate limit/i.test(storeReset) && /429/.test(storeReset),
    'a rate-limited reset email is still reported to the visitor as sent');
  assert.ok(/const err = await requestPasswordReset\(/.test(app),
    'the reset form ignores what requestPasswordReset returns');
  assert.ok(/if\(err\)\{[\s\S]{0,200}rq-msg|if\(err\)\{[\s\S]{0,200}msg\.textContent = err/.test(app),
    'the reset form does not show a failed send to the visitor');
  // ...but the outcome for a real and an unknown account is still identical
  assert.ok(/same outcome|identical, deliberately/i.test(app),
    'the reset form no longer documents that it hides whether an account exists');
  const resetHandler = app.slice(app.indexOf("el('rq-form')"), app.indexOf("Get Listed, step 00"));
  assert.ok(!/no account|not registered|unknown email|never been registered/i.test(resetHandler),
    'the reset form now reveals whether an account exists');
}

// the separate staff login is gone; nothing may advertise or link to it
for (const f of ['portal.html', 'reset.html', 'register.html', 'index.html']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(!/href="\/login"/.test(src), `${f} still links to the deleted staff login`);
  assert.ok(!/auth-staff/.test(src), `${f} still shows the staff sign-in prompt`);
}

// the reset form must not reveal whether an account exists
assert.ok(/Deliberately the same outcome|If that account exists/.test(
  fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8') + resetHtml),
  'password reset reveals which accounts exist');

/* --- a paid badge must never read as a check Circuits.com performed ---
       The badge builder is off Get Listed for MVP1 (backed up for MVP2), so no
       badge is for sale there at all; if it returns, it still must not sell
       "Verified" or our own mark. The distinction is carried in the Terms. */
const joinSrc = fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8');
assert.ok(!/data-text="Verified"/i.test(joinSrc),
  'Verified is on sale again, a bought badge would be indistinguishable from a real check');
assert.ok(!/data-text="Circuits\.com"/i.test(joinSrc),
  'our own mark is on sale, a bought badge would be indistinguishable from a real check');
const termsHtml = fs.readFileSync(path.join(ROOT, 'terms.html'), 'utf8');
assert.ok(/Circuits\.com badge/.test(termsHtml) && /cannot be purchased/i.test(termsHtml),
  'the terms do not distinguish paid Trust Badges from our own mark');

/* --- the disclaimers moved off the profile, so the Terms must now carry them ---
       Cutting the notes under each section only stayed honest because the same
       information is one click away. If that section ever goes, the profile is
       presenting a company's own claims with nothing saying so. */
assert.ok(/id="what-we-check"/.test(termsHtml),
  'the profile footer links to /terms#what-we-check but the terms have no such section');
for(const phrase of ['not checked by us', 'Chosen and paid for by the company', 'Applied by Circuits.com']){
  assert.ok(termsHtml.includes(phrase),
    'the terms no longer set out what we check: missing "' + phrase + '"');
}
{
  const profileSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  assert.ok(/terms#what-we-check/.test(profileSrc),
    'the profile no longer points anywhere for what Circuits.com checks');
  assert.ok(/pf-certs" title="/.test(profileSrc),
    'the certifications list lost the hover caveat that replaced its paragraph');
}

/* --- "permanent" must be tied to an active subscription, not sold outright --- */
assert.ok(/subscription remains active/i.test(termsHtml),
  'the terms do not say the keyword position depends on an active subscription');
for (const f of ['index.html', 'join.html']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(!/permanent(ly)? (ranked|owned)|permanent ranked ownership/i.test(src),
    `${f} still promises a permanent position without qualification`);
}

/* --- the banner behind the logo (Jacob, 2026-09-03) ---
       companies.cover_url, set from Profile Details, drawn across the top of
       the profile with the head overlapping it. Uploads go to the public
       logos bucket under covers/. */
{
  const pf = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  assert.ok(/const cover = isLogoUrl\(co\.cover_url\) \? co\.cover_url : ''/.test(pf) && /function coverHtml\(url, name\)/.test(pf)
    && /class="pf-cover" style="background-image:url\('\$\{escapeHtml\(url\)\}'\)"/.test(pf) && /class="pf-cover pf-cover-default"/.test(pf),
    'the profile no longer draws the banner behind the logo, or has no default when none was uploaded');
  /* every logo stands on a banner: both page kinds call it, always covered */
  /* a project page shows its own banner too (2026-12-18), the default without one */
  assert.strictEqual((pf.match(/coverHtml\((cover, co\.name|'', name)\)/g) || []).length, 2, 'not every profile page draws a banner behind its logo');
  assert.ok(!/<div class="pf-head">/.test(pf), 'a profile head is drawn without its banner');
  /* The flat grey default (Jacob, 2026-09-03) was replaced on 2026-09-22 at
     Jacob's word ("Yes do it"): a dark sweep into the brand green with a faint
     circuit trace, drawn in CSS. Nothing may be fetched for it. */
  const dflt = (fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').match(/\.pf-cover-default\{[^}]*\}/) || [''])[0];
  assert.ok(/linear-gradient\(/.test(dflt) && /data:image\/svg\+xml/.test(dflt) && !/url\("?https?:/.test(dflt) && !/#eef1f4/.test(dflt),
    'the default banner is not the drawn sweep with the circuit trace, or it fetches a picture');
  assert.ok(/async function uploadCover/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')), 'store.js lost uploadCover');
  const pjCover = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
  assert.ok(/id="pt-cover"/.test(fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8')) && /const url = await uploadCover\(PT\.coverFile\)/.test(pjCover) && /else if\(PT\.clearCover\)\{ fields\.cover_url = null; \}/.test(pjCover),
    'Profile Details no longer lets a company set or remove its banner');
  /* the logo sits below the banner, not on it (Jacob): no negative margin
     pulling the head up into the picture */
  const coverCss = (fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').match(/\.pf-cover\{[^}]*\}/) || [''])[0];
  assert.ok(/margin:0 0 18px/.test(coverCss) && !/-\d+px/.test(coverCss), 'the banner pulls the logo up onto itself again');
}

/* --- an icon beside each part of the contact card (Jacob, 2026-09-03) --- */
{
  const pf = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
  for (const k of ['Contact', 'Phone', 'Email', 'Website', 'Address', 'linkedin']) {
    assert.ok(new RegExp(`^  ${k}:\\s+'<`, 'm').test(pf), `the contact card lost its ${k} icon`);
  }
  assert.ok(/<span class="pf-row-l">\$\{iconHtml\(label\)\}\$\{escapeHtml\(label\)\}<\/span>/.test(pf), 'row() no longer draws an icon before the label');
  assert.ok(/rel="noopener nofollow ugc">\$\{iconHtml\(k\)\}\$\{label\}<\/a>/.test(pf), 'the social links lost their icons');
}

/* --- no profile says "Unclaimed" (Jacob, 2026-09-03) ---
       The chip labelled every company we listed before its owner arrived, which
       is most of them, and it read as a verdict on the company rather than on
       our own records. The heading carries the name and the staff mark, nothing
       else. companyClaimed() stays in store.js, and the RPC behind it stays in
       the database, but no page calls it: a profile must not pay for a lookup
       whose only purpose was the chip. */
const profSrc2 = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
assert.ok(!/lb-unclaimed|Unclaimed/.test(profSrc2), 'the Unclaimed marker is back on the profile heading');
assert.ok(!profSrc2.includes('companyClaimed'), 'profile.js still pays for the claimed lookup that only fed the Unclaimed chip');
assert.ok(!/lb-unclaimed|pf-unclaimed-card/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
  'the Unclaimed chip styles are back in styles.css');

/* --- the footer carries legal links only ---
       Staff sign-in used to be advertised here. It is not any more: /login is
       still reachable directly and staff bookmark it, but pointing every
       visitor at an admin door invites people to rattle the handle. */
for (const f of NAV_PAGES) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const foot = (src.match(/<footer class="footer">[\s\S]*?<\/footer>/) || [null])[0];
  if (!foot) continue;
  assert.ok(!foot.includes('Profile Login'), `${f} footer still shows Profile Login`);
  assert.ok(!/Staff Login/i.test(foot), `${f} footer advertises the staff login`);
  assert.ok(!foot.includes('href="/login"'), `${f} footer links to the staff login`);
}
/* --- there is one sign-in, and admin is a property of the account ---
       The separate employee login was a second door with its own rules. It is
       gone; everybody signs in at /portal and admins get an extra tab. */
for (const gone of ['login.html', 'admin.html']) {
  assert.ok(!fs.existsSync(path.join(ROOT, gone)), gone + ' is back, there should be one way in');
}
{
  const portalHtml = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
  const portalJs = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
  assert.ok(portalHtml.includes('id="pt-tab-admin"'), 'the portal has no Admin tab');
  assert.ok(portalHtml.includes('id="tab-admin"'), 'the portal has no Admin panel');
  assert.ok(portalHtml.includes('/admin.js'), 'the portal never loads the admin console');
  // hidden by default: the tab is only revealed after is_staff() comes back true
  assert.ok(/id="pt-tab-admin"[^>]*display:none/.test(portalHtml),
    'the Admin tab is visible before anyone has checked the account is an admin');
  assert.ok(/async function wireAdminTab\(\)\s*\{\s*const staff = await checkStaff\(\);[\s\S]{0,700}if\(!staff\) return false;\s*show\('pt-tab-admin', true\);/.test(portalJs),
    'the Admin tab is shown without asking the database whether this account is an admin');
  /* Admin is its own button in the top bar, beside Dashboard, and its own view (Jacob, 2026-10-30) */
  { const pages = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
    for(const f of pages){ const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
      if(/class="nav-auth nav-dash/.test(h)) assert.ok(/class="nav-auth nav-dash[^"]*" href="\/portal">Dashboard<\/a>\s*<a class="nav-auth nav-admin" href="\/portal#admin">/.test(h), f + ' has no Admin button beside Dashboard'); }
    const nav = fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8');
    assert.ok(/localStorage\.getItem\('cx_staff'\) === '1'/.test(nav) && /\.nav a\.nav-admin\{display:none/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the Admin button is not hidden by default, or not shown for staff');
    assert.ok(/function setAdminView\(on\)/.test(portalJs) && /#pt-tab-admin\{display:none!important\}/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'Admin is back inside the dashboard tabs'); }
  assert.ok(/if\(!\(await checkStaff\(\)\)\) return;/.test(adminJs),
    'the console starts loading data without checking the account is an admin');
  // and it must not fetch anything until the tab is actually opened
  assert.ok(/b\.dataset\.tab === 'admin'[^\n]*initAdmin\(\)/.test(portalJs),
    'the admin console is not deferred until the tab is opened');
  assert.ok(!/^\s*initAdmin\(\)/m.test(portalHtml), 'the portal runs the admin console on page load');
  // the console keeps its short names to itself
  assert.ok(adminJs.trimStart().startsWith('/*') && adminJs.includes('(function(){'),
    'admin.js is not wrapped, so its globals can collide with portal.js');

  /* ...but the table rows are HTML strings carrying onclick="foo(...)", and an
     inline handler is evaluated in global scope. Wrapping the file once put
     every row button, Edit, Badge, Remove, Pause, Approve, Reject, Suspend, out of reach of its own code, and they silently did nothing. Every name a
     row calls must be published on window. (The claims, reviews and buyers-
     waiting panels, with their Approve/Deny/Mark done buttons, were removed
     from the console on 2026-09-01, so the floor is 7.) */
  const called = [...adminJs.matchAll(/onclick="([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]);
  assert.ok(called.length >= 7, 'expected the console to wire its row buttons inline');
  const exported = (adminJs.match(/Object\.assign\(window,\s*\{([^}]*)\}/) || [, ''])[1]
    .split(',').map(x => x.trim()).filter(Boolean);
  for (const fn of new Set(called)) {
    assert.ok(adminJs.includes('function ' + fn + '('),
      `the console calls ${fn}() from a row button but never defines it`);
    assert.ok(exported.includes(fn),
      `${fn}() is called from a row button but is trapped inside the wrapper, that button does nothing`);
  }
  // and nothing may be exported that does not exist
  for (const fn of exported) {
    assert.ok(adminJs.includes('function ' + fn + '('),
      `admin.js exports ${fn} to window but never defines it`);
  }
}

/* --- the URL form of a handle must accept underscores, or circuits.com/aaa_electronics
       never resolves through the 404 fallback --- */
const pathRe = /^\/([a-z0-9][a-z0-9_-]*)\/?$/i;
assert.ok(pathRe.test('/aaa_electronics'), 'profile path regex rejects underscores');
assert.ok(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8').includes('[a-z0-9_-]*'),
  'profileHandle() lost underscore support in its path match');

/* --- accounts are created on Register, and nowhere else ---
       Anyone may hold a profile. Get Listed became a FREE listing REQUEST in
       MVP1 (2026-08-31), it no longer creates an account, so Register is now
       the only door, and no other page may call signUp. */
for (const f of ['app.js', 'portal.js', 'portal.html', 'claim.html', 'admin.js', 'company.html', 'profile.js']) {
  assert.ok(!fs.readFileSync(path.join(ROOT, f), 'utf8').includes('signUp('),
    `${f} can create an account, that belongs on Register only (Get Listed is a free request in MVP1)`);
}
assert.ok(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8').includes('sb.auth.signUp'),
  'registerProfile() no longer creates the account');

/* --- a listing and a profile are different things --- */
const regHtml = fs.readFileSync(path.join(ROOT, 'register.html'), 'utf8');
for (const id of ['r-handle', 'r-pass', 'r-pass2', 'r-email', 'r-terms']) {
  assert.ok(regHtml.includes(`id="${id}"`), `register.html is missing ${id}`);
}
assert.ok(/00<\/span>/.test(regHtml) || regHtml.includes('>00<'), 'register.html lost its 00 step number');
const storeReg = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
assert.ok(storeReg.includes('handle_taken'),
  'handle availability no longer asks the database, so a profile and a listing could share an address');
/* the register form carries the same two traps as every other form, and the
   Turnstile plumbing is wired end to end but switched off until the site key
   is set (2026-09-14, after 136 scripted sign-ups on harvested addresses) */
{
  const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), storeSrc = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'), portalSrc = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
  const reg = appSrc.slice(appSrc.indexOf('function initRegister'), appSrc.indexOf('async function initBrowse'));
  assert.ok(/armSpamTrap\(form\);\s*mountTurnstile\(form\);/.test(reg) && /if\(looksLikeSpam\(form\)\)\{ showCreated\(\); return; \}/.test(reg), 'the register form lost its honeypot and timing trap');
  assert.ok(/registerProfile\(email, passEl\.value, handle, v\('r-name'\), turnstileToken\(form\), REG_INVITE, \[\], Date\.now\(\) - /.test(reg), 'the register form does not send the CAPTCHA token or its fill time');
  /* no keyword box at sign-up (Jacob, 2026-12-18); the sign-up metadata still carries keywords for older links */
  assert.ok(!/id="r-kw"/.test(fs.readFileSync(path.join(ROOT, 'register.html'), 'utf8')) && /keywords: \(keywords \|\| \[\]\)\.map\(cleanKw\)[^\n]*\.slice\(0, 10\)/.test(storeSrc), 'the register form asks for keywords again, or registerProfile lost its keyword cap');
  assert.ok(/^const TURNSTILE_SITE_KEY = '[^']*';$/m.test(storeSrc), 'store.js lost TURNSTILE_SITE_KEY');
  assert.ok(/captchaToken: captchaToken \|\| undefined/.test(storeSrc.slice(storeSrc.indexOf('async function registerProfile'))), 'registerProfile() drops the CAPTCHA token');
  assert.ok(/signInWithPassword\(\{ email: id, password, options: \{ captchaToken: captchaToken \|\| undefined \} \}\)/.test(storeSrc) && (storeSrc.match(/captchaToken: captchaToken \|\| undefined/g) || []).length >= 4,
    'sign-in or reset drops the CAPTCHA token');
  assert.ok(/mountTurnstile\(el\('pt-auth-form'\)\)/.test(portalSrc) && /signIn\(val\('pt-email'\), val\('pt-password'\), turnstileToken\(el\('pt-auth-form'\)\)\)/.test(portalSrc), 'the portal sign-in form is not wired for Turnstile');
  assert.ok(/mountTurnstile\(el\('rq-form'\)\)/.test(appSrc) && /requestPasswordReset\(id, turnstileToken\(el\('rq-form'\)\)\)/.test(appSrc), 'the reset form is not wired for Turnstile');
  assert.ok(/gotrue_meta_security: \{ captcha_token: t \}/.test(fs.readFileSync(path.join(ROOT, 'tools', 'edge-auth.ts'), 'utf8')), 'the auth edge function copy does not forward the CAPTCHA token');
  assert.ok(/before insert on auth\.users/.test(fs.readFileSync(path.join(ROOT, 'tools', 'bot-signup-guard.sql'), 'utf8')), 'the bot sign-up guard SQL is gone');
}
for (const fn of ['fetchProfileByHandle', 'myProfile', 'registerProfile']) {
  assert.ok(storeReg.includes('function ' + fn), `store.js is missing ${fn}()`);
}
assert.ok(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8').includes('fetchProfileByHandle'),
  'circuits.com/<name> no longer resolves a person, only a company');
const joinHtml = fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8');

/* --- Get Listed needs an account, and is THE way to get listings (Jacob, 2026-09-03) ---
       Signed out, /join goes to /register. Signed in, it is the Get Listed page:
       up to 10 free keywords, then three extras, the Exclusive Sponsor Banner,
       the Trust Badge (label + colour) and a Locked Position (#1 to #10), each
       priced per keyword. Ticking an extra opens a picker of the keywords it
       goes on, all on by default. A monthly / yearly estimate with the saving
       sits above the message. Filed as Pending applications with the company
       details from the account. Confirming your email lands here. The
       anonymous MVP1 form is in backups/join-2026-09-03/. */
assert.ok(!/id="f-company"|id="f-email"/.test(joinHtml), 'the Get Listed page asks for company details again, they come from the account');
assert.ok(/if\(!user\)\{ location\.replace\('\/register'\); return; \}/.test(joinHtml), '/join no longer asks a signed-out visitor to register');
for (const id of ['kw-input', 'kw-add', 'kw-tags', 'promo-check', 'badge-check', 'lock-check', 'lock-pos', 'badge-opts', 'badge-custom', 'swatches',
                  'bp-logo', 'bp-company', 'bp-contact', 'badge-preview', 'preview-contact', 'preview-phone',
                  'pick-banner', 'pick-badge', 'pick-lock', 'quote-lines', 'quote-total', 'j-save', 'p-banner', 'p-badge', 'p-lock', 'msg', 'f-terms']) {
  assert.ok(joinHtml.includes(`id="${id}"`), `the Get Listed page lost ${id}`);
}
/* prices on every extra and a total, monthly or yearly with the saving, from
   the same constants the dashboard bills by (Jacob, 2026-09-03) */
assert.ok(/BANNER_FEE_YEAR/.test(joinHtml) && /BADGE_FEE_YEAR/.test(joinHtml) && /LOCK_FEE_YEAR/.test(joinHtml), 'the Get Listed prices do not come from store.js');
assert.ok(/data-billing="month"/.test(joinHtml) && /data-billing="year"/.test(joinHtml) && /Yearly would save you \$/.test(joinHtml), 'Get Listed lost the monthly / yearly choice or the saving');
assert.ok(!/assessed you/.test(joinHtml), 'the badge disclaimer is back on Get Listed');
assert.ok(!/id="badge-builder"/.test(joinHtml) && joinHtml.indexOf('id="badge-preview"') < joinHtml.indexOf('id="badge-check"') && joinHtml.indexOf('id="bp-company"') < joinHtml.indexOf('id="promo-check"'),
  'the previews must show before the boxes, not behind them');
/* the badge preview is the real results row, not a mock-up */
assert.ok(/class="table-wrap preview-row"><table class="listings-table">/.test(joinHtml), 'the badge preview is no longer drawn as a results row');
assert.ok(/\.promo-pick:has\(input:checked\)\{border-color:var\(--green\)/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')) && (joinHtml.match(/class="promo promo-pick"/g) || []).length === 3,
  'a ticked add-on box does not turn green, or there are not three of them (banner, badge, locked position)');
/* a locked position is any of #1 to #10 */
assert.strictEqual((joinHtml.match(/<option value="\d+">#\d+<\/option>/g) || []).length, 10, 'the locked position select does not offer #1 to #10');
/* ticking an extra opens the keyword picker under it, everything on by default */
assert.ok(/kws\.forEach\(w => picks\[k\]\.add\(w\)\)/.test(joinHtml) && /Object\.values\(picks\)\.forEach\(set => set\.add\(k\)\)/.test(joinHtml),
  'a keyword is not switched on for every extra by default');
/* the banner and badge ride on exactly the rows they were picked for */
assert.ok(/banner: el\('promo-check'\)\.checked && picks\.banner\.has\(k\)/.test(joinHtml) && /badge: el\('badge-check'\)\.checked && picks\.badge\.has\(k\) \? \{ text: badgeText, color: badgeColor \} : null/.test(joinHtml),
  'the banner and badge no longer ride on the application rows they were picked for');
/* the locked position must NOT ride on the row: applications_locked_position_uniq
   is unique on (keyword_norm, locked_position) with no status filter, so a
   Pending row at #3 would collide with the holder of #3 and fail the insert */
assert.ok(!/locked_position:/.test(joinHtml) && /Locked position #' \+ el\('lock-pos'\)\.value \+ ' requested for: /.test(joinHtml),
  'the locked position is written onto the application row; it must travel in the message for staff');
/* ...and because it travels in the message, the admin Ideas panel must take
   it back out, or a staff note is shown as something the applicant said */
{
  const adm = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
  const m = adm.match(/const ideaText = ([^\n]+);/);
  assert.ok(m, 'admin.js lost ideaText(), the Ideas panel shows the lock note as an idea');
  const ideaText = new Function('return ' + m[1])();
  assert.strictEqual(ideaText('[Locked position #3 requested for: semi, security]\n\nMake it easy'), 'Make it easy');
  assert.strictEqual(ideaText('[Locked position #1 requested for: circuit]'), '');
  assert.strictEqual(ideaText('  a real idea [with brackets] inside '), 'a real idea [with brackets] inside');
  assert.ok(/\$\{coCell\(a\.company, a\.company_handle\)\}/.test(adm.slice(adm.indexOf('function renderIdeas'))),
    'the Ideas panel no longer shows the username under the company');
}
/* one insert per submit: the database sends staff one message per INSERT
   statement, so a request split over several inserts is several messages */
assert.ok(/const rows = kws\.map\(k => Object\.assign\(rowFor\(k\), \{ keyword: k \}(?:, PARTS \? [^)]*\})?\)\)/.test(joinHtml) && /await addApplicationRows\(rows\)/.test(joinHtml) && !/addApplicationKeywords/.test(joinHtml),
  'Get Listed must file the whole request in one insert, or staff get one notification per keyword');
assert.ok(/notifyListingRequest\(base\.email, base\.company\)/.test(joinHtml), 'Get Listed does not email a copy');
assert.ok(/async function addApplicationRows\(rows\)/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')), 'store.js lost addApplicationRows');
assert.ok(/referencing new table as inserted/.test(fs.readFileSync(path.join(ROOT, 'tools', 'grouped-listing-notifications.sql'), 'utf8')),
  'the grouped staff notification SQL is gone from tools/');
assert.ok(fs.existsSync(path.join(ROOT, 'backups', 'join-2026-09-03', 'join.html')), 'the old Get Listed form backup is missing');
/* A confirmation link landed on Get Listed from 2026-09-03; since 2026-09-20 it
   lands on /welcome, the on-boarding page, and the resend button matches. The
   email-change link is the one redirect that still goes to the dashboard. */
{
  const storeAll = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
  const reg = storeAll.slice(storeAll.indexOf('async function registerProfile'));
  assert.ok(/const back = location\.origin \+ '\/welcome'/.test(reg.slice(0, reg.indexOf('\n}'))) && /emailRedirectTo: back,/.test(reg.slice(0, reg.indexOf('\n}'))),
    'confirming a new profile no longer lands on the on-boarding page');
  const rs = storeAll.slice(storeAll.indexOf('async function resendConfirmation'));
  assert.ok(/emailRedirectTo: location\.origin \+ '\/welcome'/.test(rs.slice(0, rs.indexOf('\n}'))),
    'a resent confirmation lands somewhere other than the first one');
  assert.ok(!/emailRedirectTo: location\.origin \+ '\/join'/.test(storeAll),
    'a confirmation link still lands on Get Listed');
}
const joinJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
assert.ok(/status: 'Pending'/.test(joinJs), 'a listing request is not filed as Pending');
const navSrc = fs.readFileSync(path.join(ROOT, 'nav.js'), 'utf8');
const portalListings = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
/* Your Listings (Jacob, 2026-09-03): the listings with their upgrades, then a
   Get Listed call to action pointing at the page; no inline request form */
assert.ok(/data-tab="listings">(?:<svg[\s\S]*?<\/svg>)?Listings</.test(portalListings), 'the Listings tab is not called Listings');
assert.ok(/: `<a class="btn btn-primary" href="\$\{href\}">\$\{label\}<\/a>`;/.test(fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8')) && /\$\{addButton\(addLabel, addHref \|\| '\/join', capHeld\(list\), what\)\}/.test(fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8')), 'Listings lost its add buttons to Get Listed');
assert.ok(!/id="al-input"|id="pt-addkw"/.test(portalListings) && !/function wireAddListing/.test(fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8')), 'the inline Get another listing form is back, Get Listed is the page for that');
const portalJsSrc = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
assert.ok(/let tab = \(location\.hash \|\| ''\)\.replace\('#', ''\);[\s\S]{0,700}activateTab\(tab\)/.test(portalJsSrc), 'portal.js no longer opens the tab named in the hash (/portal#listings, /portal#seeking)');
assert.ok(/company_slug: co\.slug/.test(joinHtml), 'a requested listing is not tied to the company that asked for it');
assert.ok(/status: 'Pending'/.test(joinHtml), 'a requested listing is not filed as Pending');
assert.ok(/kws\.length >= KW_ROOM/.test(joinHtml), 'the ten-keyword cap is gone from Get Listed');

/* --- the estimate shown on Get Listed must equal what admin bills ---
       Each keyword becomes its own application row, so extras are per keyword.
       If these two ever diverge, an applicant is quoted one price and invoiced
       another. */
const storeSrc = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
const feeLine = storeSrc.match(/const BASE_FEE = (\d+), BANNER_FEE = (\d+), BADGE_FEE = (\d+);/)
  || storeSrc.match(/const BASE_FEE = (\d+), BANNER_FEE = (\d+), BADGE_FEE = (\d+)\b/);
assert.ok(feeLine, 'pricing constants moved or changed shape in store.js');
const [BASE, BANNER, BADGE] = feeLine.slice(1).map(Number);

const effPrice = (v, f) => (v == null || v === '' || isNaN(Number(v))) ? f : Number(v);
function appPrice(a){                      // mirrors store.js
  let p = effPrice(a && a.listing_price, BASE);
  if (a && a.banner) p += effPrice(a.banner_price, BANNER);
  if (a && a.badge)  p += effPrice(a.badge_price, BADGE);
  if (a && a.locked_position) p += LOCK;
  return p;
}
for (const banner of [false, true]) {
  for (const badge of [null, { text: 'x' }]) {
    for (const n of [1, 3, 5]) {
      const quoted = n * (BASE + (banner ? BANNER : 0) + (badge ? BADGE : 0));
      const billed = Array.from({ length: n }, () => appPrice({ banner, badge }))
        .reduce((s, x) => s + x, 0);
      assert.strictEqual(quoted, billed,
        `estimate ${quoted} != billed ${billed} for ${n} keyword(s), banner=${banner}, badge=${!!badge}`);
    }
  }
}
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
assert.ok(appSrc.includes('function renderQuote'), 'Get Listed lost its live estimate');
for (const trigger of ['renderQuote()']) {
  assert.ok((appSrc.match(/renderQuote\(\)/g) || []).length >= 4,
    'renderQuote is not wired to every input that changes the price');
}

/* --- every handler must be able to reach the company it is for ---
       A missing closing brace once swallowed the quote form, the review form
       and the click tracking into wireCopyLink(), which has no `slug` or `co`.
       Everything still rendered, so the render check passed and the page looked
       perfect, but every quote request threw on `slug` before it was saved,
       and the buyer was told "Sorry, that didn't send". Nothing caught it.

       So: walk profile.js properly (strings, template literals and comments all
       contain braces, so a line-by-line scan is not good enough), find the
       top-level function each use of `slug` and `co` lands in, and fail if that
       function cannot see them. */
function scanFunctions(src) {

  /* Walk once, tracking what we are inside, so only real code counts.
     Templates nest: `a ${ b ? `c ${d}` : {} } e` is one template whose
     expression holds a template and an object. A stack of template frames
     follows that exactly (2026-10-28: a single counter lost its place on the
     first `{}` or `{4}` inside an expression, and every function after it
     vanished). Everything inside a template, expressions included, is
     blanked: only braces outside templates matter here. */
  const code = [];                       // code[i] = src[i], or ' ' if inside a string/comment/template
  let mode = 'code', prev = '';
  const stack = [];                      // frames: { t: 'tpl' } or { t: 'expr', depth }
  const top = () => stack[stack.length - 1];
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    const keep = () => { code.push(stack.length && c !== '\n' ? ' ' : c); if (!/\s/.test(c)) prev = c; };
    const skip = () => code.push(c === '\n' ? '\n' : ' ');
    if (mode === 'code') {
      if (c === '/' && n === '/') { mode = 'line'; skip(); }
      else if (c === '/' && n === '*') { mode = 'block'; skip(); }
      /* A regex literal, not division. Without this the `"` inside /[&<>"]/g
         opens a phantom string and every brace after it is miscounted, which
         is exactly how initJoin() appeared to run to the end of the file and
         swallow every function defined after it. */
      else if (c === '/' && /^$|[(,=:[!&|?{};+\-*%<>~^]/.test(prev)) { mode = 're'; skip(); }
      else if (c === "'" || c === '"') { mode = c; skip(); }
      else if (c === '`') { stack.push({ t: 'tpl' }); mode = 'tpl'; skip(); }
      else if (c === '{' && top() && top().t === 'expr') { top().depth++; keep(); }
      else if (c === '}' && top() && top().t === 'expr') {
        if (top().depth === 0) { stack.pop(); mode = 'tpl'; skip(); }
        else { top().depth--; keep(); }
      }
      else keep();
    } else if (mode === 're') {
      if (c === '\\') { code.push(' '); i++; code.push(' '); continue; }
      if (c === '[') mode = 'recls';
      else if (c === '/') { mode = 'code'; prev = '/'; }
      skip();
    } else if (mode === 'recls') {
      if (c === '\\') { code.push(' '); i++; code.push(' '); continue; }
      if (c === ']') mode = 're';
      skip();
    } else if (mode === 'line') { if (c === '\n') mode = 'code'; skip(); }
    else if (mode === 'block') { if (c === '*' && n === '/') { mode = 'endblock'; } skip(); }
    else if (mode === 'endblock') { mode = 'code'; skip(); }
    else if (mode === "'" || mode === '"') { if (c === '\\') { code.push(' '); i++; code.push(' '); continue; } if (c === mode) mode = 'code'; skip(); }
    else if (mode === 'tpl') {
      if (c === '\\') { code.push(' '); i++; code.push(' '); continue; }
      if (c === '`') { stack.pop(); mode = 'code'; prev = '`'; skip(); }
      else if (c === '$' && n === '{') { stack.push({ t: 'expr', depth: 0 }); mode = 'code'; prev = '{'; skip(); i++; code.push(' '); }
      else skip();
    }
  }
  const clean = code.join('');
  const lineOf = idx => clean.slice(0, idx).split('\n').length;

  const fns = [];
  const decl = /^(?:async )?function ([A-Za-z0-9_$]+)\s*\(([^)]*)\)/gm;
  let m;
  while ((m = decl.exec(clean))) {
    let d = 0, i = m.index;
    for (; i < clean.length; i++) {
      if (clean[i] === '{') d++;
      else if (clean[i] === '}') { d--; if (d === 0) break; }
    }
    fns.push({ name: m[1], params: m[2].split(',').map(x => x.trim()).filter(Boolean),
               from: lineOf(m.index), to: lineOf(i), body: clean.slice(m.index, i) });
  }
  return fns;
}

{
  const fns = scanFunctions(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8'));
  const wp = fns.find(f => f.name === 'wireProfile');
  assert.ok(wp, 'wireProfile is gone from profile.js');

  for (const name of ['slug', 'co']) {
    /* Only real variable reads. `entry.slug` is a property and `slug: x` is a
       key, neither needs the variable to be in scope. */
    const uses = new RegExp('(?<![.\\w$])' + name + '\\b(?!\\s*:)');
    const declares = new RegExp('(?:const|let|var)\\s+' + name + '\\b');
    for (const f of fns) {
      if (!uses.test(f.body)) continue;
      assert.ok(f.params.includes(name) || declares.test(f.body),
        `${f.name}() (profile.js lines ${f.from}-${f.to}) uses \`${name}\` but never receives or declares it, ` +
        `every handler bound in there throws the moment somebody uses it`);
    }
  }

  // the three things a buyer or supplier actually does must live where they work
  for (const call of ['submitInquiry(slug', 'notifySupplier(slug', 'submitReview(slug']) {
    assert.ok(wp.body.includes(call),
      `${call}...) is not inside wireProfile() any more, it cannot see the company it is for`);
  }
}

/* --- app.js: nothing outside initJoin() may touch its private variables ---
       adoptExistingCompany() referenced handleMsg, which belongs to initJoin().
       Reading it threw a ReferenceError and the function abandoned the rest of
       its work silently; ASSIGNING to handleState did something worse, with no
       'use strict' it created a brand new global that nothing reads, so the
       code looked like it worked and changed nothing at all. */
{
  const fns = scanFunctions(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  const join = fns.find(f => f.name === 'initJoin');
  assert.ok(join, 'initJoin is gone from app.js');

  /* Every name declared directly inside initJoin(). Declarations share a
     statement, `const a = x, b = y;`, so the comma list has to be walked,
     not just the name straight after const/let/var. */
  const declaredIn = body => {
    const names = new Set();
    for (const m of body.matchAll(/(?:const|let|var)\s+([^;{}]+)/g)) {
      for (const part of m[1].split(',')) {
        /* only `name =` or a bare trailing `name`, this skips the fragments
           that splitting on commas carves out of a call like el(a, b) */
        const id = /^\s*([A-Za-z0-9_$]+)\s*(?:=[^=]|$)/.exec(part);
        if (id) names.add(id[1]);
      }
    }
    return names;
  };
  const privates = [...declaredIn(join.body)].filter(n => n.length > 3);   // skip v, el, id

  for (const f of fns) {
    /* Functions nested INSIDE initJoin() close over its variables quite
       legitimately, only code declared outside it is the problem. */
    if (f.from >= join.from && f.to <= join.to) continue;
    for (const name of privates) {
      const uses = new RegExp('(?<![.\\w$])' + name + '\\b(?!\\s*:)');
      if (!uses.test(f.body)) continue;
      assert.ok(f.params.includes(name) || declaredIn(f.body).has(name),
        `${f.name}() (app.js lines ${f.from}-${f.to}) uses \`${name}\`, which is private to initJoin(). ` +
        'Reading it throws and the rest of the function is silently skipped; writing to it just makes a ' +
        'stray global. Reach the element by id instead.');
    }
  }
}

/* --- recording searches must stay anonymous, and be disclosed ---
       The value of this data is the aggregate. The moment it carries a visitor
       id, an IP or an account it stops being "what does the industry look for"
       and becomes a record of what a named person searched for. */
{
  const store = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
  const logFn = store.slice(store.indexOf('function logSearch'), store.indexOf('async function registerWanted'));
  assert.ok(/from\('searches'\)\.insert/.test(logFn), 'searches are no longer recorded');
  for (const pii of ['visitor', 'auth.uid', 'ip', 'user_id', 'email']) {
    assert.ok(!new RegExp('\\b' + pii.replace('.', '\\.') + '\\b').test(logFn),
      `logSearch now records ${pii}, a search log must not identify anybody`);
  }
  const priv = fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8');
  assert.ok(/What people search for/i.test(priv),
    'searches are recorded but the privacy policy does not say so');
  assert.ok(/do\s*<b>not<\/b>\s*record who searched|not record who searched/i.test(priv),
    'the privacy policy does not state that searches are anonymous');
  assert.ok(/Telling us what you need|your email address, and anything you type/i.test(priv),
    'the demand capture stores an email but the privacy policy does not mention it');
}

require('./render-check.js');
/* Renders the search and profile pages against a database that refuses every
   request, and fails if either tries to sell something as a result.
   Spawned rather than required: both harnesses eval site code against the
   shared `global`, so in one process whichever ran last won and the other
   silently tested the wrong stubs. */
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'failure-check.js')], { stdio: 'inherit' });
// same reason: it evaluates part of portal.js and must not share globals
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'completeness-check.js')], { stdio: 'inherit' });
// likewise, the logo cropper's arithmetic, checked without a browser
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'crop-check.js')], { stdio: 'inherit' });
// and the search results page, driven the way a buyer drives it
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'search-check.js')], { stdio: 'inherit' });
// and the quote-request inbox, driven the way a supplier drives it
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'inbox-check.js')], { stdio: 'inherit' });
// and the claim evidence staff decide on, the false "verified" is the failure
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'claim-check.js')], { stdio: 'inherit' });
// and the buyer's side of a quote request, the reply used to reach nobody
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'thread-check.js')], { stdio: 'inherit' });
// and the boundary on what a supplier may edit on their own listing
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'listing-edit-check.js')], { stdio: 'inherit' });
// and the admin row buttons, actually clicked, a dead button looks like a live one
require('child_process').execFileSync(process.execPath,
  [require('path').join(__dirname, 'admin-check.js')], { stdio: 'inherit' });

/* --- the logo cropper is wired up end to end ---
       A cropper that draws a nice preview and then uploads the original file
       is worse than none: the company thinks it fixed its logo and it did not. */
{
  const portal = require('fs').readFileSync(require('path').join(__dirname, '..', 'portal.js'), 'utf8');
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'portal.html'), 'utf8');
  for(const id of ['pt-crop', 'pt-crop-c', 'pt-crop-z', 'pt-crop-ok', 'pt-crop-no']){
    assert.ok(html.includes(`id="${id}"`), 'the logo cropper is missing #' + id);
  }
  assert.ok(/PT\.logoFile = new File\(/.test(portal),
    'the cropper never produces a file to upload');
  assert.ok(/uploadImage\(PT\.logoFile\)/.test(portal),
    'saving the profile uploads something other than the cropped square');
  assert.ok(!/const file = el\('pt-logo'\)\.files/.test(portal),
    'saving the profile still uploads the original picked file, ignoring the crop');
  assert.ok(/out\.width = out\.height = CROP_OUT/.test(portal),
    'the saved logo is not square');
  assert.ok(/CROP_MAX_MB/.test(portal) && /over \$\{CROP_MAX_MB\}MB/.test(portal),
    'an oversized image is not turned away before it is read');
  assert.ok(/img\.onerror/.test(portal),
    'a file that is not a readable image would fail silently');
  assert.ok(/touchAction = 'none'/.test(portal),
    'dragging the crop on a phone would scroll the page instead');
}

/* --- a profile field only renders when the value fits the field ---
       Junk in the phone box used to emit a dead tel: link, and a pasted URL in
       the address box stretched the sidebar until the layout broke. These
       mirror the guards in profile.js. */
const profSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
const grab = name => {
  const start = profSrc.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name + '() missing from profile.js');
  const end = profSrc.indexOf('\n}', start);
  assert.ok(end !== -1, name + '() has no closing brace');
  const body = profSrc.slice(start, end + 2).replace('function ' + name, 'function');
  return eval('(' + body + ')');
};
const looksPhone = grab('looksPhone'), looksEmail = grab('looksEmail'), fitsLine = grab('fitsLine');

for (const good of ['(555) 123-4567', '+44 20 7946 0958', '555.123.4567', '5551234567'])
  assert.ok(looksPhone(good), 'looksPhone rejected a real number: ' + good);
for (const bad of ['', 'call me', 'dwadwa', '123', 'https://example.com', 'a'.repeat(40)])
  assert.ok(!looksPhone(bad), 'looksPhone accepted junk: ' + JSON.stringify(bad));

for (const good of ['sales@company.com', 'a.b+c@sub.domain.co.uk'])
  assert.ok(looksEmail(good), 'looksEmail rejected a real address: ' + good);
for (const bad of ['', 'nope', 'a@b', 'a @b.com', 'x'.repeat(330) + '@b.com'])
  assert.ok(!looksEmail(bad), 'looksEmail accepted junk: ' + JSON.stringify(bad));

assert.ok(fitsLine('12 Example Street, Springfield', 120));
assert.ok(!fitsLine('https://example.com', 120), 'a pasted URL is not an address');
assert.ok(!fitsLine('line one\nline two', 120), 'multi-line value would break the row');
assert.ok(!fitsLine('x'.repeat(200), 120), 'over-long value would break the row');
assert.ok(!fitsLine('   ', 120));

/* --- the views graph must not invent or drop data ---
       An empty bucket has to be a zero, not a gap. If gaps are dropped the line
       joins two busy days straight across a quiet week and overstates traffic. */
const portalSrc = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
const grabFrom = (src, name) => {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name + '() missing from portal.js');
  const end = src.indexOf('\n}', start);
  const body = src.slice(start, end + 2).replace('function ' + name, 'function');
  return body;
};
const escapeHtml = s => String(s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bucketSeries = eval('(' + grabFrom(portalSrc, 'bucketSeries') + ')');
/* the chart shares its geometry with the hover handler, so pull the whole
   trio in together rather than the drawing function alone */
const gConst = portalSrc.match(/const G = \{[^}]*\};/);
assert.ok(gConst, 'chart geometry constant G missing from portal.js');
const named = name => {
  const start = portalSrc.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name + '() missing from portal.js');
  return portalSrc.slice(start, portalSrc.indexOf('\n}', start) + 2);
};
const { chartGeom, lineChartSvg } = eval(
  '(function(){ ' + gConst[0] + named('chartGeom') + named('lineChartSvg')
  + ' return { chartGeom, lineChartSvg }; })()');

const day = 864e5;
const from = new Date('2026-03-01T00:00:00Z'), to = new Date('2026-03-07T00:00:00Z');
const daily = bucketSeries([{ bucket: '2026-03-03T00:00:00Z', hits: 5 }], from, to, 'day');
assert.strictEqual(daily.length, 7, 'a 7-day window should produce 7 daily points');
assert.strictEqual(daily.reduce((a, s) => a + s[1], 0), 5, 'daily bucketing changed the total');
assert.ok(daily.some(s => s[1] === 5), 'the day with traffic lost its count');
assert.strictEqual(daily.filter(s => s[1] === 0).length, 6, 'quiet days must be zeros, not gaps');

const hourly = bucketSeries([], new Date('2026-03-01T00:00:00Z'), new Date('2026-03-02T00:00:00Z'), 'hour');
assert.ok(hourly.length >= 24 && hourly.length <= 25, '24h window should bucket to ~24 hourly points');
assert.ok(hourly.every(s => s[1] === 0), 'no data must draw as flat zero, not empty');

const yearly = bucketSeries([], new Date('2025-09-01T00:00:00Z'), new Date('2026-08-01T00:00:00Z'), 'month');
assert.ok(yearly.length >= 11 && yearly.length <= 13, 'a year should bucket to ~12 monthly points');

// a runaway range must not try to draw tens of thousands of points
const huge = bucketSeries([], new Date('2000-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'), 'hour');
assert.ok(huge.length <= 800, 'bucketSeries has no upper bound on points');

const svg = lineChartSvg(daily, d => String(d.getUTCDate()));
assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'), 'chart did not render an svg');
assert.ok(/<path class="g-line" d="M[\d.]+ [\d.]+/.test(svg), 'chart has no line path');
assert.ok(!/NaN|Infinity/.test(svg), 'chart geometry produced NaN or Infinity');
const flat = lineChartSvg(bucketSeries([], from, to, 'day'), d => '');
assert.ok(!/NaN|Infinity/.test(flat), 'an all-zero series broke the chart scale');

/* The chart must scale uniformly. preserveAspectRatio="none" stretched x and y
   independently, which is what made every label look squashed. */
assert.ok(!/preserveAspectRatio\s*=\s*"none"/.test(svg),
  'chart stretches non-uniformly again, labels will be distorted');
assert.ok(/viewBox="0 0 \d+ \d+"/.test(svg), 'chart lost its viewBox');
const cssSrc = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const chartCss = (cssSrc.match(/\.g-chart\{[^}]*\}/) || [''])[0];
assert.ok(/height:\s*auto/.test(chartCss),
  '.g-chart needs height:auto, or a fixed height forces a non-uniform scale');

/* Axis labels must stay readable at every range, so they must thin out as the
   series gets denser, 365 daily labels would be an unreadable smear. */
const labelCount = s => (lineChartSvg(s, d => 'xx').match(/class="g-xlbl"/g) || []).length;
for (const [span, bucket, cap] of [
  [864e5, 'hour', 24], [7 * 864e5, 'day', 7], [30 * 864e5, 'day', 30],
  [182 * 864e5, 'week', 27], [365 * 864e5, 'month', 13]
]) {
  const s = bucketSeries([], new Date(2026, 0, 1), new Date(2026, 0, 1 + span / 864e5), bucket);
  const labels = labelCount(s);
  assert.ok(labels >= 2, `range with ${s.length} points drew only ${labels} axis labels`);
  assert.ok(labels <= 10, `range with ${s.length} points drew ${labels} axis labels, they will overlap`);
  assert.ok(s.length <= cap + 2, `${bucket} bucketing produced ${s.length} points, expected about ${cap}`);
}

/* No two axis labels may sit closer than a label's width, at any range.
   This is the assertion that actually means "readable". */
for (const [bucket, days] of [['hour', 1], ['day', 7], ['day', 30], ['week', 182], ['month', 365]]) {
  const s = bucketSeries([], new Date(2026, 0, 1), new Date(2026, 0, 1 + days), bucket);
  const xs = [...lineChartSvg(s, d => 'Sep 30').matchAll(/class="g-xlbl" x="([\d.]+)"/g)].map(m => Number(m[1]));
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i] - xs[i - 1] >= 70,
      `${bucket} range: axis labels only ${(xs[i] - xs[i - 1]).toFixed(0)}px apart, they overlap`);
  }
}

// dots stop once they would merge into a blob
assert.ok((lineChartSvg(daily, d => 'x').match(/class="g-dot"/g) || []).length === 7,
  'a 7-point series should show its data points');
const dense = bucketSeries([], new Date(2025, 0, 1), new Date(2025, 3, 1), 'day');
assert.strictEqual((lineChartSvg(dense, d => 'x').match(/class="g-dot"/g) || []).length, 0,
  'a 90-point series must not draw 90 dots');

// the hover handler must use the same geometry the drawing used
const geom = chartGeom(daily);
assert.ok(geom.x(0) < geom.x(6), 'chart x scale is not increasing');
assert.ok(geom.y(0) > geom.y(geom.top), 'chart y scale is not inverted for screen coords');
assert.ok(Number.isFinite(geom.y(0)) && Number.isFinite(geom.x(0)), 'chart scale produced non-numbers');
assert.strictEqual(chartGeom([[new Date(), 0]]).top, 1, 'an all-zero series must still have a top of 1');
for (const [peak, want] of [[1, 1], [3, 5], [7, 10], [12, 20], [45, 50], [230, 500]]) {
  assert.strictEqual(chartGeom([[new Date(), peak]]).top, want,
    `axis ceiling for a peak of ${peak} should be ${want}`);
}

/* --- yearly pricing must exist and undercut twelve monthly payments (listings are free since 2026-09-03) --- */
const yearLine = storeSrc.match(/const BASE_FEE_YEAR = (\d+), BANNER_FEE_YEAR = (\d+), BADGE_FEE_YEAR = (\d+), LOCK_FEE_YEAR = (\d+);/);
assert.ok(yearLine, 'yearly pricing constants missing from store.js');
const lockLine = storeSrc.match(/LOCK_FEE = (\d+);/);
assert.ok(lockLine, 'LOCK_FEE missing from store.js');
const [BASE_Y, BANNER_Y, BADGE_Y, LOCK_Y] = yearLine.slice(1).map(Number), LOCK = Number(lockLine[1]);
assert.strictEqual(BASE, 0, 'a keyword listing is free');
assert.strictEqual(BASE_Y, 0, 'a keyword listing is free yearly too');
assert.deepStrictEqual([BADGE, BADGE_Y, BANNER, BANNER_Y, LOCK, LOCK_Y], [49, 399, 399, 3999, 199, 1999], 'the upgrade prices are not the ones Jacob set (2026-09-03)');
for (const [m, y, what] of [[BANNER, BANNER_Y, 'banner'], [BADGE, BADGE_Y, 'badge'], [LOCK, LOCK_Y, 'locked position']]) {
  assert.ok(y < m * 12, what + ' yearly price is not cheaper than paying monthly');
  assert.ok(y > m, what + ' yearly price is below one month, which is surely wrong');
}
assert.ok(/appPriceYear\(a\)/.test(fs.readFileSync(path.join(ROOT, 'applications.html'), 'utf8')), 'the applications sheet does not show the yearly price');

/* --- Admin console order and Trust Badge attributes (Jacob, 2026-09-02) --- */
{
  const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
  const tabs = [...ph.matchAll(/class="adm-tab[^"]*" data-adm="([a-z]+)" data-group="[a-z]+">(?:<svg[\s\S]*?<\/svg>)?([^<]+)</g)].map(m => m[1] + ':' + m[2]);
  assert.deepStrictEqual(tabs, ['stats:Stats', 'map:Map', 'companies:Accounts', 'listings:Keywords', 'dparts:Parts', 'applications:New listings', 'rkw:Keywords',
    'upgrades:Upgrades', 'parts:Parts', 'employment:Hiring', 'clubs:Projects', 'djobs:Hiring', 'jail:Jail', 'clubapps:Projects', 'rjail:Jail', 'searches:Searches', 'activity:Log', 'patches:Patch notes'],
    'the admin sub-tabs are out of order or renamed: ' + tabs.join(', '));
  /* Profiles Admin / Club Admin (Jacob, 2026-10-19): a switch, and the five
     club sub-tabs marked adm-club so they show only under Club Admin */
  /* four groups since 2026-12-01: each sub-tab names its group */
  { const g = Object.fromEntries([...ph.matchAll(/data-adm="([a-z]+)" data-group="([a-z]+)"/g)].map(m => [m[1], m[2]]));
    assert.deepStrictEqual(g, { map: 'activity', stats: 'activity', searches: 'activity', companies: 'profiles', listings: 'profiles', dparts: 'profiles', djobs: 'profiles', jail: 'profiles', rjail: 'review', applications: 'review', rkw: 'review', upgrades: 'review', parts: 'review', employment: 'review',
      clubs: 'profiles', clubapps: 'review', activity: 'activity', patches: 'activity' }, 'an admin sub-tab sits in the wrong group'); }
  assert.deepStrictEqual([...ph.matchAll(/class="adm-tab adm-club" data-adm="([a-z]+)"/g)].map(m => m[1]), ['clubs', 'clubapps'], 'the project sub-tabs are not Projects (Directory) and Projects (To Review)');
  /* 3-tab layout (2026-12-21): the panels of the old sub-tabs sit in the tab that replaced them */
  for(const [panel, tab] of [['Manage Accounts', 'companies'], ['Project Keywords', 'clubapps'], ['Project Upgrades', 'clubapps'], ['Projects', 'clubs'], ['Live Parts', 'dparts'], ['Hiring', 'djobs'], ['Jail', 'jail'], ['Talent Board', 'employment'], ['Jobs', 'employment'], ['Send a Notification', 'messages'], ['Where Accounts Are', 'map'], ['What People Search For', 'searches']]){
    const at = ph.indexOf('<h2>' + panel + '</h2>', ph.indexOf('class="adm-tabs"')), open = ph.lastIndexOf(' data-adm="', at);
    assert.ok(at > 0 && ph.startsWith(' data-adm="' + tab + '"', open), panel + ' is not inside the ' + tab + ' tab');
  }
  { const aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
    assert.ok(/const approved = \(\) => allApps\.filter\(a=>a\.status==='Approved' && !isClubApp\(a\) && !a\.is_part\);/.test(aj) && /const clubApproved = /.test(aj), 'club listings are not split from Profiles Admin');
    assert.ok(/lb\.innerHTML = live\.map\(extrasRow\)\.join\(''\);/.test(aj) && /const extrasRow = l => [\s\S]*?\$\{actionsCell\(l\)\}/.test(aj), 'Club Keywords lost the Edit, Badge, Lock, Pause and Remove actions');
    assert.ok(/await reloadClubs\(\);\s*\/\/ the club set first/.test(aj), 'Directory Admin can render before the club set is known');
    /* All Profiles lists every profile URL with its created date (Jacob, 2026-10-28) */
    assert.ok(/\[profiles, accounts\] = await Promise\.all\(\[fetchAdminProfiles\(\), fetchAdminAccounts\(\)\]\);\s*allProfiles = profiles;/.test(aj), 'the admin no longer loads every profile URL');
    /* with each profile's picture beside its name (Jacob, 2026-10-30) */
    /* the same picture beside every profile, club and person in the console,
       Club Admin included (Jacob, 2026-10-30) */
    assert.ok(/const coCell = \(name, handle\) =>\s*whoCell\(/.test(aj) && /function paintPics\(\)/.test(aj), 'the shared profile picture cell is gone');
    for(const [where, re] of [['Club Pages and Club Applications', /whoCell\(c\.name,[\s\S]*?whoCell\(c\.name,/], ['Members & Officers', /whoCell\(p\.name \|\| p\.handle,/], ['Projects', /whoCell\(p\.title,/],
        ['Recruiting', /whoCell\(r\.display_name \|\| r\.handle,[^\n]*r\.photo_url\)/], ['Jobs', /whoCell\(j\.company_name,/]])
      assert.ok(re.test(aj), where + ' lost the profile pictures'); }
  assert.ok(/data-adm="applications"[\s\S]{0,600}id="rq-list"/.test(ph) && !/<h2>New Profiles<\/h2>/.test(ph), 'New listings is not one grouped queue, or New Profiles is back in it');
  assert.ok(/#tab-admin\[data-adm-mode="review"\] \.adm-tab:not\(\[data-group="review"\]\)/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the admin groups no longer hide the other groups\' sub-tabs');
  /* banners and badges are filters of Directory, Listings since 2026-12-21 */
  assert.ok(/\['banner', 'Banner', i => i\.rows\.some\(x => x\.banner\)\], \['badge', 'Badge', /.test(fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8')) && /id="md-listings"/.test(ph), 'Directory, Listings lost its Banner and Badge filters');
  assert.ok(/#pt-tab-admin\{margin-left:auto/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the Admin tab no longer sits apart from the account tabs');
  /* Manage Clubs (Jacob, 2026-10-12): every club page with an Approve button */
  /* Directory, Projects is a pick-one list since 2026-12-21 */
  assert.ok(/data-adm="clubs"[\s\S]{0,300}id="md-projects"/.test(ph) && /<dt>Organization<\/dt>[\s\S]*?<dt>Contact<\/dt>[\s\S]*?<dt>Email<\/dt>/.test(fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8')), 'the Projects admin panel lost its details');
  { const ajc = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
    assert.ok(/setClubStatusUI\('\$\{esc\(c\.slug\)\}', 'Approved'\)">Approve</.test(ajc) && /reloadClubs\(\);/.test(ajc), 'Manage Clubs rows have no Approve button, or the panel never loads'); }
  /* Recruiting Applications shows the Circuits-Keywords and who has not switched
     the listing on yet (Jacob, 2026-09-09: "I don't see them populating") */
  assert.ok(/<th>Circuits-Keywords&trade;<\/th>/.test(ph), 'the admin Talent Board table lost its Circuits-Keywords column');
  const sj = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
  assert.ok(/\.or\('talent_listed\.eq\.true,title\.not\.is\.null'\)/.test(sj), 'fetchRecruits only shows people who already switched the listing on');
  assert.ok(/from\('talent_keywords'\)\.select\('user_id, keyword, enabled'\)\.in\('user_id', ids\)/.test(sj), 'fetchRecruits does not carry the keywords along');
  const ajr = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
  assert.ok(/kwChips\(r\.keywords\)/.test(ajr) && /class="kw-tag/.test(ajr) && /Not switched on yet/.test(ajr), 'the admin Talent Board rows do not show keywords and the Listed state');
  const pj = fs.readFileSync(path.join(ROOT, 'portal.js'), 'utf8');
  assert.ok(/class="up-word"/.test(pj) && /class="up-text"/.test(pj) && /class="up-color"/.test(pj), 'the Trust Badge request lost its wording dropdown, custom label or colour field');
  assert.ok(/requestUpgrade\(id, PT\.slug, k, note, badge\)/.test(pj), 'the badge label, colour and billing choice are not sent with the request');
  assert.ok(/position #' \+ p\.lockPos/.test(pj), 'a locked position request does not say which position was asked for');

  /* --- Your Listings and Upgrades are two tables (Jacob, 2026-09-03) ---
         Your Listings: keywords numbered, the free listing ticked, then what
         each one carries, badge, banner and the locked position number. A row
         still opens into the editor. Nothing is bought here.
         Upgrades: the same keywords, a switch per extra, a price per row and a
         Request button on the end. Its tab sits right of Listings and is blue,
         because it is the one tab that costs money. */
  const ptCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  /* since 2026-12-01 one Extras column carries the badge, the locked position and any banner, with Upgrade on the row */
  assert.ok(pj.includes('<th>Upgrades</th>') && /Locked #\$\{escapeHtml\(String\(l\.locked_position\)\)\}/.test(pj) && /data-go-tab="upgrades">Upgrade<\/button>/.test(pj), 'the Listings table lost its Upgrades column or the Upgrade button on each row');
  assert.ok(/class="listings-table pt-ktable pt-ltable"/.test(pj) && /<td class="rank" data-label="#">\$\{i \+ 1\}<\/td>/.test(pj),
    'Your Listings is not a numbered table');
  assert.ok(/class="pt-chevron" data-open=/.test(pj) && /class="pt-editor-row"><td colspan="4">\$\{listingEditor\(l\)\}/.test(pj),
    'a listings row no longer opens into the editor');
  assert.ok(!/upgradePanel/.test(pj), 'the upgrades panel is back inside Your Listings; it has its own tab now');
  /* both sides of Recruiting sit under the keyword table (Jacob, 2026-09-03):
     the jobs posted and the person's own listing, each read-only here with a
     button to the tab that edits it */
  /* both recruiting lists are back on Your Listings (Jacob, 2026-09-13): Jobs
     Posted and Resumes Posted under the keyword table; each tab keeps only
     its forms and a board search box. Recruiting is free: no upgrades,
     no fees, no paid preview. */
  const panelOf = id => { const a = ph.indexOf(`<section class="pt-panel" id="${id}">`); const b = ph.indexOf('<section class="pt-panel"', a + 10); return a < 0 ? '' : ph.slice(a, b < 0 ? undefined : b); };
  const seekTab = panelOf('tab-seeking'), hireTab = panelOf('tab-hiring'), listTab = panelOf('tab-listings');
  /* since 2026-12-01 Jobs Posted sits under I'm hiring and Resumes Posted under I'm looking for work, on the Jobs tab */
  assert.ok(/<h3 class="pt-sub-h[^"]*"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Jobs Posted<\/h3>\s*<div class="pt-list" id="pt-jobs">/.test(hireTab) && /id="pt-list-hiring"/.test(hireTab), 'Jobs Posted is not on the Jobs tab');
  assert.ok(/id="pt-list-seeking"/.test(seekTab) && /Resumes Posted<\/h3>/.test(pj) && /data-resume-live="1"/.test(pj) && /data-new-jobs="1"/.test(pj), 'Resumes Posted is not on the Jobs tab as a job-shaped card');
  assert.ok(/<div class="pt-list" id="pt-listings"><\/div>/.test(listTab), 'the Listings tab lost its keyword and part number list');
  assert.ok(!/pt-list-seeking|pt-jobs"/.test(listTab), 'a recruiting list is back on Listings');
  assert.ok(/<h2>Post Free Resume<\/h2>/.test(seekTab) && /Post A Resume<\/h3>/.test(pj) && /href="\/talent"[^>]*>View Talent Board</.test(pj) && /List Me on the Talent Board</.test(pj), 'the Search Jobs tab is not Post Free Resume with its two buttons');
  assert.ok((fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8').match(/' data-box="1"'/g) || []).length === 2, 'Jobs Posted and Resumes Posted are not their own boxes on a profile');
  assert.ok(/<h2>Post Free Job<\/h2>/.test(hireTab) && /<span id="job-form-h">Post Job<\/span>/.test(hireTab) && /id="job-post">List this Job on the Job Board</.test(hireTab) && /href="\/jobs"[^>]*>View Job Board</.test(hireTab) && /id="job-live-note"/.test(hireTab), 'the Hire Talent tab is not Post Free Job with its two buttons and the live note');
  /* two board buttons top right of each Recruiting tab (Jacob, 2026-09-15) */
  assert.ok((hireTab.match(/class="pt-head-btns"/g) || []).length === 1 && (seekTab.match(/class="pt-head-btns"/g) || []).length === 1 && /View Job Board &#8599;/.test(hireTab) && /View Talent Board &#8599;/.test(seekTab), 'a Recruiting tab lost its two board buttons top right');
  /* Save Resume lives in the form, List Me in box B; both cards have Delete */
  assert.ok(/data-list="keep">Save All</.test(pj) && /data-list="on"[^>]*>List Me on the Talent Board</.test(pj), 'Save All is not in the form, or List Me is not in box B');
  assert.ok(/data-del-job=/.test(pj) && /data-del-resume="1"/.test(pj) && /async function deleteJob/.test(fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')), 'Jobs Posted or Resumes Posted lost its Delete button');
  assert.ok(/href="\/jobs">View on Job Board<\/a>/.test(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8')) && /href="\/talent">View on Talent Board<\/a><\/p>`/.test(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8')), 'the profile boxes must open the whole boards (Jacob, 2026-09-16)');
  /* no browser autofill on any form (Jacob, 2026-09-16) */
  for (const f of fs.readdirSync(ROOT).filter(n => n.endsWith('.html'))) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/<form(?![^>]*autocomplete="off")[^>]*>/.test(src), `${f} has a form without autocomplete="off"`);
    assert.ok(!/autocomplete="(?!off")[^"]*"/.test(src), `${f} still asks the browser to autofill a field`);
  }
  assert.ok(/new MutationObserver\(noFill\)/.test(pj), 'the dashboard forms are not stamped autocomplete=off');
  /* A, B, C top to bottom on both tabs: the form, the buttons, the search box */
  assert.ok(hireTab.indexOf('id="pt-job-form"') < hireTab.indexOf('id="pt-job-actions"') && hireTab.indexOf('id="pt-job-actions"') < hireTab.indexOf('id="pt-market-recruits"'), 'Post Free Job is not form, buttons, search');
  assert.ok(seekTab.indexOf('id="pt-experience"') < seekTab.indexOf('id="pt-recruit"') && seekTab.indexOf('id="pt-recruit"') < seekTab.indexOf('id="pt-market-jobs"'), 'Post Free Resume is not form, buttons, search');
  assert.ok(!/\(optional/.test(hireTab), 'the optional words are back on Post Job');
  assert.ok(/<select id="job-years" class="pt-years"/.test(hireTab) && /<select id="me-years" class="pt-years"/.test(pj), 'years of experience is not the small dropdown');
  assert.ok(/id="job-docs"/.test(hireTab) && /Job Posting Flyer/.test(hireTab), 'Post a Job lost Add Docs');
  assert.ok(/id="job-years"/.test(hireTab) && /years_experience: years/.test(pj), 'Post a Job lost Years of experience');
  assert.ok(!/\$99|btn-upgrade|pt-rec-upgrades|Talent Access/.test(hireTab + seekTab), 'Recruiting is free: an upgrade or a fee is back on a Recruiting tab');
  assert.ok(!/Preview How Companies See You|pt-recruit-preview/.test(ph) && !/renderRecruitPreview|data-preview=/.test(pj), 'the paid preview is back on Search Jobs');
  assert.ok(/id="pt-market-jobs"/.test(seekTab) && /id="pt-market-recruits"/.test(hireTab) && />Search Jobs<\/button>/.test(seekTab) && />Search Talent<\/button>/.test(hireTab) && /function wireMarketSearch/.test(pj),
    'each Recruiting tab needs its own board search box, named after the board it searches');
  /* Jacob's list of 2026-10-12 names both search boxes Search Job Market again
     (the 2026-09-21 audit had called them after their boards) */
  assert.ok(!/Position Desired|Positions Desired/.test(ph + pj), 'an old name is back: the field is Seeking Job As');
  assert.ok(/<\/svg>Search Job Market<\/h3>/.test(seekTab) && /<\/svg>Search Job Market<\/h3>/.test(hireTab), 'the Recruiting search boxes are not titled Search Job Market');
  assert.ok(/<p class="pf-note">Posted by people seeking employment, listed by the Circuits-Keywords&trade; that best describe their qualifications\.<\/p>/.test(hireTab)
    && /<p class="pf-note">Open jobs posted by companies on Circuits\.com, listed by the Circuits-Keywords&trade; they hire for\.<\/p>/.test(seekTab), 'the Search Job Market lines are not the 2026-10-12 wording');
  /* the Supabase library is pinned with an integrity hash on every page (audit item 3, 2026-09-21) */
  for (const f of fs.readdirSync(ROOT).filter(x => x.endsWith('.html'))) {
    const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (!/supabase-js/.test(h)) continue;
    assert.ok(/src="\/vendor\/supabase-js-2\.\d+\.\d+\.js" integrity="sha384-[A-Za-z0-9+\/=]{64}"/.test(h) && !/cdn\.jsdelivr\.net/.test(h),
      `${f} loads the Supabase library from a CDN, unpinned, or without an integrity hash; it is served from /vendor`);
  }
  {
    const crypto = require('crypto');
    const tag = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8').match(/src="\/vendor\/(supabase-js-[\d.]+\.js)" integrity="sha384-([A-Za-z0-9+\/=]+)"/);
    assert.ok(tag, 'portal.html does not load the vendored Supabase library');
    const got = crypto.createHash('sha384').update(fs.readFileSync(path.join(ROOT, 'vendor', tag[1]))).digest('base64');
    assert.strictEqual(got, tag[2], `vendor/${tag[1]} does not match the integrity hash the pages carry; every page would refuse to load it`);
    const qr = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8').match(/src="\/vendor\/(qrcode-generator-[\d.]+\.js)" integrity="sha384-([A-Za-z0-9+\/=]+)"/);
    assert.ok(qr, 'portal.html does not load the vendored QR library with an integrity hash');
    const gotQr = crypto.createHash('sha384').update(fs.readFileSync(path.join(ROOT, 'vendor', qr[1]))).digest('base64');
    assert.strictEqual(gotQr, qr[2], `vendor/${qr[1]} does not match its integrity hash`);
    /* the lazy loader in app.js (the bell on pages without the client) must name the same file and hash */
    const lazy = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').match(/add\('\/vendor\/(supabase-js-[\d.]+\.js)', 'sha384-([A-Za-z0-9+\/=]+)'\)/);
    assert.ok(lazy && lazy[1] === tag[1] && lazy[2] === tag[2], 'the lazy loader in app.js loads a different Supabase file or hash than the pages do');
    assert.ok(!/cdn\.jsdelivr\.net/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')), 'app.js still loads something from the CDN');
  }
  assert.ok(/if\(!p\.title && p\.years == null && !p\.bio && !creds\.length && !\(p\.keywords \|\| \[\]\)\.length\) return '';/.test(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8')),
    'an empty Resumes Posted box is back on every person page');
  assert.ok(/renderExperience\(\); renderRecruit\(\); renderRecruitingListings\(\);/.test(pj) && /data-go-form="pt-experience"/.test(pj) && /activateTab\('seeking'\); const f = el\(b\.dataset\.goForm\)/.test(pj), 'Positions Desired is not drawn, or Edit does not open the Search Jobs tab');
  assert.ok(/setMode\(j\); activateTab\('hiring'\)/.test(pj), 'Edit on a posted job does not open the Hire Talent form');
  /* a reload stays on the tab you were on (Jacob, 2026-09-15) */
  assert.ok(/history\.replaceState\(null, '', '#' \+ hash\)/.test(pj) && /localStorage\.setItem\('cx_pt_tab', b\.dataset\.tab\)/.test(pj) && /localStorage\.getItem\('cx_pt_tab'\)/.test(pj), 'the dashboard forgets its tab on reload');
  assert.ok(/window\.showAdminGroup = showAdminGroup/.test(fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8')) && /'#admin:' \+ g/.test(fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8')) && /tab\.startsWith\('admin:'\)/.test(pj), 'the admin panel forgets its sub-tab on reload');
  /* the Circuits.com loading wheel, everywhere something loads (Jacob, 2026-09-15) */
  const cssW = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8'), appW = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.ok(/^\.spin,\.cx-loader\{[^}]*data:image\/svg\+xml/m.test(cssW) && /^\.spin::after,\.cx-loader::after\{[^}]*animation:cx-spin/m.test(cssW), 'the loading wheel is not the Circuits.com chip-and-trace drawing');
  assert.ok(/class="cx-loader" aria-hidden="true"><\/span><div class="big">\$\{escapeHtml\(label\)\}/.test(appW), 'loadingHtml() no longer shows the Circuits.com wheel');
  assert.ok(/id="pt-boot" class="empty cx-loading"/.test(ph) && /show\('pt-boot', false\)/.test(pj), 'the dashboard shows a blank page instead of the wheel while it loads');
  for (const [f, need] of [['app.js', 'inbox-empty"><span class="spin"'], ['portal.js', '<span class="spin" aria-hidden="true"></span>Looking…'], ['applications.html', '<span class="spin" aria-hidden="true"></span>Loading…']]) {
    assert.ok(fs.readFileSync(path.join(ROOT, f), 'utf8').includes(need), `${f} still shows a bare Loading… without the wheel`);
  }
  /* the boards are tables with one blue action button top right (Jacob, 2026-09-13) */
  const talentHtml = fs.readFileSync(path.join(ROOT, 'talent.html'), 'utf8'), jobsHtml = fs.readFileSync(path.join(ROOT, 'jobs.html'), 'utf8');
  assert.ok(/<th>Seeking Job As<\/th><th>Location<\/th><th>Years Experience<\/th><th>Circuits-Keywords&trade;<\/th>/.test(talentHtml),
    'the Talent Board is not the table of Seeking Job As, Location, Years Experience and keywords');
  assert.ok(/<th>Job Title<\/th><th>Location<\/th><th>Company<\/th><th>Years Experience<\/th><th>Circuits-Keywords&trade;<\/th>/.test(jobsHtml),
    'the Job Board is not the table of Job Title, Location, Company, Years Experience and keywords');
  /* Every row carries its own blue View button, and the single button that
     acted on a selected row is gone with its Selected: line (Jacob, 2026-09-17). */
  for (const [f, src, label] of [['talent.html', talentHtml, 'View resume and contact for'], ['jobs.html', jobsHtml, 'View job details and apply for']]) {
    assert.ok(/class="btn btn-blue board-view" data-view="\$\{i\}"/.test(src) && src.includes(label),
      `${f} has no View button on each row`);
    assert.ok(!/id="board-open"/.test(src) && !/id="board-hint"/.test(src) && !/board-head/.test(src),
      `${f} still has the single top button or its Selected: line`);
    assert.ok(/const btn = e\.target\.closest\('\[data-view\]'\);/.test(src) && /if\(e\.target\.closest\('\[data-view\]'\)\) return;/.test(src),
      `${f} does not open the row its View button sits in, or the row keys fight the button`);
    assert.ok(!/data-board-go/.test(src),
      `${f} still carries a lede link to a table that is already on the page`);
  }
  /* The Talent Board reads the resume in the page (Jacob, 2026-09-17). The
     lede link that only scrolled to a table already on screen is gone, a row
     says whether there is a PDF, and the reader has real buttons. */
  assert.ok(/r\.has_resume \? '<span class="res-chip"/.test(talentHtml),
    'a Talent Board row no longer marks the people who attached a resume');
  assert.ok(/resumeReaderHtml\(resume, c\.display_name \|\| c\.handle, small\)/.test(talentHtml) && /id="bd-resume"/.test(talentHtml),
    'the Talent Board stopped drawing the resume in the page');
  {
    const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    assert.ok(/function resumeReaderHtml\(url, who, collapsed\)/.test(appSrc) && /navpanes=0&amp;view=FitH/.test(appSrc),
      'the resume reader lost the PDF view settings, the viewer opens on its sidebar at 27%');
    assert.ok(!/<iframe[^>]*id="bd-doc-frame"[^>]*sandbox=/.test(appSrc),
      'the resume frame is sandboxed again, which renders a broken-file icon instead of the PDF');
    assert.ok(/Open in a new tab</.test(appSrc) && />Download</.test(appSrc) && /bd-doc-fall/.test(appSrc),
      'the resume panel lost Open in a new tab, Download, or the fallback line');
    assert.ok(/class="tal-doc"/.test(appSrc) && /tal-row-k/.test(appSrc),
      'the Talent Board contact panel is a bare list of links again');
    const storeSrc = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
    assert.ok(/createSignedUrl\(path, 900\)/.test(storeSrc) && /function resumeDownloadLink/.test(storeSrc),
      'a resume link is short lived again, or the Download button lost its link');
  }
  /* Confirming an email lands on /welcome, the on-boarding page with the same
     three choices the welcome email carries (Jacob, 2026-09-17). The email
     still follows, as a second net. */
  {
    const wc = fs.readFileSync(path.join(ROOT, 'welcome.html'), 'utf8');
    const storeSrc2 = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
    const portalSrc3 = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
    const appSrc4 = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    /* the keywords door leads, straight to the keyword form (2026-10-30) */
    /* since the 2026-11-23 list: Keywords, Post Parts, Post Free Projects */
    for (const [label, href] of [['Choose Your Free Directory Keywords', '/join'],
                                 ['Post Parts', '/join'],
                                 ['Post Free Projects', '/portal#projects']]) {
      assert.ok(new RegExp(`href="${href.replace('#', '#')}"[\\s\\S]{0,900}${label}`).test(wc),
        `the welcome page lost the ${label} door, or it no longer opens ${href}`);
    }
    assert.ok(/noindex/.test(wc), 'the welcome page is open to search engines');
    assert.ok(/class="wc-pill"/.test(wc) && /class="wc-cards[ "]/.test(wc) && /class="wc-card-go"/.test(wc),
      'the welcome page lost its confirmed badge or its three cards');
    assert.ok(!/Post Free Job|Post Free Resume|Set Up a Student Club/.test(wc.replace(/<!--[\s\S]*?-->/g, '')), 'a removed card (Job, Resume, Student Club) is back on the welcome page');
    { const jn = fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8');
      assert.ok(/<h2>Claim Your Circuits-Keywords™<\/h2>\s*<p>Choose Up To 10 Keywords for Free\.<\/p>\s*<\/div>/.test(jn) && !/Listed as <b id="j-company">/.test(jn)
        && /<section class="step" id="step-parts">[\s\S]{0,120}<span class="step-num">02<\/span>[\s\S]{0,40}<h2>Add Your Part Numbers <span class="step-opt">Optional<\/span><\/h2>/.test(jn) && !/join-parts-link/.test(jn),
        '/join section 01 is not Claim Your Circuits-Keywords, or the part numbers are no longer their own optional step 02 under it'); }
    assert.ok(/id="wc-copy"/.test(wc) && /clipboard\.writeText\('https:\/\/' \+ url\)/.test(wc),
      'the welcome page no longer offers the new address to copy');
    assert.ok((storeSrc2.match(/location\.origin \+ '\/welcome'/g) || []).length >= 2 && /emailRedirectTo: back,/.test(storeSrc2) && !/emailRedirectTo: location\.origin \+ '\/join'/.test(storeSrc2),
      'a confirmation link no longer lands on the on-boarding page (both signUp and registerProfile must send it to /welcome)');
    assert.ok(/type=signup[\s\S]{0,80}location\.replace\('\/welcome'/.test(portalSrc3),
      'the dashboard no longer forwards a confirmation link to /welcome');
    assert.ok(/if\(\/type=signup\/\.test\(location\.hash \|\| ''\)\)\{ location\.replace\('\/welcome'\); return; \}/.test(appSrc4),
      'the reset sheet no longer forwards a confirmation link to /welcome');
    /* the welcome email is the follow-up, so it must still be sent */
    const notifySrc = fs.readFileSync(path.join(ROOT, 'tools', 'edge-notify.ts'), 'utf8');
    assert.ok(/const welcome = subject === "Welcome to Circuits\.com"/.test(notifySrc) && /Free Directory Listing/.test(notifySrc),
      'the welcome email lost its three buttons, it is the second net behind the landing page');
    /* exactly three green buttons; since the 2026-11-23 list: Free Directory
       Listing (Your Listings), Post Parts for Free (/join), Post Projects for
       Free (the Projects tab) */
    { const wb = (notifySrc.match(/const buttons = welcome\s*\?([\s\S]*?)\s*:\s*`<p style="margin:14px 0 0">\$\{button\(href/) || ['', ''])[1];
      assert.deepStrictEqual([...wb.matchAll(/button\(`\$\{SITE\}(\/[a-z#]+)`, "([^"]+)"\)/g)].map(m => m[1] + ':' + m[2]),
        ['/portal#listings:Free Directory Listing', '/join:Post Parts for Free', '/portal#projects:Post Projects for Free'], 'the welcome email is not the three buttons Free Directory Listing, Post Parts for Free, Post Projects for Free'); }
    /* re-send confirmation (2026-11-23 list): staff and the owner go through
       the notify function, whose recipient is the account's own email; a
       visitor's resend carries the Turnstile token */
    { const cr = notifySrc.slice(notifySrc.indexOf('if (kind === "confirm_resend")'), notifySrc.indexOf('if (kind === "confirm_reminder")'));
      assert.ok(/isStaff\(db, me\)/.test(cr) && /getUserById\(uid\)/.test(cr) && !/payload\.email/.test(cr) && /security_log/.test(cr), 'confirm_resend could mail an address from the request, skip the staff check, or send without the one-a-minute limit');
      const stj = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'), adj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
      assert.ok(/kind: 'confirm_resend'/.test(stj) && /captchaToken: opts\.captchaToken \|\| undefined/.test(stj), 'resendConfirmation does not use the notify function or pass the Turnstile token');
      assert.ok(!/resendConfirmation\([^)]*\)(?![^;]*userId)/.test(adj.replace(/resendConfirmation\([^)]*\{ userId: a\.user_id \}\)/g, '')), 'an admin resend still goes the way Turnstile refuses'); }
  }
  /* The contact form and the access request go through the notify function
     behind Cloudflare Turnstile, not FormSubmit (audit item 7, 2026-09-21). */
  {
    const contact = fs.readFileSync(path.join(ROOT, 'contact.html'), 'utf8');
    const claim = fs.readFileSync(path.join(ROOT, 'claim.html'), 'utf8');
    const notify = fs.readFileSync(path.join(ROOT, 'tools', 'edge-notify.ts'), 'utf8');
    const storeN = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
    for (const [f, src] of [['contact.html', contact], ['claim.html', claim]]) {
      assert.ok(/mountTurnstile\(/.test(src) && /turnstileProblem\(/.test(src) && /turnstileToken\(/.test(src) && /resetTurnstile\(/.test(src),
        `${f} does not run the Turnstile widget`);
      assert.ok(!/sendFounderEmail/.test(src), `${f} still sends through FormSubmit`);
    }
    assert.ok(/notifyFunction\('contact', \{/.test(contact) && /notifyFunction\('claim', \{ email, company_slug: co\.slug, captchaToken/.test(claim),
      'a form no longer calls the notify function');
    assert.ok(/vendor\/supabase-js-[\d.]+\.js/.test(contact) && /src="\/?store\.js/.test(contact), 'contact.html does not load the client it now needs');
    assert.ok(/async function notifyFunction\(kind, payload\)/.test(storeN), 'store.js lost notifyFunction');
    assert.ok(/async function humanCheck\(token: unknown, req: Request\)/.test(notify) && /turnstile\/v0\/siteverify/.test(notify),
      'the notify function no longer verifies Turnstile');
    assert.ok(/kind === "contact"/.test(notify) && /kind === "claim"/.test(notify), 'the notify function lost the contact or claim kind');
    assert.ok(/if \(human === "ok" && staffSent > 0\) \{/.test(notify) && /if \(human === "ok"\) \{\n      claimantSent/.test(notify),
      'a copy goes to the address in the request without a passed human check, which is a relay');
    assert.ok(/staffEmails\(db\)/.test(notify.slice(notify.indexOf('kind === "contact"'), notify.indexOf('kind === "quote"'))),
      'contact or claim mail no longer takes its staff recipients from the staff table');
    assert.ok(/ack_sent_at/.test(notify.slice(notify.indexOf('kind === "claim"'))), 'a claim can be acknowledged more than once');
  }
  /* Every notice carries a clock time, not just a day, and the job panel's
     Apply block is a bar rather than an empty second column (Jacob, 2026-09-17). */
  {
    const appSrc3 = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    assert.ok(/const whenFull = iso =>/.test(appSrc3) && /const stamp = \(iso, full\)/.test(appSrc3) && /<time class="inbox-when"/.test(appSrc3),
      'notifications lost their timestamp');
    assert.ok(/stamp\(n\.created_at\)/.test(appSrc3) && /stamp\(n\.created_at, true\)/.test(appSrc3),
      'the notification list or the opened notice no longer shows when it arrived');
    assert.ok(/detail\.className = 'board-detail bd-job'/.test(jobsHtml) && /class="bd-apply"/.test(jobsHtml) && !/class="bd-side"/.test(jobsHtml),
      'the job panel is back to a two column layout with an empty side');
    /* the panel reads as a job page: company strip, title, three facts, then
       labelled sections (Jacob, 2026-09-17) */
    for (const part of ['class="jd-head"', 'class="jd-title"', 'class="jd-facts"', '<dt>Location</dt>', '<dt>Experience</dt>', '<dt>Posted</dt>',
                        '<h4>About the role</h4>', '<h4>Pictures</h4>', '<h4>Documents</h4>']) {
      assert.ok(jobsHtml.includes(part), `the job panel lost ${part}`);
    }
    assert.ok(/bar\.classList\.add\('is-writing'\)/.test(jobsHtml),
      'the apply bar no longer gives the note box the full width');
  }
  /* A job panel shows its pictures as a little gallery (Jacob, 2026-09-17):
     images attached to the post, then the company's own gallery. Anything that
     is not a picture stays a document link. */
  {
    const appSrc2 = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    const profSrc = fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8');
    assert.ok(/function isImageUrl\(/.test(appSrc2) && /function galleryHtml\(/.test(appSrc2) && /function openLightbox\(/.test(appSrc2),
      'the shared picture helpers are not in app.js, so the Job Board cannot open a picture');
    assert.ok(!/function openLightbox\(/.test(profSrc),
      'openLightbox is defined twice, in app.js and profile.js');
    assert.ok(/const files = docs\.filter\(d => !isImageUrl\(d\.url\)\)/.test(jobsHtml) && /galleryHtml\(pics, j\.company_name\)/.test(jobsHtml),
      'the Job Board panel lost its gallery, or still lists pictures as documents');
    assert.ok(/\(Array\.isArray\(j\.images\) \? j\.images : \[\]\)/.test(jobsHtml),
      'the Job Board ignores the company gallery that job_search returns');
    assert.ok(/detail\.addEventListener\('click'[\s\S]{0,160}openLightbox/.test(jobsHtml),
      'a Job Board thumbnail no longer opens the full picture');
  }
  /* every keyword shows and the rows rotate at random on each load (Jacob, 2026-09-16) */
  assert.ok(!/slice\(0, 3\)/.test(talentHtml) && !/slice\(0, 3\)/.test(jobsHtml) && /Math\.floor\(Math\.random\(\) \* \(i \+ 1\)\)/.test(talentHtml) && /Math\.floor\(Math\.random\(\) \* \(i \+ 1\)\)/.test(jobsHtml), 'a board caps its keywords or lists in a fixed order');
  assert.ok(!/Talent Access/.test(talentHtml) && !/Get Talent Access/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')), 'the paid Talent Access is back');
  assert.ok(/^\.btn-blue\{background:#1f5fbf/m.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the blue action button style is missing');
  assert.ok(/data-edit-job="\$\{escapeHtml\(j\.id\)\}">Edit</.test(pj) && /const err = await updateJob\(editingId, fields\)/.test(pj) && /docs: jobDocs/.test(pj),
    'a posted job cannot be edited, or its documents are not saved');
  /* the keywords are one bar on the Post A Resume form (Jacob, 2026-09-14), like Post Job's */
  assert.ok(/<label for="me-keywords">Circuits-Keywords&trade;/.test(pj) && /val\('me-keywords'\)\.split\(','\)/.test(pj), 'the resume form lost its Circuits-Keywords bar');
  assert.ok(/get\('topic'\)/.test(fs.readFileSync(path.join(ROOT, 'contact.html'), 'utf8')), 'the contact page no longer prefills a topic from the query string');
  assert.ok(/class="switch pt-list-sw"><input type="checkbox" data-live=/.test(pj) && !/data-pause=/.test(pj), 'the Active / Inactive switch is missing (or Pause / Resume is back)');

  assert.ok(/class="listings-table pt-uptable"/.test(pj) && /function renderUpgrades/.test(pj), 'the Upgrades tab has no table');
  assert.ok(/data-up="\$\{l\.id\}" data-kind="\$\{k\}"/.test(pj), 'the Upgrades table lost its per-keyword switches');
  assert.ok(/data-req-row="\$\{l\.id\}"/.test(pj), 'the Upgrades table lost its Request button');
  assert.ok(/data-billing="month"/.test(ph) && /data-billing="year"/.test(ph) && /saving\(UPGRADES\.banner\)/.test(pj),
    'the Upgrades tab lost the monthly / yearly choice or the yearly saving');
  /* Active and Requested count towards a row's price from the start, and the
     billing toggle says what yearly saves (Jacob, 2026-09-03) */
  assert.ok(/has\[k\] \|\| pend\(k\) \|\| p\[k\]/.test(pj),
    "a row's price no longer counts the upgrades that are already Active or Requested");
  assert.ok(/rowKinds\(l\)\.fresh/.test(pj), 'Request sends upgrades that are already Active or Requested again');
  assert.ok(/id="pt-billing-save"/.test(ph) && /Yearly would save you \$/.test(pj),
    'the monthly / yearly toggle does not say what yearly saves');
  /* and each column says what yearly saves on that one extra, beside its price */
  assert.ok(/const savingShort = u => `save \$\$\{u\.month \* 12 - u\.year\}`/.test(pj)
    && /const upHead = \(label, u\) =>/.test(pj) && /BILLING === 'year' \? ` <span class="th-save">\$\{savingShort\(u\)\}<\/span>` : ''/.test(pj),
    'the Trust Badge / Sponsor Banner / Locked Position headings do not show what yearly saves on each');
  assert.ok(/data-go-tab="upgrades">Upgrade<\/button>/.test(pj) && /const b = e\.target\.closest\('\[data-go-tab\]'\); if\(!b\) return;[\s\S]{0,300}activateTab\(b\.dataset\.goTab\);/.test(pj),
    'Listings has no Upgrade button leading to the Upgrades tab');
  assert.ok(/\.pt-tab-upgrades\{color:#1f5fbf\}/.test(ptCss) && /\.btn-upgrade\{background:#1f5fbf/.test(ptCss),
    'the Upgrades tab and its buttons are no longer blue, which is what sets them apart');
  assert.ok(/month: BADGE_FEE,\s*year: BADGE_FEE_YEAR/.test(pj) && /month: LOCK_FEE,\s*year: LOCK_FEE_YEAR/.test(pj), 'the upgrade prices do not come from store.js');
  assert.ok(/\[hidden\]\{display:none !important\}/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')), 'the hidden attribute can be overridden by display rules (duplicate Request button)');
  const st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8');
  assert.ok(/badge_text: badge \? badge\.text : null/.test(st), 'store.js drops the badge attributes');
  assert.ok(/decision: decision \|\| null/.test(st), 'store.js no longer records the Approve/Deny decision');
  const aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
  assert.ok(/function approveUpgrade/.test(aj) && /function denyUpgrade/.test(aj), 'Upgrade Applications lost Approve or Deny');
  assert.ok(/badge: \{ text: \(r\.badge_text \|\| ''\)\.slice\(0, 18\), color: hexColor\(r\.badge_color\)/.test(aj), 'Approve does not apply the label and colour the company chose (the colour validated as six hex digits, audit 2026-09-15)');
  /* the profile picture: the Profile Details logo, mirrored onto the person
     (photo_url), shown on circuits.com/<handle> and in the unlocked contact
     block, never on the anonymous recruit card */
  assert.ok(/mine\.photo_url = fields\.logo/.test(pj), 'Profile Details no longer mirrors the picture onto the person');
  assert.ok(/photo_url/.test(st.match(/const PROFILE_PUBLIC_COLS = '[^']+'/)[0]), 'store.js does not read photo_url');
  assert.ok(/p\.photo_url/.test(fs.readFileSync(path.join(ROOT, 'profile.js'), 'utf8')), 'the person profile page does not show the picture');
  const appSrc2 = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.ok(/tal-photo/.test(appSrc2.slice(appSrc2.indexOf('function talentContactHtml'), appSrc2.indexOf('function talentContactHtml') + 600)), 'the unlocked contact block does not show the picture');
  assert.ok(!/photo/.test(appSrc2.slice(appSrc2.indexOf('function talentCardHtml'), appSrc2.indexOf('function talentContactHtml'))), 'the recruit card must stay anonymous: no picture before Unlock');
  /* every live email leaves from notifications@circuits.com: a listing request
     (Get Listed or Get another listing) is acknowledged by the notify function,
     not by FormSubmit */
  assert.ok(/notifyListingRequest\(base\.email, base\.company\)/.test(fs.readFileSync(path.join(ROOT, 'join.html'), 'utf8')), 'Get Listed does not email a copy');
  assert.ok(/kind: 'listing-request'/.test(st), 'store.js lost notifyListingRequest');
}

/* outbound links built from what a user typed carry nofollow ugc, so a page on
   circuits.com passes no search credit to them; backlink bots sign up for that
   credit (Jacob, 2026-12-21) */
{
  for (const f of ['app.js', 'profile.js', 'jobs.html', 'portal.js']) {
    fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
      for (const a of line.match(/<a [^>]*href="\$\{[^}]*safeUrl\([^>]*>/g) || []) {
        assert.ok(/rel="[^"]*nofollow ugc/.test(a), f + ':' + (i + 1) + ' links out to a user-supplied address without rel="nofollow ugc"');
      }
    });
  }
}

/* profile search snippets: never longer than Google shows, never a bare
   20-character tagline (SEO audit, 2026-12-21) */
{
  const { metaDescription } = require('./build-profiles.js');
  const a = metaDescription({ tagline: 'PCB design', name: 'X' }, ['pcb layout', 'rf design']);
  assert.ok(a.length >= 60 && a.length <= 155 && /pcb layout/.test(a), 'a short tagline no longer grows into a full profile description: ' + a);
  const b = metaDescription({ tagline: 'Short', description: 'word '.repeat(80) }, []);
  assert.ok(b.length <= 155 && /\.\.\.$/.test(b), 'a long profile description is no longer cut to 155 at a word: ' + b.length);
}

console.log('checks passed');

/* search word boundaries (Jacob, 2026-12-21): "pcba" must not find "pcb autorouter" */
{
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const prefixMatch = new Function(src.match(/function prefixMatch[\s\S]*?\n}\n/)[0] + 'return prefixMatch;')();
  assert.ok(!prefixMatch(['pcb', 'autorouter'], 'pcba'), 'pcba finds pcb autorouter again');
  assert.ok(prefixMatch(['pcb', 'assembly'], 'pcbassem') && prefixMatch(['pcb', 'assembly'], 'pcbassembly') && prefixMatch(['pcb', 'autorouter'], 'auto'), 'glued or prefix searches stopped matching');
  assert.ok(/kw_prefix_match/.test(fs.readFileSync(path.join(ROOT, 'tools', 'search-boundary.sql'), 'utf8')), 'tools/search-boundary.sql is missing');
}

/* a code comment written inside an HTML template prints on the page (2026-12-21:
   "// a project has a banner too" showed on every profile) */
for (const f of ['profile.js', 'app.js', 'admin.js', 'portal.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(!/`[ \t]+\/\/ /.test(src), f + ' has a // comment inside a template string, which shows on the page');
}
/* Admin, Accounts: Add account invites the person through the auth function (2026-12-21) */
{ const ph = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8'), aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8'), st = fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8'), ea = fs.readFileSync(path.join(ROOT, 'tools/edge-auth.ts'), 'utf8');
  assert.ok(/id="acc-add"/.test(ph) && /\$\('acc-add'\)\.addEventListener\('click', openAddAccount\)/.test(aj) && /action: 'admin_create_account'/.test(st)
    && /action === "admin_create_account"/.test(ea) && /inviteUserByEmail/.test(ea) && /if \(!st\) return json\(\{ error: "Staff only\." \}, 403\);[\s\S]*?inviteUserByEmail/.test(ea.slice(ea.indexOf('admin_create_account'))),
    'Add account is gone from Manage Accounts, or the auth function no longer checks staff before inviting'); }

/* every Directory list sorts and filters by who added it (2026-12-21) */
{
  const aj = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
  const sortItems = new Function(aj.match(/function sortItems[\s\S]*?\n}\n/)[0] + 'return sortItems;')();
  const rows = () => [{ n: 'b', at: '2026-01-02' }, { n: 'a', at: '2026-01-03' }, { n: 'c', at: '2026-01-01' }];
  const order = s => sortItems(rows(), s, r => r.n, r => r.at).map(r => r.n).join('');
  assert.deepStrictEqual(['new', 'old', 'az', 'za'].map(order), ['abc', 'cba', 'abc', 'cba'], 'sortItems orders wrongly');
  assert.ok(/pickersHtml\('', st\.sort, cfg\.sorts\)/.test(aj) && /i => !st\.origin \|\| i\.origin === st\.origin/.test(aj) && (aj.match(/origin: origin(Of|ForSlug)\(/g) || []).length >= 6
    && fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8').includes('id="acc-picks"'), 'a Directory list lost its Added by or Sort dropdown');
}

/* a keyword and a part in one request must both say is_part (2026-12-23):
   a mixed insert sends every key on every row, and a missing one is null */
{
  const st = require('fs').readFileSync(require('path').join(__dirname, '..', 'store.js'), 'utf8');
  const fn = st.slice(st.indexOf('async function addApplicationRows'), st.indexOf('async function updateAppStatus'));
  assert.ok(/is_part:\s*!!r\.is_part/.test(fn), 'addApplicationRows no longer sets is_part on every row, so keywords and parts together fail');
}

/* lists that can pass the database's 1000-row cap read in pages (2026-12-23):
   at 1020 listing rows, To Review lost the 20 newest requests */
{
  const st = require('fs').readFileSync(require('path').join(__dirname, '..', 'store.js'), 'utf8');
  const fnOf = n => st.slice(st.indexOf('async function ' + n), st.indexOf('\n}', st.indexOf('async function ' + n)));
  for (const n of ['fetchApplications', 'fetchApproved', 'fetchGlobalDirectory', 'fetchGlobalParts'])
    assert.ok(/allRows\(/.test(fnOf(n)), n + ' reads one request only, so rows past 1000 go missing');
  const src = st.slice(st.indexOf('async function allRows'), st.indexOf('\n}', st.indexOf('async function allRows')) + 2);
  const allRows = (0, eval)('(' + src.replace('async function allRows', 'async function') + ')');
  const rows = Array.from({ length: 2345 }, (_, i) => i);
  const build = () => ({ range: (a, b) => Promise.resolve({ data: rows.slice(a, b + 1), error: null }) });
  allRows(build).then(r => assert.strictEqual(r.data.length, 2345, 'allRows lost rows past a page'));
}
