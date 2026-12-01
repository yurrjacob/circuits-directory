/* The dashboard's Branding tab (print kit: business card, flyer, email
   signature), removed 2026-12-01 in the dashboard simplification.
   Restore: put these functions back in portal.js, the KIT_STYLE line beside
   qrSvg, the tab button and panel from print-kit.html into portal.html, and
   the renderPromote() calls in loadCompany, renderFresh and after a profile save. */
let KIT_STYLE = 'light';

function renderPromote(){
  const kit = el('promo-kit');
  if(!kit) return;
  const co = PT.co;
  if(!co || !co.handle){
    kit.innerHTML = `<div class="pt-empty"><b>Pick your address first</b>
      <p>Everything here is built around circuits.com/&lt;your name&gt;. Set it under Profile Details, save, and these appear.</p></div>`;
    return;
  }

  const url   = 'https://circuits.com/' + co.handle;
  const short = 'circuits.com/' + co.handle;
  const name  = escapeHtml(co.name);
  const qr    = qrSvg(url);
  const live  = PT.listings.filter(l => l.status === 'Approved' && !l.paused).map(l => l.keyword).filter(Boolean);
  const kws   = live.slice(0, 3).join(' · ');
  const tag   = co.tagline ? escapeHtml(co.tagline) : (kws ? escapeHtml(kws) : 'Find us on Circuits.com');

  const mark = isLogoUrl(co.logo)
    ? `<img class="kit-logo" src="${escapeHtml(co.logo)}" alt="">`
    : `<span class="kit-logo kit-logo-text">${escapeHtml((co.name || '?').slice(0,1).toUpperCase())}</span>`;

  const qrBox = (cls) => `<div class="kit-qrbox ${cls || ''}">${qr}</div>`;

  /* --- the pieces --- */
  const card = `<div class="kit-art kit-card" data-art="card">
      <span class="kit-accent"></span>
      <div class="kit-card-l">
        ${mark}
        <div class="kit-card-name">${name}</div>
        <div class="kit-card-tag">${tag}</div>
        <div class="kit-card-url">${escapeHtml(short)}</div>
      </div>
      <div class="kit-card-r">${qrBox()}<span class="kit-scan">Scan for parts &amp; contacts</span></div>
    </div>`;

  const round = `<div class="kit-st kit-st-round">${qrBox('sm')}<b>${escapeHtml(short)}</b></div>`;
  const wide  = `<div class="kit-st kit-st-wide">${qrBox('sm')}
      <div><b>${escapeHtml(short)}</b><span>Scan for parts &amp; contacts</span></div></div>`;
  const tiny  = `<div class="kit-st kit-st-tiny">${qrBox('xs')}<b>${escapeHtml(co.handle)}</b></div>`;

  const stickers = `<div class="kit-art kit-sheet" data-art="stickers">
      <div class="kit-row kit-row-wide">${wide.repeat(4)}</div>
      <div class="kit-row kit-row-round">${round.repeat(6)}</div>
      <div class="kit-row kit-row-tiny">${tiny.repeat(10)}</div>
    </div>`;

  const sign = `<div class="kit-art kit-sign" data-art="sign">
      ${mark}
      <div class="kit-sign-name">${name}</div>
      <div class="kit-sign-lead">${tag}</div>
      ${qrBox('big')}
      <div class="kit-sign-url">${escapeHtml(short)}</div>
      <div class="kit-sign-foot">Scan for parts, documents and contacts</div>
    </div>`;

  const shelf = `<div class="kit-art kit-shelf" data-art="shelf">
      ${Array.from({length:8}, () => `<div class="kit-shelf-row">
        ${qrBox('xs')}
        <div class="kit-shelf-txt"><b>${name}</b><span>${escapeHtml(short)}</span></div>
        <div class="kit-shelf-blank">Part / bin</div>
      </div>`).join('')}
    </div>`;

  const decal = `<div class="kit-art kit-decal" data-art="decal">
      <span class="kit-accent"></span>
      ${mark}
      <div class="kit-decal-txt"><b>${name}</b><span>${escapeHtml(short)}</span></div>
      ${qrBox()}
    </div>`;

  /* id, title, size label, what it is for, markup, paper, [width in, height in, preview scale] */
  const ITEMS = [
    ['card',     'Business card back',     '3.5 × 2 in',     'Hand it over and they can pull up everything you stock.',        card,     '3.5in 2in', 3.5, 2,    0.80],
    ['decal',    'Window decal',           '6 × 2 in',       'Shop window, van door, workshop entrance.',                      decal,    '6in 2in',   6,   2,    0.62],
    ['stickers', 'Sticker sheet',          'Letter · 20 up', 'Reels, bins, toolboxes, shipping boxes, hard hats.',             stickers, 'letter',    7.8, 5.2,  0.46],
    ['shelf',    'Shelf &amp; bin labels', 'Letter · 8 up',  'Trade counter shelving and stores. Write the part in the blank.', shelf,    'letter',    7.8, 9.8,  0.30],
    ['sign',     'Counter sign',           'Letter',         'Trade show table, trade counter, noticeboard.',                  sign,     'letter',    7.8, 10.1, 0.30]
  ];

  kit.className = 'kit kit-' + KIT_STYLE;
  kit.innerHTML = `
  <div class="kit-bar">
    <span>Style</span>
    <div class="kit-toggle">
      <button type="button" data-style="light" class="${KIT_STYLE === 'light' ? 'on' : ''}">Light</button>
      <button type="button" data-style="dark" class="${KIT_STYLE === 'dark' ? 'on' : ''}">Dark</button>
    </div>
  </div>

  ${ITEMS.map(([id, title, size, why, art, page, w, h, s]) => `
    <div class="kit-item">
      <div class="kit-head">
        <div>
          <h3>${title} <span class="kit-size">${size}</span></h3>
          <p class="pf-note">${why}</p>
        </div>
        <button class="mini-btn green" data-print="${id}" data-page="${page}">Print</button>
      </div>
      <div class="kit-stage" role="button" tabindex="0" aria-label="Enlarge ${title}"
           data-zoom data-w="${w}" data-h="${h}">
        <div class="kit-scaler" style="--s:${s};--w:${w}in;--h:${h}in">${art}</div>
        <span class="kit-zoom-hint">Click to enlarge</span>
      </div>
    </div>`).join('')}

  <div class="kit-item">
    <div class="kit-head"><div><h3>Email Signature</h3>
      <p class="pf-note">Nothing to print. Paste it once and it goes out on every email you send.</p></div></div>
    <div class="kit-sig">
      <label>Plain text</label>
      <textarea id="sig-text" rows="3" readonly>${escapeHtml(co.name + (co.contact ? ', ' + co.contact : ''))}
${escapeHtml(short)}${co.phone ? '\n' + escapeHtml(co.phone) : ''}</textarea>
      <button class="mini-btn" data-copy="sig-text">Copy plain text</button>

      <label style="margin-top:14px">Formatted (Outlook, Gmail)</label>
      <div class="kit-sig-html" id="sig-html"><b>${name}</b>${co.contact ? ', ' + escapeHtml(co.contact) : ''}<br>
        <a href="${escapeHtml(url)}">${escapeHtml(short)}</a>${co.phone ? '<br>' + escapeHtml(co.phone) : ''}</div>
      <button class="mini-btn" data-copy-rich="sig-html">Copy formatted</button>
    </div>
  </div>`;

  wirePromote();
}

