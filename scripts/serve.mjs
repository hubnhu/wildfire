import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { Readable } from 'node:stream';
import worker from '../worker/index.mjs';
import { issueSession } from '../worker/auth.mjs';
import { createLocalD1, createLocalR2 } from './local-bindings.mjs';
import { insertApplication, markNotified } from '../worker/db.mjs';
import { projects, termsVersion } from '../src/lib/content.mjs';

const root = resolve('dist');
const port = Number(process.env.PORT || 4321);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' };
const counters = new Map();
const LOCAL_ADMIN = 'local-admin@example.invalid';
const env = {
  ...process.env,
  // Fresh in-memory storage on every start; nothing is written to disk.
  DB: createLocalD1(), FILES: createLocalR2(), ADMIN_EMAILS: LOCAL_ADMIN,
  APPLY_RATE_LIMITER: {
    async limit({ key }) {
      const now = Date.now();
      for (const [id, value] of counters) if (now - value.start > 60000) counters.delete(id);
      const counter = counters.get(key) || { start: now, count: 0 };
      counter.count++; counters.set(key, counter);
      return { success: counter.count <= 5 };
    },
  },
};
async function staticFile(url, method) {
  if (!['GET', 'HEAD'].includes(method)) return new Response(null, { status: 405 });
  let path = resolve(root, `.${decodeURIComponent(url.pathname)}`);
  if (path !== root && !path.startsWith(root + sep)) return new Response(null, { status: 403 });
  try {
    const info = await stat(path);
    if (info.isDirectory()) path = resolve(path, 'index.html');
  } catch { path = resolve(path, 'index.html'); }
  let status = 200;
  let content;
  try { content = await readFile(path); } catch { status = 404; path = resolve(root, '404.html'); content = await readFile(path); }
  return new Response(method === 'HEAD' ? null : content, { status, headers: { 'Content-Type': types[extname(path)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' } });
}
// Synthetic applications for trying the admin pages locally; email is not configured here, so the form cannot create any.
async function seed() {
  const resume = new TextEncoder().encode('%PDF-1.4 synthetic');
  const rows = [
    { name: '合成申请人甲', contact: 'synthetic-wechat', project: 'any', roles: ['dev', 'design'], hoursAgo: 30, notified: true, stored: true },
    { name: '<b>合成申请人乙</b>', contact: 'synthetic@example.invalid', project: projects.find((project) => project.published)?.slug ?? 'any', roles: ['product'], hoursAgo: 5, notified: false, stored: true },
    { name: '合成申请人丙', contact: 'synthetic-wechat', project: 'any', roles: [], hoursAgo: 1, notified: true, stored: false },
  ];
  for (const row of rows) {
    const id = crypto.randomUUID();
    const submitted = new Date(Date.now() - row.hoursAgo * 3600000);
    const resumeKey = row.stored ? `resumes/${crypto.randomUUID()}` : null;
    if (resumeKey) await env.FILES.put(resumeKey, resume);
    await insertApplication(env.DB, {
      id, submittedAt: submitted.toISOString(), name: row.name, contact: row.contact, applicantStatus: 'student', project: row.project, roles: row.roles,
      time: '每周十小时', work: '合成作品说明\n第二行', why: '', termsVersion: termsVersion ?? 'draft', resumeName: '合成简历.pdf', resumeSize: resume.byteLength, resumeKey,
    });
    if (row.notified) await markNotified(env.DB, id, submitted);
  }
}
env.ASSETS = { fetch: (request) => staticFile(new URL(request.url), request.method) };

const server = createServer(async (incoming, outgoing) => {
  try {
    // Behind the dev:admin proxy the browser's origin is the Astro dev server, named in X-Forwarded-Host.
    const url = new URL(incoming.url, `http://${incoming.headers['x-forwarded-host'] || `127.0.0.1:${port}`}`);
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) if (value) headers.set(name, Array.isArray(value) ? value.join(',') : value);
    headers.set('cf-connecting-ip', incoming.socket.remoteAddress || 'local');
    const body = ['GET', 'HEAD'].includes(incoming.method) ? undefined : Readable.toWeb(incoming);
    const request = new Request(url, { method: incoming.method, headers, body, duplex: 'half' });
    let response;
    // Google sign-in needs real credentials; this local-only route signs in the local admin instead.
    if (url.pathname === '/__local/login') response = new Response(null, { status: 302, headers: { Location: '/admin', 'Set-Cookie': await issueSession(request, env, LOCAL_ADMIN) } });
    else if (url.pathname === '/__local/seed') { await seed(); response = new Response('seeded'); }
    else if (/^\/(api|admin)(\/|$)/.test(url.pathname)) response = await worker.fetch(request, env);
    else response = await staticFile(url, incoming.method);
    const cookies = response.headers.getSetCookie();
    outgoing.writeHead(response.status, { ...Object.fromEntries(response.headers), ...(cookies.length ? { 'Set-Cookie': cookies } : {}) });
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch { outgoing.writeHead(500); outgoing.end('Server error'); }
});
// dev:admin restarts this server on every Worker change, so it starts with data already in place.
if (process.env.LOCAL_SEED) await seed();
server.listen(port, '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
