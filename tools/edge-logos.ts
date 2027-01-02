import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

/*  Circuits.com: logo finder (Jacob, 2027-01-02).

    Deployed as the `logo-finder` edge function; this copy is the record.
    For each live company with a website and no logo (logos_to_find), it
    opens the homepage and looks for the logo the way most sites mark it:

      1. the logo named in the page's structured data (JSON-LD "logo")
      2. an <img> whose class, id, alt or file name says logo (header first)
      3. an inline <svg> marked logo
      4. the apple-touch-icon
      5. the og:image social picture
      6. the largest icon link

    It then downloads the best candidate to check it is a real image and
    reads its size. Results, with the file itself (base64, b64), go to
    logo_candidates only; no profile changes here. Staff look at every
    file, and the approved ones are saved as PNG under assets/logos/ and
    set on the company and its listing rows (tools/logo-finder.sql).

    Body: { offset, limit } (limit at most 50). verify_jwt is off like
    screening-sync: it takes no secrets, reads public pages and writes only
    the staff-only results table. */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BROWSER = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" };

type Cand = { method: string; url: string; score: number };
const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[2] ?? m[3] ?? m[4] ?? "").trim() : "";
};
const abs = (u: string, base: string) => { try { return new URL(u.replace(/&amp;/g, "&"), base).href; } catch { return ""; } };

function candidates(html: string, base: string): Cand[] {
  const out: Cand[] = [];
  const add = (method: string, u: string, score: number) => { const a = abs(u, base); if (a && /^https?:/.test(a)) out.push({ method, url: a, score }); };
  // 1. JSON-LD logo
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (o: unknown): void => {
        if (!o || typeof o !== "object") return;
        for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
          if (k === "logo") { const u = typeof v === "string" ? v : (v as { url?: string })?.url; if (u) add("structured-data", u, 100); }
          else if (typeof v === "object") walk(v);
        }
      };
      walk(JSON.parse(m[1]));
    } catch { /* bad JSON-LD, skip */ }
  }
  // 2. <img> marked logo; higher when early in the page or inside <header>
  const headerEnd = (() => { const i = html.search(/<\/header>/i); return i > 0 ? i : html.length * 0.3; })();
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = attr(tag, "data-src") || attr(tag, "data-lazy-src") || attr(tag, "src") || (attr(tag, "srcset").split(/\s+/)[0] || "");
    if (!src || src.startsWith("data:")) continue;
    const hay = [attr(tag, "class"), attr(tag, "id"), attr(tag, "alt"), src].join(" ").toLowerCase();
    if (!/logo/.test(hay) || /partner|client|customer|award|cert|footer|payment|social|facebook|linkedin|twitter|instagram|youtube/.test(hay)) continue;
    add("img-logo", src, (m.index! < headerEnd ? 80 : 60) + (/\.svg/i.test(src) ? 5 : 0));
  }
  // 3. inline svg marked logo (kept as markup; counted, not downloaded)
  const svg = html.match(/<svg\b[^>]*(class|id|aria-label)\s*=\s*["'][^"']*logo[^"']*["'][^>]*>[\s\S]*?<\/svg>/i);
  if (svg) out.push({ method: "inline-svg", url: svg[0], score: 55 });
  // 4-6. icons and social picture
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0], rel = attr(tag, "rel").toLowerCase(), href = attr(tag, "href");
    if (!href) continue;
    if (rel.includes("apple-touch-icon")) add("apple-touch-icon", href, 40);
    else if (/\bicon\b/.test(rel)) { const sz = parseInt(attr(tag, "sizes")) || (/\.svg/i.test(href) ? 256 : 16); add("icon", href, 10 + Math.min(sz, 256) / 16); }
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (/og:image(?!:)/i.test(attr(tag, "property") || attr(tag, "name"))) add("og-image", attr(tag, "content"), 30);
  }
  const seen = new Set<string>();
  return out.sort((a, b) => b.score - a.score).filter(c => !seen.has(c.url) && seen.add(c.url));
}

