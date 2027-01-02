import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/*  Circuits.com: sign-in / reset by username, WITHOUT exposing the email.

    Deployed as the `auth` edge function (Supabase project circuits-com). This
    copy is the record; deploy it with the Supabase MCP or CLI after editing.

    Replaces the public email_for_login RPC, which returned an account's email
    to anyone who knew a handle (a harvesting oracle). Here the handle->email
    resolution happens server-side with the service role and the address is
    never returned to the browser: for sign-in we perform the password grant
    here and hand back only the session tokens; for reset we trigger the
    recovery email here and always answer generically.

    verify_jwt is OFF on purpose: someone signing in has no token yet. The
    address is never taken from the request body as a destination, so this is
    not a relay. Failures are deliberately indistinguishable from a wrong
    password so the endpoint cannot be used to discover which usernames exist.

    v3 (2026-09-14): the page's Turnstile token (captchaToken) is forwarded
    to GoTrue as gotrue_meta_security.captcha_token, so username sign-in and
    username reset keep working once CAPTCHA is switched on in the Auth
    dashboard. Without a token the body is exactly what it was. */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SITE = "https://circuits.com";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const INVALID = { error: { message: "Invalid login credentials" } };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

/* handle -> account email, service role. A person's handle resolves through
   profiles; a company's handle through the durable company_users link first
   (v2, 2026-09-02: it used to depend on a keyword listing still existing, so
   removing a company's last listing locked its owner out), then the listing. */
async function resolveEmail(db: any, identifier: string): Promise<string | null> {
  const id = (identifier ?? "").trim();
  if (!id) return null;
  if (id.includes("@")) return id.toLowerCase();
  const { data: p } = await db.from("profiles").select("email").ilike("handle", id).limit(1).maybeSingle();
  if (p?.email) return String(p.email).toLowerCase();
  const { data: owner } = await db.rpc("company_owner_email", { p_handle: id });
  if (owner) return String(owner).toLowerCase();
  const { data: c } = await db.from("companies").select("slug").ilike("handle", id).maybeSingle();
  if (c?.slug) {
    const { data: a } = await db.from("applications")
      .select("owner_email").eq("company_slug", c.slug).not("owner_email", "is", null).limit(1).maybeSingle();
    if (a?.owner_email) return String(a.owner_email).toLowerCase();
  }
  return null;
}

