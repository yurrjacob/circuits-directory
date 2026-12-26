import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/*  Circuits.com: nightly screening lists (Jacob, 2026-12-21).

    Deployed as the `screening-sync` edge function (project circuits-com);
    this copy is the record. pg_cron calls it once a night (tools/bot-jail.sql).

    1. The U.S. Consolidated Screening List from trade.gov: every entity (not
       individuals: company names are what we screen) and each alias, into
       restricted_names in batches; finish_restricted_load() then swaps the
       new list in and keeps the old one if the new one looks truncated.
    2. The public disposable-email-domains blocklist, added to email_domains.
    3. A country for each sign-in IP not yet placed, for the Admin account map
       (tools/account-map.sql). Matched here against the public CC0
       IP-to-country table, so no IP leaves for an outside lookup service.
       Runs on every call, before the 6-hour guard; it is a no-op when every
       IP already has a country.
    4. Whether each company website loads (V.6 collection rule; SAFETY.md),
       for site_checks and the safety score. Also before the 6-hour guard;
       a site checked in the last 20 hours is skipped. A site counts as down
       only after two failed nights (save_site_checks). The probe looks like
       a browser, waits 20 seconds and also tries www., because many company
       sites drop data-centre requests that a person's browser gets through
       (Jacob, 2026-12-26, eastendassemblies.com loaded fine for him).
    5. Whether each company email domain can receive mail at all (Jacob,
       2026-12-26): an MX record, or failing that an address record, looked
       up over DNS-over-HTTPS. Only the domain is looked up, never the
       mailbox. A domain with neither on two nights running is flagged to
       staff (save_email_checks) and named in the safety reasons.

    verify_jwt is off: it takes no input and only refreshes public lists, and
    it refuses to run again within 6 hours of the last load. */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CSL_URL = "https://data.trade.gov/downloadable_consolidated_screening_list/v1/consolidated.csv";
const IP_TABLE = (v: 4 | 6) => `https://cdn.jsdelivr.net/npm/@ip-location-db/geo-whois-asn-country/geo-whois-asn-country-ipv${v}-num.csv`;
const DOH = (name: string, type: string) => `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`;
const BROWSER = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" };
const DISPOSABLE_URL = "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";

/* RFC 4180, streamed: quoted fields may hold commas, quotes ("") and
   newlines. The full list is tens of MB, more than a worker may hold, so it
   is parsed chunk by chunk and loaded in batches (2026-12-21). */
async function* csvRows(body: ReadableStream<Uint8Array>): AsyncGenerator<string[]> {
  let row: string[] = [], f = "", q = false, cr = false, qq = false;   // qq: a quote inside quotes, its pair not seen yet
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk.charCodeAt(i);
      if (cr) { cr = false; if (c === 10) { start = i + 1; continue; } }
      if (qq) { qq = false; if (c === 34) { f += '"'; start = i + 1; continue; } q = false; }
      if (q) {
        if (c === 34) { f += chunk.slice(start, i); qq = true; start = i + 1; }
      } else if (c === 34) { f += chunk.slice(start, i); q = true; start = i + 1; }
      else if (c === 44 || c === 10 || c === 13) {
        row.push(f + chunk.slice(start, i)); f = ""; start = i + 1;
        if (c !== 44) { yield row; row = []; cr = c === 13; }
      }
    }
    f += chunk.slice(start);
  }
  if (f || row.length) { row.push(f); yield row; }
}

/* An IP as a number: v4 fits a JS number, v6 needs BigInt. "::ffff:1.2.3.4"
   is a v4 address. Returns null for anything else. */