/* width and height from the file header: PNG, GIF, JPEG, WebP, ICO; SVG counts as scalable */
function dims(b: Uint8Array, mime: string): [number, number] | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return [dv.getUint32(16), dv.getUint32(20)];
    if (b[0] === 0x47 && b[1] === 0x49) return [dv.getUint16(6, true), dv.getUint16(8, true)];
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i < b.length - 9;) {
        if (b[i] !== 0xff) { i++; continue; }
        const mk = b[i + 1], len = dv.getUint16(i + 2);
        if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return [dv.getUint16(i + 7), dv.getUint16(i + 5)];
        i += 2 + len;
      }
    }
    if (b[0] === 0x52 && b[8] === 0x57) {   // RIFF....WEBP
      const k = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (k === "VP8X") return [1 + (b[24] | b[25] << 8 | b[26] << 16), 1 + (b[27] | b[28] << 8 | b[29] << 16)];
      if (k === "VP8 ") return [dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff];
      if (k === "VP8L") { const v = dv.getUint32(21, true); return [1 + (v & 0x3fff), 1 + (v >> 14 & 0x3fff)]; }
    }
    if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) {   // ICO: the largest entry
      let w = 0, h = 0;
      for (let i = 0; i < dv.getUint16(4, true); i++) { const ew = b[6 + i * 16] || 256, eh = b[7 + i * 16] || 256; if (ew > w) { w = ew; h = eh; } }
      return [w, h];
    }
  } catch { /* short file */ }
  return /svg/.test(mime) ? [0, 0] : null;
}

async function find(slug: string, website: string) {
  const row: Record<string, unknown> = { slug, website, status: "none" };
  const home = /^https?:\/\//i.test(website) ? website : "https://" + website;
  let html = "", base = home;
  try {
    const r = await fetch(home, { redirect: "follow", headers: BROWSER, signal: AbortSignal.timeout(15000) });
    base = r.url || home;
    if (!r.ok) { row.status = "site-error"; row.note = "homepage answered " + r.status; return row; }
    html = (await r.text()).slice(0, 1_500_000);
  } catch (e) { row.status = "site-error"; row.note = "homepage did not load: " + String((e as Error).message || e).slice(0, 120); return row; }
  const cands = candidates(html, base);
  if (!cands.length) { row.note = "no logo marked on the homepage"; return row; }
  const tried: string[] = [];
  for (const c of cands.slice(0, 5)) {
    if (c.method === "inline-svg") {
      const b = new TextEncoder().encode(c.url);
      Object.assign(row, { status: "good", method: c.method, url: null, mime: "image/svg+xml", bytes: b.length, b64: encodeBase64(b), note: "logo drawn inline in the page" });
      return row;
    }
    try {
      const r = await fetch(c.url, { redirect: "follow", headers: { ...BROWSER, Accept: "image/avif,image/webp,image/svg+xml,image/*,*/*;q=0.8" }, signal: AbortSignal.timeout(10000) });
      const mime = (r.headers.get("content-type") || "").split(";")[0].toLowerCase();
      const b = new Uint8Array(await r.arrayBuffer());
      if (!r.ok || b.length < 200 || !(mime.startsWith("image/") || /\.(svg|png|jpe?g|webp|gif|ico)(\?|$)/i.test(c.url))) { tried.push(c.method + " " + r.status); continue; }
      const isSvg = /svg/.test(mime) || /\.svg(\?|$)/i.test(c.url);
      const d = dims(b, isSvg ? "image/svg+xml" : mime);
      const [w, h] = d || [0, 0];
      // a logo wants some size: SVG scales; a bitmap needs 128px on its long side
      const good = isSvg || Math.max(w, h) >= 128;
      Object.assign(row, { status: good ? (c.method === "og-image" ? "check" : "good") : "small", method: c.method, url: c.url,
        mime: isSvg ? "image/svg+xml" : mime, bytes: b.length, width: w || null, height: h || null,
        note: c.method === "og-image" ? "social picture: may be a photo, not the logo" : null,
        b64: good && b.length <= 600_000 ? encodeBase64(b) : null });
      if (good) return row;
      tried.push(c.method + " small");
    } catch (e) { tried.push(c.method + " failed"); }
  }
  if (row.status === "none") row.note = "candidates did not load: " + tried.join(", ");
  return row;
}

Deno.serve(async (req) => {
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  // ponytail: temporary GET export of the found files for the staff review; removed after the logos are applied
  if (req.method === "GET") {
    const { data, error } = await db.from("logo_candidates").select("slug, status, method, mime, width, height, b64").not("b64", "is", null);
    return error ? Response.json({ error: error.message }, { status: 500 }) : Response.json(data);
  }
  const body = await req.json().catch(() => ({}));
  const { data: list, error } = await db.rpc("logos_to_find", { p_offset: body.offset ?? 0, p_limit: body.limit ?? 25 });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const rows: Record<string, unknown>[] = [];
  const todo = (list as { slug: string; website: string }[]) || [];
  for (let i = 0; i < todo.length; i += 8) rows.push(...await Promise.all(todo.slice(i, i + 8).map(c => find(c.slug, c.website))));
  if (rows.length) { const { error: e2 } = await db.rpc("save_logo_candidates", { p_rows: rows }); if (e2) return Response.json({ error: e2.message }, { status: 500 }); }
  const tally: Record<string, number> = {};
  rows.forEach(r => { tally[r.status as string] = (tally[r.status as string] || 0) + 1; });
  return Response.json({ checked: rows.length, tally });
});
