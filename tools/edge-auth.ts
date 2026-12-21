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
    const { data, error } = await db.auth.admin.inviteUserByEmail(mail, {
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
    await db.from("security_log").insert({ actor: caller, action: "admin_create_account", target: data.user.id, detail: { email: mail, handle } });
    return json({ ok: true, user_id: data.user.id, handle });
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
