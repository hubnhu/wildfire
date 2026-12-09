import { createSession, deleteSession, getSession, upsertIdentity } from './db.mjs';

const SESSION_COOKIE = 'wf_session';
const STATE_COOKIE = 'wf_oauth';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

const base64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const randomToken = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (text) => base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

function readCookie(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
}

function cookie(request, name, value, maxAge, path) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 302, headers });
}

export const adminEmails = (env) => new Set((env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean));
const configured = (env) => env.DB && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && adminEmails(env).size > 0;
const callbackUrl = (request) => `${new URL(request.url).origin}/admin/auth/callback`;

export function startLogin(request, env) {
  if (!configured(env)) return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  const state = randomToken();
  const nonce = randomToken();
  const query = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: callbackUrl(request), response_type: 'code', scope: 'openid email', state, nonce, prompt: 'select_account',
  });
  return redirect(`${GOOGLE_AUTH}?${query}`, [cookie(request, STATE_COOKIE, `${state}.${nonce}`, 600, '/admin/auth')]);
}

function decodeIdToken(token) {
  const payload = String(token).split('.')[1] || '';
  const binary = atob(payload.replaceAll('-', '+').replaceAll('_', '/'));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0))));
}

export async function finishLogin(request, env, { fetcher = fetch, now = new Date() } = {}) {
  if (!configured(env)) return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  const clearState = cookie(request, STATE_COOKIE, '', 0, '/admin/auth');
  const failed = (reason) => redirect(`/admin/login?error=${reason}`, [clearState]);
  const url = new URL(request.url);
  const [state, nonce] = readCookie(request, STATE_COOKIE).split('.');
  const code = url.searchParams.get('code');
  if (!state || !nonce || !code || url.searchParams.get('state') !== state) return failed('failed');
  let claims;
  try {
    // The ID token comes straight from Google over HTTPS with our client secret, so its signature needs no separate check.
    const response = await fetcher(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: callbackUrl(request), grant_type: 'authorization_code' }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return failed('failed');
    claims = decodeIdToken((await response.json()).id_token);
  } catch { return failed('failed'); }
  const valid = claims.aud === env.GOOGLE_CLIENT_ID && GOOGLE_ISSUERS.includes(claims.iss) && claims.nonce === nonce
    && Number(claims.exp) * 1000 > now.getTime() && typeof claims.sub === 'string' && claims.sub && typeof claims.email === 'string';
  if (!valid) return failed('failed');
  const email = claims.email.toLowerCase();
  if (String(claims.email_verified) !== 'true' || !adminEmails(env).has(email)) return failed('denied');
  const token = randomToken();
  try {
    const userId = await upsertIdentity(env.DB, { provider: 'google', subject: claims.sub, email, now });
    await createSession(env.DB, { tokenHash: await hash(token), userId, now, expires: new Date(now.getTime() + SESSION_SECONDS * 1000) });
  } catch { return failed('failed'); }
  return redirect('/admin', [clearState, cookie(request, SESSION_COOKIE, token, SESSION_SECONDS, '/')]);
}

// Removing an email from ADMIN_EMAILS revokes its sessions at once.
export async function currentSession(request, env, now = new Date()) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || !env.DB) return null;
  const tokenHash = await hash(token);
  const session = await getSession(env.DB, tokenHash, now);
  return session && adminEmails(env).has(session.email) ? { ...session, tokenHash } : null;
}

export async function logout(request, env, session) {
  await deleteSession(env.DB, session.tokenHash);
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie(request, SESSION_COOKIE, '', 0, '/') } });
}

// Local development only: scripts/serve.mjs uses this to sign in without Google.
export async function issueSession(request, env, email, now = new Date()) {
  const userId = await upsertIdentity(env.DB, { provider: 'local', subject: email, email, now });
  const token = randomToken();
  await createSession(env.DB, { tokenHash: await hash(token), userId, now, expires: new Date(now.getTime() + SESSION_SECONDS * 1000) });
  return cookie(request, SESSION_COOKIE, token, SESSION_SECONDS, '/');
}
