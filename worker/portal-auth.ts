// Canonical copy: portal/shared/portal-auth.ts. Sync with scripts/sync-app-auth.ts.
import { createLocalJWKSet, jwtVerify, SignJWT, type JSONWebKeySet } from "jose";

export interface PortalBindings {
  PORTAL_SSO_ENABLED?: string;
  PORTAL_ORIGIN?: string;
  PORTAL_APP_ORIGIN?: string;
  PORTAL?: { fetch(input: Request): Promise<Response> };
  APP_LOGIN_SESSION_SECRET?: string;
  SESSION_SECRET?: string;
}
export type PortalSession = { id: string; sub: string; name: string; expires: number; token: string };
export type PortalResult = { response?: Response; session?: PortalSession };
const encoder = new TextEncoder();
function randomToken() { return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, ""); }
function cookie(request: Request, name: string) { return request.headers.get("Cookie")?.split(/;\s*/).find(part => part.startsWith(name + "="))?.slice(name.length + 1); }
function headers() { return new Headers({ "Cache-Control": "private, no-store", Vary: "Cookie", "Referrer-Policy": "no-referrer" }); }
function reply(body: string, status: number, extra?: Record<string, string>) { const h = headers(); for (const [k, v] of Object.entries(extra ?? {})) h.set(k, v); return new Response(body, { status, headers: h }); }
export function safeNext(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//") || value.length > 2048 || /[\\\x00-\x20\x7f]/.test(value)) return "/";
  const url = new URL(value, "https://app.invalid");
  if (url.origin !== "https://app.invalid" || ["/login", "/logout", "/auth/callback", "/api/auth/login", "/api/auth/logout"].includes(url.pathname)) return "/";
  return url.pathname + url.search;
}

export async function readPortalSession(env: PortalBindings, client: string, token: string): Promise<PortalSession | null> {
  if (!env.PORTAL || !env.PORTAL_ORIGIN || token.length > 12000) return null;
  const response = await env.PORTAL.fetch(new Request(`${env.PORTAL_ORIGIN}/api/apps/validate`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "X-Portal-Client": client } }));
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Portal session validation unavailable");
  const result = await response.json() as Omit<PortalSession, "token">;
  if (typeof result.id !== "string" || typeof result.sub !== "string" || typeof result.name !== "string" || !Number.isFinite(result.expires) || result.expires <= Date.now()) return null;
  return { ...result, token };
}