/* the CAPTCHA token, in the shape GoTrue reads it; nothing when the page sent none */
function security(payload: Record<string, unknown>): Record<string, unknown> {
  const t = typeof payload.captchaToken === "string" ? payload.captchaToken.trim() : "";
  return t ? { gotrue_meta_security: { captcha_token: t } } : {};
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let payload: Record<string, unknown>;
  try { payload = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }

  const action = String(payload.action ?? "");
  const identifier = String(payload.identifier ?? "");
  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const email = await resolveEmail(db, identifier);

  /* ---------- sign in ---------- */
  if (action === "signin") {
    const password = String(payload.password ?? "");
    if (!email || !password) return json(INVALID, 400);
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SERVICE_KEY },
      body: JSON.stringify({ email, password, ...security(payload) })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.access_token) {
      return json({ session: { access_token: data.access_token, refresh_token: data.refresh_token } });
    }
    /* Pass through only the shape the client branches on (unconfirmed vs bad
       credentials vs a missing CAPTCHA); never the email or anything that
       confirms the account. */
    const code = String(data?.error_code ?? data?.error ?? "");
    const text = String(data?.msg ?? data?.error_description ?? "");
    const msg = /not.?confirm/i.test(code) || /not confirmed/i.test(text) ? "Email not confirmed"
      : /captcha/i.test(code + " " + text) ? "captcha verification process failed"
      : "Invalid login credentials";
    return json({ error: { message: msg } }, 200);
  }

  /* ---------- password reset ---------- */
  if (action === "reset") {
    if (email) {
      await fetch(`${SUPABASE_URL}/auth/v1/recover?redirect_to=${encodeURIComponent(SITE + "/reset")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: SERVICE_KEY },
        body: JSON.stringify({ email, ...security(payload) })
      }).catch(() => {});
    }
    /* Always the same answer: existence of the account stays hidden. */
    return json({ ok: true });
  }

  /* ---------- staff: a new sign-in email for an account (v5, 2026-10-30) ----------
     Manage Accounts in the admin console. Only a signed-in staff member (the
     same staff table is_staff() reads) may call it; the account is named by
     its id, and its owner is told on the site and by email. A confirmed
     account stays confirmed; an unconfirmed one stays unconfirmed, and the
     console then resends the confirmation to the new address. */
  if (action === "admin_set_email") {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await db.auth.getUser(token);
    const caller = String(who?.user?.email ?? "").toLowerCase();
    if (!caller) return json({ error: "Sign in first." }, 401);
    const { data: st } = await db.from("staff").select("email").ilike("email", caller).maybeSingle();
    if (!st) return json({ error: "Staff only." }, 403);
    const uid = String(payload.user_id ?? "");
    const next = String(payload.email ?? "").trim().toLowerCase();
    if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ error: "No such account." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(next)) return json({ error: "That is not an email address." }, 400);
    const { data: before } = await db.auth.admin.getUserById(uid);
    if (!before?.user) return json({ error: "No such account." }, 404);
    const prev = String(before.user.email ?? "").toLowerCase();
    const confirmed = !!before.user.email_confirmed_at;
    if (prev === next) return json({ ok: true, email: next, confirmed });
    const { error } = await db.auth.admin.updateUserById(uid, { email: next, email_confirm: confirmed });
    if (error) {
      return json({ error: /already|exists|registered/i.test(error.message) ? "Another account already signs in with that email." : error.message }, 400);
    }
    await db.from("profiles").update({ email: next }).eq("user_id", uid);
    /* the listings this account owns are addressed to its sign-in email */
    const { data: pages } = await db.from("company_users").select("company_slug").eq("user_id", uid);
    const slugs = (pages ?? []).map((p: { company_slug: string }) => p.company_slug);
    if (prev && slugs.length) await db.from("applications").update({ owner_email: next }).in("company_slug", slugs).eq("owner_email", prev);
    await db.from("security_log").insert({ actor: caller, action: "admin_set_email", target: uid, detail: { from: prev, to: next } });
    await db.rpc("notify_user", {
      p_user: uid,
      p_subject: "Your sign-in email was changed",
      p_body: `Circuits.com changed the email you sign in with from ${prev || "none"} to ${next}. Your password and your circuits.com address are unchanged. If you did not ask for this, reply through the Contact page.`,
      p_link: "/portal#account"
    });
    return json({ ok: true, email: next, confirmed });
  }

  /* ---------- staff: add an account (v5, 2026-12-21) ----------
     Staff only. Supabase sends the person an invite; they set their own
     password from it, so no password passes through staff. profile_on_signup
     makes the profile from the handle; the account is marked "made by staff"
     in record_origin. */
  if (action === "admin_create_account") {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await db.auth.getUser(token);
    const caller = String(who?.user?.email ?? "").toLowerCase();
    if (!caller) return json({ error: "Sign in first." }, 401);
    const { data: st } = await db.from("staff").select("email").ilike("email", caller).maybeSingle();
    if (!st) return json({ error: "Staff only." }, 403);
    const mail = String(payload.email ?? "").trim().toLowerCase();
    const handle = String(payload.handle ?? "").trim().toLowerCase();
    const name = String(payload.display_name ?? "").trim().slice(0, 80);
    const type = payload.account_type === "company" ? "company" : "individual";
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(mail)) return json({ error: "That is not an email address." }, 400);
    if (!/^[a-z0-9]([a-z0-9_-]*[a-z0-9])?$/.test(handle) || handle.length < 3 || handle.length > 32 || /--|__|_-|-_/.test(handle))
      return json({ error: "Use 3 to 32 letters, numbers, dashes or underscores for the address." }, 400);
    const [{ data: p1 }, { data: c1 }] = await Promise.all([
      db.from("profiles").select("user_id").ilike("handle", handle).maybeSingle(),
      db.from("companies").select("slug").ilike("handle", handle).maybeSingle()
    ]);
    if (p1 || c1) return json({ error: "circuits.com/" + handle + " is taken." }, 400);
    /* defer (v8, 2026-12-30, Upload many): make the account with no email and
       queue its invite; the database spaces the invites out (queue_invite) and
       the notify function sends each one when it is due (invite_due) */
    const defer = payload.defer === true;
    const { data, error } = defer
      ? await db.auth.admin.createUser({ email: mail, email_confirm: false, user_metadata: { handle, display_name: name, account_type: type } })
      : await db.auth.admin.inviteUserByEmail(mail, {
          redirectTo: SITE + "/portal",
          data: { handle, display_name: name, account_type: type }
        });
    if (error || !data?.user) {
      const m = String(error?.message ?? "");
      return json({ error: /already|exists|registered/i.test(m) ? "An account already signs in with that email." : /reserved/i.test(m) ? "That address is reserved for a page of the site." : m || "The account was not made." }, 400);
    }
    await db.from("record_origin").upsert({ kind: "account", ref: data.user.id, origin: "manual", note: "Added in Admin", set_by: caller });
    /* scored again now it is marked staff-made, so "skipped the form" does not count */
    await db.rpc("rescore_account", { p_user: data.user.id });
    let invite_at: string | null = null;
    if (defer) { const { data: t } = await db.rpc("queue_invite", { p_user: data.user.id }); invite_at = t ?? null; }
    await db.from("security_log").insert({ actor: caller, action: "admin_create_account", target: data.user.id, detail: { email: mail, handle, invite_at } });
    return json({ ok: true, user_id: data.user.id, handle, invite_at });
  }

  /* ---------- an imported account's invite, when it is due (v8, 2026-12-30) ----------
     Called by the database every minute (send_due_invites) for invite_queue
     rows whose time has come; nothing else can make it send. The recipient is
     the account's own email, read by its id. The link is a one-time password
     link to /reset (it also confirms the email). If Resend answers 429 (too
     many), invite_backoff() makes this invite and the ones behind it wait ten
     minutes, and it goes again then, until it gets through. */
  if (action === "invite_due") {
    const uid = String(payload.user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ error: "user_id required" }, 400);
    const now = new Date().toISOString();
    const { data: rows } = await db.from("invite_queue").update({ sent_at: now })
      .eq("user_id", uid).is("sent_at", null).lte("send_after", now).select("user_id");
    if (!rows?.length) return json({ ok: false, error: "nothing_to_send" });
    const { data: u } = await db.auth.admin.getUserById(uid);
    const to = String(u?.user?.email ?? "").trim();
    if (!to || u?.user?.email_confirmed_at) return json({ ok: false, error: "nothing_to_send" });
    const meta = (u?.user?.user_metadata ?? {}) as Record<string, unknown>;
    const handle = esc(String(meta.handle ?? "").slice(0, 40)), name = esc(String(meta.display_name ?? "").slice(0, 80) || "your company");
    const { data: made, error } = await db.auth.admin.generateLink({ type: "recovery", email: to, options: { redirectTo: SITE + "/reset" } });
    const link = made?.properties?.action_link;
    if (error || !link) { await db.rpc("invite_backoff", { p_user: uid }); return json({ ok: false, error: "no_link" }); }
    const html = `<!doctype html><html><body style="margin:0;background:#f7f8fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1a1a">
  <div style="max-width:560px;margin:0 auto;padding:28px 20px"><div style="background:#fff;border:1px solid #e3e5e8;border-radius:14px;padding:26px">
  <p style="margin:0 0 4px;font-size:.78rem;letter-spacing:.14em;text-transform:uppercase;color:#5f9b00;font-weight:700">Welcome to Circuits.com</p>
  <h1 style="margin:0 0 12px;font-size:1.25rem">We set up a page for ${name}</h1>
  <p style="margin:0 0 12px;font-size:.95rem;line-height:1.55">Circuits.com made your page at <b>circuits.com/${handle}</b>, so buyers searching the Directory can find you. Choose a password to sign in, check your details and add keywords.</p>
  <p style="margin:14px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#76c000;color:#0f0f0f;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:9px">Choose My Password</a></p>
  <p style="margin:18px 0 0;font-size:.82rem;color:#5f6368">The button works once. If it has expired, use Forgot password at circuits.com/portal with this email address. If this page is not yours, ignore this email.</p>
  </div><p style="text-align:center;font-size:.75rem;color:#5f6368;margin:18px 0 0">Sent by Circuits.com</p></div></body></html>`;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY") ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: Deno.env.get("NOTIFY_FROM") ?? "Circuits.com <notifications@circuits.com>", to: [to],
        subject: `Your page on Circuits.com is ready: circuits.com/${String(meta.handle ?? "")}`, html })
    });
    if (res.status === 429 || res.status >= 500) { await db.rpc("invite_backoff", { p_user: uid }); return json({ ok: false, error: "rate_limited_retrying" }); }
    if (!res.ok) console.error("invite mail failed", res.status, await res.text());
    return json({ ok: res.ok });
  }

  /* ---------- staff: send an account its password-reset email (2026-12-21) ----------
     Manage Accounts, Login. Staff name the account by id; the address comes
     from Auth, never from the request. The service role sends it, so a
     CAPTCHA on the public form does not stop it. */
  if (action === "admin_send_reset") {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await db.auth.getUser(token);
    const caller = String(who?.user?.email ?? "").toLowerCase();
    if (!caller) return json({ error: "Sign in first." }, 401);
    const { data: st } = await db.from("staff").select("email").ilike("email", caller).maybeSingle();
    if (!st) return json({ error: "Staff only." }, 403);
    const uid = String(payload.user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ error: "No such account." }, 400);
    const { data: u } = await db.auth.admin.getUserById(uid);
    const to = String(u?.user?.email ?? "").toLowerCase();
    if (!to) return json({ error: "No such account." }, 404);
    const res = await fetch(`${SUPABASE_URL}/auth/v1/recover?redirect_to=${encodeURIComponent(SITE + "/reset")}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY },
      body: JSON.stringify({ email: to })
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      return json({ error: String(d?.msg ?? d?.error_description ?? "The email did not go out. Try again in a minute.") }, 400);
    }
    await db.from("security_log").insert({ actor: caller, action: "admin_send_reset", target: uid, detail: { email: to } });
    return json({ ok: true, email: to });
  }

  return json({ error: "unknown action" }, 400);
});