function ipNum(ip: string): { v: 4 | 6; n: bigint } | null {
  const m4 = ip.match(/^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i);
  if (m4) return { v: 4, n: BigInt(m4.slice(1).reduce((a, x) => a * 256 + +x, 0)) };
  if (!ip.includes(":")) return null;
  const [h, t = ""] = ip.split("::");
  const head = h ? h.split(":") : [], tail = t ? t.split(":") : [];
  const parts = ip.includes("::") ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  if (parts.length !== 8) return null;
  return { v: 6, n: parts.reduce((a, x) => (a << 16n) + BigInt(parseInt(x || "0", 16)), 0n) };
}

/* The table is sorted by range start, and so are our IPs: one pass, each IP
   placed when the range that holds it goes by. Stops reading once all are placed. */
async function locate(v: 4 | 6, ips: { ip: string; n: bigint }[], found: Map<string, string>) {
  if (!ips.length) return;
  ips.sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
  const res = await fetch(IP_TABLE(v));
  if (!res.ok || !res.body) throw new Error("ip table v" + v + " " + res.status);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "", i = 0;
  try {
    while (i < ips.length) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      const lines = buf.split("\n"); buf = lines.pop()!;
      for (const line of lines) {
        const [a, b, cc] = line.split(",");
        if (!cc) continue;
        const lo = BigInt(a), hi = BigInt(b);
        while (i < ips.length && ips[i].n < lo) i++;
        while (i < ips.length && ips[i].n <= hi) found.set(ips[i++].ip, cc.trim());
        if (i >= ips.length) break;
      }
    }
  } finally { reader.cancel().catch(() => {}); }
}