function wirePromote(){
  const kit = el('promo-kit');
  if(!kit || kit.__wired) return;
  kit.__wired = true;

  kit.addEventListener('keydown', e => {
    if(e.key !== 'Enter' && e.key !== ' ') return;
    const stage = e.target.closest('[data-zoom]');
    if(stage){ e.preventDefault(); zoomArt(stage); }
  });

  kit.addEventListener('click', async e => {
    const styleBtn = e.target.closest('[data-style]');
    const printBtn = e.target.closest('[data-print]');
    const copyBtn  = e.target.closest('[data-copy]');
    const richBtn  = e.target.closest('[data-copy-rich]');

    if(styleBtn){ KIT_STYLE = styleBtn.dataset.style; renderPromote(); return; }   // the delegated listener survives innerHTML, never re-bind it
    if(printBtn){ printArt(printBtn.dataset.print, printBtn.dataset.page); return; }

    const stage = e.target.closest('[data-zoom]');
    if(stage){ zoomArt(stage); return; }

    if(copyBtn){
      const ta = el(copyBtn.dataset.copy);
      try{ await navigator.clipboard.writeText(ta.value); copyBtn.textContent = 'Copied'; }
      catch(err){ ta.select(); copyBtn.textContent = 'Press Ctrl+C'; }
      setTimeout(() => { copyBtn.textContent = 'Copy plain text'; }, 2200);
    }

    if(richBtn){
      const box = el(richBtn.dataset.copyRich);
      try{
        await navigator.clipboard.write([new ClipboardItem({
          'text/html':  new Blob([box.innerHTML], { type: 'text/html' }),
          'text/plain': new Blob([box.innerText],  { type: 'text/plain' })
        })]);
        richBtn.textContent = 'Copied';
      }catch(err){
        const r = document.createRange(); r.selectNodeContents(box);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        richBtn.textContent = 'Press Ctrl+C';
      }
      setTimeout(() => { richBtn.textContent = 'Copy formatted'; }, 2200);
    }
  });
}