export async function portalAuth(request: Request, env: PortalBindings, client: string): Promise<PortalResult> {
  const url = new URL(request.url), origin = url.origin, portal = env.PORTAL_ORIGIN;
  const secret = env.APP_LOGIN_SESSION_SECRET ?? env.SESSION_SECRET;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!portal || !env.PORTAL || !secret || secret.length < 32 || (!local && (origin !== env.PORTAL_APP_ORIGIN || portal !== "https://portal.acertak.app"))) return { response: reply("Portal authentication is not configured.", 503) };
  const secure = url.protocol === "https:", prefix = secure ? "__Host-" : "";
  const names = { flow: `${prefix}${client}_oidc`, session: `${prefix}${client}_portal` };
  const cookieValue = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  const key = encoder.encode(secret), issuer = `${portal}/api/auth`, callback = `${origin}/auth/callback`;
  const redirect = (location: string, status = 302) => reply("", status, { Location: location });
  if (url.pathname === "/login" && request.method === "GET") {
    const state = randomToken(), nonce = randomToken(), verifier = randomToken();
    const flow = await new SignJWT({ state, nonce, verifier, next: safeNext(url.searchParams.get("next")) }).setProtectedHeader({ alg: "HS256" }).setIssuer(origin).setAudience(`${client}:oidc-flow`).setIssuedAt().setExpirationTime("10m").sign(key);
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    const target = new URL(`${issuer}/oauth2/authorize`);
    target.search = new URLSearchParams({ client_id: client, response_type: "code", redirect_uri: callback, scope: "openid profile", state, nonce, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    const response = redirect(target.href); response.headers.append("Set-Cookie", cookieValue(names.flow, flow, 600));
    return { response };
  }
  if (url.pathname === "/auth/callback" && request.method === "GET") {
    let response: Response;
    let stage = "browser-state";
    try {
      const flowCookie = cookie(request, names.flow), code = url.searchParams.get("code");
      if (!flowCookie || !code || code.length > 2048 || url.searchParams.has("error") || url.searchParams.get("iss") !== issuer) throw new Error("Invalid callback");
      const { payload: flow } = await jwtVerify(flowCookie, key, { issuer: origin, audience: `${client}:oidc-flow`, algorithms: ["HS256"] });
      if (typeof flow.state !== "string" || flow.state !== url.searchParams.get("state") || typeof flow.verifier !== "string" || typeof flow.nonce !== "string") throw new Error("Invalid flow");
      stage = "token-exchange";
      const exchange = await env.PORTAL.fetch(new Request(`${issuer}/oauth2/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: client, code, redirect_uri: callback, code_verifier: flow.verifier }) }));
      if (!exchange.ok) throw new Error("Code rejected");
      const tokens = await exchange.json() as { id_token?: string; access_token?: string };
      if (!tokens.id_token || !tokens.access_token) throw new Error("Missing tokens");
      stage = "public-keys";
      const keys = await env.PORTAL.fetch(new Request(`${issuer}/jwks`));
      if (!keys.ok) throw new Error("Keys unavailable");
      stage = "identity-verification";
      const { payload } = await jwtVerify(tokens.id_token, createLocalJWKSet(await keys.json() as JSONWebKeySet), { issuer, audience: client, algorithms: ["RS256"], requiredClaims: ["sub", "sid", "exp", "iat", "nonce"] });
      stage = "identity-claims";
      if (payload.nonce !== flow.nonce || !payload.sub || typeof payload.sid !== "string") throw new Error("Identity rejected");
      stage = "user-info";
      const info = await env.PORTAL.fetch(new Request(`${issuer}/oauth2/userinfo`, { headers: { Authorization: `Bearer ${tokens.access_token}` } }));
      if (!info.ok || (await info.json() as { sub?: string }).sub !== payload.sub) throw new Error("Identity mismatch");
      stage = "app-session";
      const issued = await env.PORTAL.fetch(new Request(`${portal}/api/apps/exchange`, { method: "POST", headers: { Authorization: `Bearer ${tokens.id_token}`, "X-Portal-Client": client } }));
      if (!issued.ok) throw new Error("Session rejected");
      const session = await issued.json() as PortalSession;
      if (session.sub !== payload.sub || !session.token || !session.id || !Number.isFinite(session.expires) || session.expires <= Date.now()) throw new Error("Invalid session");
      response = redirect(safeNext(typeof flow.next === "string" ? flow.next : null), 303);
      response.headers.append("Set-Cookie", cookieValue(names.session, session.token, Math.max(1, Math.floor((session.expires - Date.now()) / 1000))));
      response.headers.append("Set-Cookie", cookieValue(names.flow, "", 0));
      return { response, session };
    } catch (error) {
      console.warn(JSON.stringify({ event: "portal_login_rejected", client, stage, errorType: error instanceof Error ? error.name : "unknown" }));
      response = reply('<!doctype html><html lang="ja"><meta charset="utf-8"><title>ログインをやり直してください</title><p>認証を確認できませんでした。</p><a href="/login">ログインをやり直す</a></html>', 401, { "Content-Type": "text/html; charset=utf-8" });
    }
    response.headers.append("Set-Cookie", cookieValue(names.flow, "", 0));
    return { response };
  }
  if (["/logout", "/api/auth/logout"].includes(url.pathname) && request.method === "POST") {
    if (request.headers.get("Origin") !== origin) return { response: reply("Invalid origin", 403) };
    const response = url.pathname.startsWith("/api/") ? reply(JSON.stringify({ ok: true, redirect: `${portal}/logout` }), 200, { "Content-Type": "application/json" }) : redirect(`${portal}/logout`, 303);
    response.headers.append("Set-Cookie", cookieValue(names.session, "", 0));
    response.headers.append("Set-Cookie", cookieValue(names.flow, "", 0));
    return { response };
  }
  if (["/login", "/auth/callback", "/api/auth/login"].includes(url.pathname)) return { response: reply("Not found", 404) };
  try {
    const token = cookie(request, names.session);
    const session = token ? await readPortalSession(env, client, token) : null;
    if (session) return { session };
  } catch { return { response: reply("Authentication unavailable. Please retry.", 503) }; }
  return { response: request.method === "GET" && request.headers.get("Accept")?.includes("text/html") ? redirect(`/login?next=${encodeURIComponent(safeNext(url.pathname + url.search))}`) : reply("Unauthorized", 401) };
}
