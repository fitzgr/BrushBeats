// Dev-only Google OAuth code exchange and encrypted refresh-token storage.
// Never log requests, Google responses, or auth credentials.
const HOST = "dev.brushbeats.ca";
const SCOPE = "https://www.googleapis.com/auth/calendar.events.owned.readonly";
const COOKIE = "__Host-bb-calendar";
// Match the longer-lived device connection to Google's refresh-token inactivity window.
const TTL = 60 * 60 * 24 * 180;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = value => Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
const json = (value, status = 200, cookie) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(cookie ? { "Set-Cookie": cookie } : {}) }
});
const cookieValue = request => request.headers.get("Cookie")?.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
const cookieHeader = (id, age = TTL) => COOKIE + "=" + id + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" + age;
const hash = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))), b => b.toString(16).padStart(2, "0")).join("");
async function encrypt(value, secret, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(key) }, secret, encoder.encode(value));
  return b64(iv) + "." + b64(new Uint8Array(cipher));
}
async function decrypt(value, secret, key) {
  const [iv, ciphertext] = value.split(".");
  return decoder.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: encoder.encode(key) }, secret, unb64(ciphertext)));
}
async function requestToken(env, fields) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...fields, client_id: env.VITE_GOOGLE_CALENDAR_CLIENT_ID, client_secret: env.GOOGLE_CALENDAR_CLIENT_SECRET })
  });
  return { ok: response.ok, data: await response.json() };
}
const permitted = scope => typeof scope === "string" && scope.split(" ").includes(SCOPE) && scope.split(" ").every(s => s === SCOPE);
function grant(data) {
  const duration = Number(data.expires_in);
  if (!data.access_token || !Number.isFinite(duration) || duration <= 0) throw new Error("Invalid grant");
  return { token: data.access_token, expiresAt: Date.now() + duration * 1000, persistent: true };
}

export async function onRequest({ request, env, params }) {
  const url = new URL(request.url);
  if (url.hostname !== HOST || url.protocol !== "https:") return json({ error: "unavailable" }, 404);
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin ||
      request.headers.get("X-Requested-With") !== "BrushBeats") return json({ error: "forbidden" }, 403);
  const configured = Boolean(env.CALENDAR_CONNECTIONS && env.GOOGLE_CALENDAR_CLIENT_SECRET &&
    env.VITE_GOOGLE_CALENDAR_CLIENT_ID && /^[0-9a-f]{64}$/i.test(env.CALENDAR_TOKEN_KEY || ""));
  if (params.action === "status") return json({ configured });
  if (!configured) return json({ error: "unavailable" }, 503);
  try {
    const body = await request.json();
    await env.CALENDAR_CONNECTIONS.prepare("DELETE FROM calendar_connections WHERE expires_at <= ?").bind(Date.now()).run();
    const id = cookieValue(request);
    const validId = /^[0-9a-f]{64}$/.test(id || "");
    if (params.action === "forget-device") {
      if (validId) {
        const prefix = (await hash(id)) + ":";
        await env.CALENDAR_CONNECTIONS.prepare("DELETE FROM calendar_connections WHERE substr(session_key, 1, 65) = ?").bind(prefix).run();
      }
      return json({ ok: true }, 200, cookieHeader("", 0));
    }
    if (typeof body.profile !== "string" || body.profile.length > 200 || !body.profile) return json({ error: "invalid_profile" }, 400);
    const device = validId ? id : random();
    const key = (await hash(device)) + ":" + (await hash(body.profile));
    if (params.action === "forget") {
      if (validId) await env.CALENDAR_CONNECTIONS.prepare("DELETE FROM calendar_connections WHERE session_key = ?").bind(key).run();
      return json({ ok: true });
    }
    const secret = await crypto.subtle.importKey("raw", Uint8Array.from(env.CALENDAR_TOKEN_KEY.match(/../g), byte => parseInt(byte, 16)), "AES-GCM", false, ["encrypt", "decrypt"]);
    if (params.action === "connect") {
      if (typeof body.code !== "string" || !body.code || body.code.length > 4096) return json({ error: "invalid_code" }, 400);
      const { ok, data } = await requestToken(env, { code: body.code, grant_type: "authorization_code", redirect_uri: url.origin });
      if (!ok || !permitted(data.scope) || !data.refresh_token) return json({ error: "consent_required" }, 401);
      const access = grant(data);
      await env.CALENDAR_CONNECTIONS.prepare("INSERT INTO calendar_connections (session_key, encrypted, expires_at) VALUES (?, ?, ?) ON CONFLICT(session_key) DO UPDATE SET encrypted = excluded.encrypted, expires_at = excluded.expires_at")
        .bind(key, await encrypt(data.refresh_token, secret, key), Date.now() + TTL * 1000).run();
      return json(access, 200, cookieHeader(device));
    }
    if (params.action === "renew") {
      if (!validId) return json({ error: "not_connected" }, 404);
      const row = await env.CALENDAR_CONNECTIONS.prepare("SELECT encrypted FROM calendar_connections WHERE session_key = ? AND expires_at > ?").bind(key, Date.now()).first();
      const encrypted = row?.encrypted;
      if (!encrypted) return json({ error: "not_connected" }, 404);
      const refresh = await decrypt(encrypted, secret, key);
      const { ok, data } = await requestToken(env, { refresh_token: refresh, grant_type: "refresh_token" });
      if (!ok) {
        if (data.error === "invalid_grant") {
          const removed = await env.CALENDAR_CONNECTIONS.prepare("DELETE FROM calendar_connections WHERE session_key = ? AND encrypted = ?").bind(key, encrypted).run();
          if (!removed.meta?.changes) return json({ error: "unavailable" }, 503);
          return json({ error: "reconnect" }, 401);
        }
        return json({ error: "unavailable" }, 503);
      }
      if (data.scope && !permitted(data.scope)) return json({ error: "reconnect" }, 401);
      const access = grant(data);
      const updated = await env.CALENDAR_CONNECTIONS.prepare("UPDATE calendar_connections SET encrypted = ?, expires_at = ? WHERE session_key = ? AND encrypted = ?")
        .bind(await encrypt(data.refresh_token || refresh, secret, key), Date.now() + TTL * 1000, key, encrypted).run();
      // Another tab or a disconnect may have updated the row. Let the browser retry;
      // never mistake a concurrent update for a revoked Google grant.
      if (!updated.meta?.changes) return json({ error: "unavailable" }, 503);
      return json(access, 200, cookieHeader(device));
    }
    return json({ error: "not_found" }, 404);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