/* Click a preview to see it big. The artwork is cloned and re-scaled to fit the
   window, so it stays crisp, it is live markup, not an image. */
function zoomArt(stage){
  const art = stage.querySelector('.kit-art');
  if(!art) return;
  const w = parseFloat(stage.dataset.w), h = parseFloat(stage.dataset.h);
  const fit = Math.min((window.innerWidth - 120) / (w * 96),
                       (window.innerHeight - 150) / (h * 96));
  const s = Math.max(0.2, Math.min(fit, 2));

  const box = document.createElement('div');
  box.className = 'kit-lb' + (el('promo-kit').classList.contains('kit-dark') ? ' kit-dark' : '');
  box.innerHTML = `<button class="kit-lb-x" aria-label="Close">×</button>
    <div class="kit-scaler" style="--s:${s};--w:${w}in;--h:${h}in"></div>
    <p class="kit-lb-note">${w} × ${h} in at full size · click anywhere or press Esc to close</p>`;
  box.querySelector('.kit-scaler').appendChild(art.cloneNode(true));

  const close = () => {
    box.remove();
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = '';
  };
  const onKey = ev => { if(ev.key === 'Escape') close(); };

  box.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(box);
  box.querySelector('.kit-lb-x').focus();
}

/* Print exactly one piece at its own paper size. @page cannot be switched with
   a class, so the rule is injected for the duration of the print. */
function printArt(kind, page){
  const art = document.querySelector(`[data-art="${kind}"]`);
  if(!art) return;
  document.querySelectorAll('.kit-art').forEach(a => a.classList.remove('kit-art-active'));
  art.classList.add('kit-art-active');

  const style = document.createElement('style');
  style.textContent = `@page { size: ${page}; margin: ${page.includes('letter') ? '0.35in' : '0'}; }`;
  document.head.appendChild(style);
  document.body.setAttribute('data-printing', kind);

  const cleanup = () => {
    document.body.removeAttribute('data-printing');
    art.classList.remove('kit-art-active');
    style.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(() => { if(document.body.hasAttribute('data-printing')) cleanup(); }, 1000);
}

/* ---------- reviews ---------- */
