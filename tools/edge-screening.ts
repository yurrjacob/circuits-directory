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

    verify_jwt is off: it takes no input and only refreshes public lists, and
    it refuses to run again within 6 hours of the last load. */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CSL_URL = "https://data.trade.gov/downloadable_consolidated_screening_list/v1/consolidated.csv";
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

Deno.serve(async () => {
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: last } = await db.from("restricted_names").select("loaded_at").order("loaded_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.loaded_at).getTime() < 6 * 3600e3) {
    return Response.json({ skipped: "loaded within the last 6 hours" });
  }
  const out: Record<string, unknown> = {};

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
