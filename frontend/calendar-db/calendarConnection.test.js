import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/api/calendar/[action].js";
const origin = "https://dev.brushbeats.ca";
const scope = "https://www.googleapis.com/auth/calendar.events.owned.readonly";
const env = { VITE_GOOGLE_CALENDAR_CLIENT_ID: "test", GOOGLE_CALENDAR_CLIENT_SECRET: "test", CALENDAR_TOKEN_KEY: "ab".repeat(32), CALENDAR_CONNECTIONS: {} };
const request = (action, body = {}, cookie, host = origin, source = host) => onRequest({
  request: new Request(host + "/api/calendar/" + action, { method: "POST", headers: {
    Origin: source, "X-Requested-With": "BrushBeats", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {})
  }, body: JSON.stringify(body) }), env, params: { action }
});
test("persistent endpoints fail closed on production, cross-origin, or missing config", async () => {
  assert.equal((await request("status", {}, undefined, "https://brushbeats.ca")).status, 404);
  assert.equal((await request("status", {}, undefined, origin, "https://example.com")).status, 403);
  assert.deepEqual(await (await request("status")).json(), { configured: true });
  const key = env.CALENDAR_TOKEN_KEY; env.CALENDAR_TOKEN_KEY = "";
  assert.deepEqual(await (await request("status")).json(), { configured: false });
  assert.equal((await request("connect")).status, 503);
  env.CALENDAR_TOKEN_KEY = key;
});
test("OAuth code, renew and forget keep refresh token encrypted and device/profile scoped", async t => {
  const rows = new Map();
  env.CALENDAR_CONNECTIONS = { prepare(sql) { return { bind(...values) { return {
    async first() { return rows.get(values[0]) ? { encrypted: rows.get(values[0]) } : null; },
    async run() {
      if (sql.startsWith("INSERT")) rows.set(values[0], values[1]);
      if (sql.startsWith("UPDATE")) {
        if (rows.get(values[2]) !== values[3]) return { meta: { changes: 0 } };
        rows.set(values[2], values[0]);
      }
      if (sql.includes("WHERE session_key = ?") && sql.startsWith("DELETE")) rows.delete(values[0]);
      return { meta: { changes: 1 } };
    }
  }; } }; } };
  let refreshError;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    const body = options.body;
    if (body.get("grant_type") === "refresh_token") {
      assert.equal(body.get("refresh_token"), "private-refresh");
      if (refreshError) return new Response(JSON.stringify({ error: refreshError }), { status: refreshError === "invalid_grant" ? 400 : 503 });
    }
    return new Response(JSON.stringify({ scope, access_token: "temporary-access", refresh_token: "private-refresh", expires_in: 3600 }));
  });
  const connected = await request("connect", { profile: "guest", code: "example" });
  assert.equal(connected.status, 200);
  const cookie = connected.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  assert.match(cookie, /Max-Age=15552000/);
  assert.equal((await connected.json()).refresh_token, undefined);
  assert.equal(rows.size, 1);
  assert.ok(![...rows.values()][0].includes("private-refresh"));
  const browserCookie = cookie.split(";")[0];
  assert.equal((await request("renew", { profile: "other" }, browserCookie)).status, 404);
  assert.equal((await request("renew", { profile: "guest" })).status, 404);
  refreshError = "temporarily_unavailable";
  assert.equal((await request("renew", { profile: "guest" }, browserCookie)).status, 503);
  assert.equal(rows.size, 1);
  refreshError = undefined;
  assert.equal((await request("renew", { profile: "guest" }, browserCookie)).status, 200);
  refreshError = "invalid_grant";
  assert.equal((await request("renew", { profile: "guest" }, browserCookie)).status, 401);
  assert.equal(rows.size, 0);
  refreshError = undefined;
  assert.equal((await request("connect", { profile: "guest", code: "example" }, browserCookie)).status, 200);
  assert.equal((await request("forget", { profile: "guest" }, browserCookie)).status, 200);
  assert.equal((await request("renew", { profile: "guest" }, browserCookie)).status, 404);
});