Deno.serve(async () => {
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const ipOut: Record<string, unknown> = {};
  try {
    const { data: pending, error } = await db.rpc("ips_to_locate");
    if (error) throw error;
    const list = ((pending as string[]) || []).map(ip => ({ ip, k: ipNum(ip) }));
    const found = new Map<string, string>();
    for (const v of [4, 6] as const) {
      await locate(v, list.filter(x => x.k?.v === v).map(x => ({ ip: x.ip, n: x.k!.n })), found);
    }
    if (list.length) {
      // an IP the table has no range for is saved without a country, so it is not looked up every night
      const { data, error: e2 } = await db.rpc("save_ip_geo", { p_rows: list.map(x => ({ ip: x.ip, country: found.get(x.ip) || null })) });
      if (e2) throw e2;
      ipOut.ips_located = found.size; ipOut.ips_saved = data;
    }
  } catch (e) { ipOut.ip_error = String((e as Error).message || e); }

  try {
    const { data: hosts, error } = await db.rpc("sites_to_check");
    if (error) throw error;
    const list = ((hosts as string[]) || []).slice(0, 200);
    const probe = async (host: string) => {
      const www = host.startsWith("www.") ? [] : [`https://www.${host}/`];
      for (const url of [`https://${host}/`, ...www, `http://${host}/`]) {
        try {
          const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20000), headers: BROWSER });
          r.body?.cancel().catch(() => {});
          // a site that answers at all is up, even if it turns robots away
          return { host, ok: r.status < 400 || [401, 403, 405, 429].includes(r.status), status: r.status };
        } catch { /* try plain http, then give up */ }
      }
      return { host, ok: false, status: null };
    };
    const rows: { host: string; ok: boolean; status: number | null }[] = [];
    for (let i = 0; i < list.length; i += 10) rows.push(...await Promise.all(list.slice(i, i + 10).map(probe)));
    if (rows.length) {
      const { data, error: e2 } = await db.rpc("save_site_checks", { p_rows: rows });
      if (e2) throw e2;
      ipOut.sites_checked = data; ipOut.sites_failing = rows.filter(r => !r.ok).map(r => r.host);
    }
  } catch (e) { ipOut.site_error = String((e as Error).message || e); }

  try {
    const { data: doms, error } = await db.rpc("emails_to_check");
    if (error) throw error;
    const list = ((doms as string[]) || []).slice(0, 300);
    // Status 0 is an answer; 3 (NXDOMAIN) means the domain does not exist. Anything else is
    // a lookup that failed, which is not saved, so a bad night cannot flag anyone.
    const ask = async (name: string, type: string) => {
      const r = await fetch(DOH(name, type), { signal: AbortSignal.timeout(10000), headers: { accept: "application/dns-json" } });
      if (!r.ok) throw new Error("doh " + r.status);
      const j = await r.json();
      if (j.Status !== 0 && j.Status !== 3) throw new Error("dns status " + j.Status);
      return (j.Answer || []).length > 0;
    };
    const check = async (domain: string) => {
      try {
        const mx = await ask(domain, "MX");
        const ok = mx || await ask(domain, "A");
        return { domain, ok, mx };
      } catch { return null; }
    };
    const rows: { domain: string; ok: boolean; mx: boolean }[] = [];
    for (let i = 0; i < list.length; i += 10) rows.push(...(await Promise.all(list.slice(i, i + 10).map(check))).filter(Boolean) as typeof rows);
    if (rows.length) {
      const { data, error: e2 } = await db.rpc("save_email_checks", { p_rows: rows });
      if (e2) throw e2;
      ipOut.emails_checked = data; ipOut.emails_failing = rows.filter(r => !r.ok).map(r => r.domain);
    }
  } catch (e) { ipOut.email_error = String((e as Error).message || e); }

  const { data: last } = await db.from("restricted_names").select("loaded_at").order("loaded_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.loaded_at).getTime() < 6 * 3600e3) {
    return Response.json({ ...ipOut, skipped: "lists loaded within the last 6 hours" });
  }
  const out: Record<string, unknown> = { ...ipOut };

  try {
    const res = await fetch(CSL_URL);
    if (!res.ok || !res.body) throw new Error("screening list " + res.status);
    const run = new Date().toISOString();
    let head: string[] | null = null, idx: number[] = [], batch: unknown[] = [], loaded = 0;
    const flush = async () => {
      if (!batch.length) return;
      const { data, error } = await db.rpc("load_restricted_names", { p_rows: batch, p_run: run });
      if (error) throw error;
      loaded += data as number; batch = [];
    };
    for await (const r of csvRows(res.body)) {
      if (!head) {
        head = r.map(h => h.trim().replace(/^\uFEFF/, ""));
        idx = ["_id", "source", "type", "name", "alt_names", "addresses"].map(n => head!.indexOf(n));
        if (idx[3] < 0 || idx[1] < 0) throw new Error("unexpected columns: " + head.join("|"));
        continue;
      }
      const [iId, iSrc, iType, iName, iAlt, iAddr] = idx;
      if (!r[iName] || (iType >= 0 && /individual/i.test(r[iType] || ""))) continue;
      const countries = iAddr >= 0 ? [...new Set((r[iAddr] || "").split(";").map(a => a.split(",").pop()!.trim()).filter(Boolean))].join(", ") : "";
      const id = (iId >= 0 && r[iId]) || r[iName];
      for (const nm of [r[iName], ...(iAlt >= 0 ? (r[iAlt] || "").split(";") : [])]) {
        if (nm && nm.trim()) batch.push({ id, source: r[iSrc], name: nm.trim(), countries });
      }
      if (batch.length >= 2000) await flush();
    }
    await flush();
    const { data, error } = await db.rpc("finish_restricted_load", { p_run: run });
    if (error) throw error;
    out.restricted_names = data ?? loaded;
  } catch (e) { out.restricted_error = String((e as Error).message || e); }

  try {
    const res = await fetch(DISPOSABLE_URL);
    if (!res.ok) throw new Error("disposable list " + res.status);
    const domains = (await res.text()).split("\n").map(s => s.trim().toLowerCase()).filter(s => s && !s.startsWith("#"));
    const { data, error } = await db.rpc("load_disposable_domains", { p_domains: domains });
    if (error) throw error;
    out.disposable_added = data;
  } catch (e) { out.disposable_error = String((e as Error).message || e); }

  return Response.json(out);
});
