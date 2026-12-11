import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { handleApply } from '../worker/index.mjs';
import { handleAdmin, computeStats } from '../worker/admin.mjs';
import { createLocalD1, createLocalR2 } from '../scripts/local-bindings.mjs';
import { termsVersion } from '../src/lib/content.mjs';

const ORIGIN = 'https://wildfire.example';
const OWNER = 'owner@example.invalid';
const NOW = new Date('2026-12-07T04:00:00.000Z');
const successful = async () => Response.json({ id: 'test-message' });
const environment = () => ({
  EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 'test-only', EMAIL_FROM: 'apply@wildfire.example', APPLY_TO_EMAIL: OWNER, TERMS_VERSION: termsVersion, RESUME_MAX_MB: '5',
  APPLY_RATE_LIMITER: { limit: async () => ({ success: true }) },
  DB: createLocalD1(), FILES: createLocalR2(), ASSETS: { fetch: async () => new Response('admin page') },
  GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret', ADMIN_EMAILS: `${OWNER}, Second@Example.invalid`,
});
const pdfBytes = () => { const bytes = Buffer.alloc(64, 0x20); bytes.write('%PDF-1.4\n'); return bytes; };

async function apply(env, fields = {}, { now = NOW, fetcher = successful } = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ name: '测试申请人', contact: 'wechat-test', status: 'student', project: 'any', time: '每周十小时', work: '', why: '', tos: 'yes', termsVersion, ...fields })) data.set(key, value);
  for (const role of fields.roles ?? ['dev']) data.append('role', role);
  data.delete('roles');
  data.set('resume', fields.resume ?? new File([pdfBytes()], '测试 简历.pdf', { type: 'application/pdf' }));
  const response = await handleApply(new Request(`${ORIGIN}/api/apply`, { method: 'POST', body: data, headers: { Accept: 'application/json', Origin: ORIGIN } }), env, { version: termsVersion, now, fetcher });
  assert.equal(response.status, 200);
}

const idToken = (claims) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
const cookieValue = (response, name) => response.headers.getSetCookie().find((item) => item.startsWith(`${name}=`))?.split(';')[0] ?? '';

// Runs the whole Google flow against a fake token endpoint and returns the callback response.
async function login(env, { claims = {}, tamper = (url) => url, now = NOW } = {}) {
  const start = await handleAdmin(new Request(`${ORIGIN}/admin/auth/google`), env);
  assert.equal(start.status, 302);
  const google = new URL(start.headers.get('Location'));
  assert.equal(google.origin + google.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(google.searchParams.get('redirect_uri'), `${ORIGIN}/admin/auth/callback`);
  assert.equal(google.searchParams.get('scope'), 'openid email');
  const callback = tamper(new URL(`${ORIGIN}/admin/auth/callback?code=test-code&state=${google.searchParams.get('state')}`));
  const exchanges = [];
  const fetcher = async (url, init) => {
    exchanges.push({ url, body: Object.fromEntries(init.body) });
    return Response.json({ id_token: idToken({ iss: 'https://accounts.google.com', aud: 'client-id', sub: 'google-subject-1', email: OWNER, email_verified: true, nonce: google.searchParams.get('nonce'), exp: now.getTime() / 1000 + 300, ...claims }) });
  };
  const response = await handleAdmin(new Request(callback, { headers: { Cookie: cookieValue(start, 'wf_oauth') } }), env, { fetcher, now });
  return { response, exchanges, session: cookieValue(response, 'wf_session') };
}

async function signedIn(env) {
  const { response, session } = await login(env);
  assert.equal(response.headers.get('Location'), '/admin');
  const send = (path, { method = 'GET', body, origin = ORIGIN, now = NOW, fetcher } = {}) => handleAdmin(new Request(`${ORIGIN}${path}`, {
    method, body: body ? JSON.stringify(body) : undefined, headers: { Cookie: session, ...(method === 'GET' ? {} : { Origin: origin, 'Content-Type': 'application/json' }) },
  }), env, { now, fetcher });
  const get = async (path) => { const result = await send(path); assert.equal(result.status, 200); return result.json(); };
  return { send, get, session };
}

test('Google sign-in creates a 30-day server-side session only for a verified listed email', async () => {
  const env = environment();
  const { response, exchanges, session } = await login(env);
  assert.deepEqual(exchanges, [{ url: 'https://oauth2.googleapis.com/token', body: { code: 'test-code', client_id: 'client-id', client_secret: 'client-secret', redirect_uri: `${ORIGIN}/admin/auth/callback`, grant_type: 'authorization_code' } }]);
  const cookie = response.headers.getSetCookie().find((item) => item.startsWith('wf_session='));
  for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', `Max-Age=${30 * 24 * 60 * 60}`]) assert(cookie.includes(attribute), attribute);
  const row = await env.DB.prepare('SELECT token_hash, expires_at FROM sessions').first();
  assert.notEqual(row.token_hash, session.split('=')[1]);
  assert.equal(row.expires_at, new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString());
  assert.deepEqual((await env.DB.prepare('SELECT provider, subject FROM identities').all()).results, [{ provider: 'google', subject: 'google-subject-1' }]);
});

test('sign-in is refused for unlisted or unverified emails and for any tampered response', async () => {
  const cases = [
    [{ claims: { email: 'stranger@example.invalid' } }, 'denied'],
    [{ claims: { email_verified: false } }, 'denied'],
    [{ claims: { aud: 'another-client' } }, 'failed'],
    [{ claims: { iss: 'https://evil.example' } }, 'failed'],
    [{ claims: { nonce: 'replayed' } }, 'failed'],
    [{ claims: { exp: NOW.getTime() / 1000 - 1 } }, 'failed'],
    [{ tamper: (url) => { url.searchParams.set('state', 'forged'); return url; } }, 'failed'],
    [{ tamper: (url) => { url.searchParams.delete('code'); return url; } }, 'failed'],
  ];
  for (const [options, reason] of cases) {
    const env = environment();
    const { response, session } = await login(env, options);
    assert.equal(response.headers.get('Location'), `/admin/login?error=${reason}`);
    assert.equal(session, '');
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS total FROM sessions').first()).total, 0);
  }
  assert.equal((await handleAdmin(new Request(`${ORIGIN}/admin/auth/google`), { ...environment(), ADMIN_EMAILS: '' })).status, 503);
});

test('without a session no admin page or API returns data, on any hostname', async () => {
  const env = environment();
  await apply(env);
  const { id } = await env.DB.prepare('SELECT id FROM applications').first();
  let assetRequests = 0;
  env.ASSETS = { fetch: async () => { assetRequests++; return new Response('admin page'); } };
  for (const host of [ORIGIN, 'https://wildfire.example.workers.dev']) {
    for (const path of ['/api/admin/meta', '/api/admin/applications', `/api/admin/applications/${id}`, `/api/admin/applications/${id}/resume`, '/api/admin/stats', '/api/admin/unknown', '/api/admin']) {
      for (const Cookie of ['', 'wf_session=forged']) {
        const response = await worker.fetch(new Request(`${host}${path}`, { headers: { Cookie } }), env);
        assert.equal(response.status, 401, path);
        assert.deepEqual(await response.json(), { ok: false, message: '请先登录。' });
      }
    }
    for (const path of ['/admin', '/admin/', '/admin/application', '/admin/stats', '/admin/anything/else']) {
      const response = await worker.fetch(new Request(`${host}${path}`), env);
      assert.equal(response.status, 302, path);
      assert.equal(response.headers.get('Location'), '/admin/login');
    }
  }
  assert.equal(assetRequests, 0);
  const loginPage = await worker.fetch(new Request(`${ORIGIN}/admin/login`), env);
  assert.equal(await loginPage.text(), 'admin page');
  assert.equal(loginPage.headers.get('Cache-Control'), 'no-store');
  assert.equal(loginPage.headers.get('Referrer-Policy'), 'no-referrer');
});

test('sessions end on logout, on expiry and when the email leaves the list', async () => {
  const env = environment();
  const admin = await signedIn(env);
  assert.equal((await admin.get('/api/admin/meta')).email, OWNER);
  const listPage = await admin.send('/admin');
  assert.equal(listPage.status, 200);
  // An admin address names a record; it is never passed on as the referrer of the next page.
  assert.equal(listPage.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal((await admin.send('/api/admin/meta')).headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal((await admin.send('/admin/login')).headers.get('Location'), '/admin');
  assert.equal((await admin.send('/api/admin/meta', { now: new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000) })).status, 401);
  env.ADMIN_EMAILS = 'second@example.invalid';
  assert.equal((await admin.send('/api/admin/meta')).status, 401);
  env.ADMIN_EMAILS = OWNER;
  const loggedOut = await admin.send('/api/admin/logout', { method: 'POST' });
  assert.equal(loggedOut.status, 204);
  assert.equal(loggedOut.headers.get('Referrer-Policy'), 'no-referrer');
  assert.match(loggedOut.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal((await admin.send('/api/admin/meta')).status, 401);
});

test('when the database fails, sign-in and every admin page say so instead of crashing', async () => {
  const down = { prepare() { throw new Error('database unavailable'); }, batch() { throw new Error('database unavailable'); } };
  const env = environment();
  const { session } = await login(env);
  // Sign-in reaches Google but cannot store the session: back to the login page, no cookie.
  const refused = await login({ ...env, DB: down });
  assert.equal(refused.response.status, 302);
  assert.equal(refused.response.headers.get('Location'), '/admin/login?error=failed');
  assert.equal(refused.session, '');
  // A signed-in visitor gets a plain message on pages and the usual JSON failure on APIs.
  const request = (path) => handleAdmin(new Request(`${ORIGIN}${path}`, { headers: { Cookie: session } }), { ...env, DB: down });
  for (const path of ['/admin', '/admin/login', '/admin/stats']) {
    const page = await request(path);
    assert.equal(page.status, 503, path);
    assert.equal(await page.text(), '后台暂时无法使用，请稍后再试。');
    assert.equal(page.headers.get('Cache-Control'), 'no-store');
  }
  const api = await request('/api/admin/meta');
  assert.equal(api.status, 500);
  assert.deepEqual(await api.json(), { ok: false, message: '操作没有成功，请稍后再试。' });
});

test('changes are refused from another origin', async () => {
  const env = environment();
  await apply(env);
  const admin = await signedIn(env);
  const { id } = await env.DB.prepare('SELECT id FROM applications').first();
  for (const [path, method] of [[`/api/admin/applications/${id}/status`, 'POST'], [`/api/admin/applications/${id}`, 'DELETE'], ['/api/admin/logout', 'POST']]) {
    assert.equal((await admin.send(path, { method, body: { status: 'joined' }, origin: 'https://evil.example' })).status, 403);
  }
  assert.equal((await admin.get(`/api/admin/applications/${id}`)).status, 'new');
});

test('a submitted application appears in the list and detail with the same fields, and its resume downloads unchanged', async () => {
  const env = environment();
  await apply(env, { name: '<b>甲</b>', project: 'stadium', roles: ['dev', 'design'], work: '作品\n第二行' });
  const admin = await signedIn(env);
  const { total, items } = await admin.get('/api/admin/applications');
  assert.equal(total, 1);
  assert.deepEqual({ ...items[0], id: '', resume_key: '' }, { id: '', submitted_at: NOW.toISOString(), name: '<b>甲</b>', real_name: '<b>甲</b>', project: 'stadium', status: 'new', resume_key: '', roles: ['design', 'dev'] });
  const detail = await admin.get(`/api/admin/applications/${items[0].id}`);
  assert.deepEqual([detail.contact, detail.applicant_status, detail.time, detail.work, detail.terms_version, detail.resume_name, detail.resume_size], ['wechat-test', 'student', '每周十小时', '作品\r\n第二行', termsVersion, '测试 简历.pdf', 64]);
  const resume = await admin.send(`/api/admin/applications/${items[0].id}/resume`);
  assert.deepEqual(Buffer.from(await resume.arrayBuffer()), pdfBytes());
  assert.equal(resume.headers.get('Content-Type'), 'application/pdf');
  assert.equal(resume.headers.get('Content-Disposition'), `attachment; filename="resume.pdf"; filename*=UTF-8''${encodeURIComponent('测试 简历.pdf')}`);
  assert.equal(resume.headers.get('Cache-Control'), 'no-store');
  assert.equal((await admin.send('/api/admin/applications/00000000-0000-0000-0000-000000000000')).status, 404);
});

test('a stored PDF resume can be opened in the browser; a Word resume can only be downloaded', async () => {
  const env = environment();
  const word = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(56)]);
  await apply(env, { name: 'PDF' });
  await apply(env, { name: 'Word', contact: 'someone-else', resume: new File([word], '简历.doc', { type: 'application/msword' }) });
  const admin = await signedIn(env);
  const items = (await admin.get('/api/admin/applications')).items;
  const path = (name, query = '') => `/api/admin/applications/${items.find((item) => item.name === name).id}/resume${query}`;
  const viewed = await admin.send(path('PDF', '?view=1'));
  assert.equal(viewed.status, 200);
  assert.equal(viewed.headers.get('Content-Type'), 'application/pdf');
  assert.equal(viewed.headers.get('Content-Disposition'), `inline; filename="resume.pdf"; filename*=UTF-8''${encodeURIComponent('测试 简历.pdf')}`);
  assert.equal(viewed.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(viewed.headers.get('Cache-Control'), 'no-store');
  // A link inside an applicant's PDF must not learn the address it was opened from.
  assert.equal(viewed.headers.get('Referrer-Policy'), 'no-referrer');
  assert.deepEqual(Buffer.from(await viewed.arrayBuffer()), pdfBytes());
  // Only PDF is shown in place: the browser never renders an uploaded Word file from this origin.
  const wordViewed = await admin.send(path('Word', '?view=1'));
  assert.match(wordViewed.headers.get('Content-Disposition'), /^attachment; /);
  assert.equal(wordViewed.headers.get('Content-Type'), 'application/msword');
  assert.match((await admin.send(path('PDF'))).headers.get('Content-Disposition'), /^attachment; /);
});

test('list filters by project, role, status and Beijing calendar day, newest first, in pages', async () => {
  const env = environment();
  const day = (iso) => ({ now: new Date(iso) });
  await apply(env, { name: '一', project: 'stadium', roles: ['dev'] }, day('2026-12-01T15:59:59Z'));
  await apply(env, { name: '二', project: 'any', roles: ['design', 'dev'] }, day('2026-12-01T16:00:00Z'));
  await apply(env, { name: '三', project: 'stadium', roles: [] }, day('2026-12-03T02:00:00Z'));
  const admin = await signedIn(env);
  const names = async (query) => (await admin.get(`/api/admin/applications?${query}`)).items.map((item) => item.name);
  assert.deepEqual(await names(''), ['三', '二', '一']);
  assert.deepEqual(await names('project=stadium'), ['三', '一']);
  assert.deepEqual(await names('role=dev'), ['二', '一']);
  assert.deepEqual(await names('project=stadium&role=dev'), ['一']);
  assert.deepEqual(await names('from=2026-12-02&to=2026-12-02'), ['二']);
  assert.deepEqual(await names('to=2026-12-01'), ['一']);
  assert.deepEqual(await names('from=2026-12-03'), ['三']);
  assert.deepEqual(await names('from=not-a-date&status=new'), ['三', '二', '一']);
  const second = (await admin.get('/api/admin/applications')).items[1].id;
  await admin.send(`/api/admin/applications/${second}/status`, { method: 'POST', body: { status: 'contacted' } });
  assert.deepEqual(await names('status=contacted'), ['二']);
  assert.deepEqual(await names('page=2'), []);
});

test('status changes and notes persist with their times; repeat applications are linked, not merged', async () => {
  const env = environment();
  await apply(env, { name: '第一次' });
  await apply(env, { name: '第二次', project: 'stadium' }, { now: new Date(NOW.getTime() + 1000) });
  await apply(env, { name: '别人', contact: 'someone-else' });
  const admin = await signedIn(env);
  const { id } = (await admin.get('/api/admin/applications?project=any')).items.find((item) => item.name === '第一次');
  const later = new Date(NOW.getTime() + 3600000);
  const post = (action, body, now = later) => admin.send(`/api/admin/applications/${id}/${action}`, { method: 'POST', body, now });
  assert.equal((await post('status', { status: 'contacted' })).status, 200);
  assert.equal((await post('status', { status: 'contacted' })).status, 200);
  assert.equal((await post('status', { status: 'new' }, new Date(later.getTime() + 1000))).status, 200);
  assert.equal((await post('status', { status: 'hired' })).status, 400);
  assert.equal((await post('notes', { body: '  已加微信\n约周三  ' })).status, 200);
  assert.equal((await post('notes', { body: '   ' })).status, 400);
  assert.equal((await post('notes', { body: 'x'.repeat(5001) })).status, 400);
  const detail = await admin.get(`/api/admin/applications/${id}`);
  assert.equal(detail.status, 'new');
  assert.deepEqual(detail.events, [{ status: 'contacted', created_at: later.toISOString() }, { status: 'new', created_at: new Date(later.getTime() + 1000).toISOString() }]);
  assert.deepEqual(detail.notes.map(({ body, created_at }) => ({ body, created_at })), [{ body: '已加微信\n约周三', created_at: later.toISOString() }]);
  assert.deepEqual(detail.others.map(({ project, status }) => [project, status]), [['stadium', 'new']]);
});

test('a deleted note disappears from the application but its row is kept; other notes and applications are untouched', async () => {
  const env = environment();
  await apply(env, { name: '甲' });
  await apply(env, { name: '乙', contact: 'someone-else' });
  const admin = await signedIn(env);
  const items = (await admin.get('/api/admin/applications')).items;
  const first = items.find((item) => item.name === '甲').id;
  const second = items.find((item) => item.name === '乙').id;
  for (const body of ['写错的备注', '保留的备注']) await admin.send(`/api/admin/applications/${first}/notes`, { method: 'POST', body: { body } });
  await admin.send(`/api/admin/applications/${second}/notes`, { method: 'POST', body: { body: '乙的备注' } });
  const wrong = (await admin.get(`/api/admin/applications/${first}`)).notes.find((note) => note.body === '写错的备注');
  const later = new Date(NOW.getTime() + 60000);
  // A note can only be deleted through the application it belongs to, and only from the same origin.
  assert.equal((await admin.send(`/api/admin/applications/${second}/notes/${wrong.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await admin.send(`/api/admin/applications/${first}/notes/${wrong.id}`, { method: 'DELETE', origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await admin.send(`/api/admin/applications/${first}/notes/${wrong.id}`, { method: 'DELETE', now: later })).status, 200);
  assert.equal((await admin.send(`/api/admin/applications/${first}/notes/${wrong.id}`, { method: 'DELETE' })).status, 404);
  assert.deepEqual((await admin.get(`/api/admin/applications/${first}`)).notes.map((note) => note.body), ['保留的备注']);
  assert.deepEqual((await admin.get(`/api/admin/applications/${second}`)).notes.map((note) => note.body), ['乙的备注']);
  const rows = (await env.DB.prepare('SELECT body, deleted_at FROM notes ORDER BY body').all()).results;
  assert.deepEqual(rows.map((row) => [row.body, row.deleted_at]), [['乙的备注', null], ['保留的备注', null], ['写错的备注', later.toISOString()]]);
});

test('name, contact, status and weekly time are corrected one at a time; the submitted value is kept beside the latest one', async () => {
  const env = environment();
  await apply(env, { name: '原名', contact: 'old-wechat', work: '原作品', why: '原因' });
  await apply(env, { name: '同一人的另一条', contact: 'new-wechat' });
  const admin = await signedIn(env);
  const { id } = (await admin.get('/api/admin/applications')).items.find((item) => item.name === '原名');
  const before = await admin.get(`/api/admin/applications/${id}`);
  const first = new Date(NOW.getTime() + 60000);
  const second = new Date(NOW.getTime() + 120000);
  const save = (field, value, options = {}) => admin.send(`/api/admin/applications/${id}/field`, { method: 'POST', body: { field, value }, now: first, ...options });
  for (const [field, value] of [['name', '  '], ['contact', ''], ['time', ''], ['name', 'x'.repeat(101)], ['contact', 'x'.repeat(201)], ['name', '两\n行'], ['applicantStatus', 'vip'], ['name', 7], ['work', '新作品'], ['why', '新原因'], ['project', 'stadium'], ['status', 'joined']]) {
    assert.equal((await save(field, value)).status, 400, `${field}=${value}`);
  }
  assert.equal((await save('name', '新名', { origin: 'https://elsewhere.example' })).status, 403);
  assert.deepEqual(await admin.get(`/api/admin/applications/${id}`), before);

  assert.equal((await save('name', '  改一次  ')).status, 200);
  assert.equal((await save('name', '改两次', { now: second })).status, 200);
  assert.equal((await save('contact', 'new-wechat', { now: second })).status, 200);
  const after = await admin.get(`/api/admin/applications/${id}`);
  // Only the submitted and the latest values exist; the value in between is gone.
  assert.deepEqual(
    { ...after, edited_by: '', others: after.others.length },
    { ...before, name: '改两次', original_name: '原名', contact: 'new-wechat', original_contact: 'old-wechat', edited_at: second.toISOString(), edited_by: '', others: 1 },
  );
  assert.equal(after.edited_by, (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(OWNER).first()).id);
  assert.deepEqual((await admin.get('/api/admin/applications')).items.map((item) => item.name).sort(), ['同一人的另一条', '改两次']);

  // Putting the submitted value back means the field is no longer a correction.
  assert.equal((await save('name', '原名')).status, 200);
  const restored = await admin.get(`/api/admin/applications/${id}`);
  assert.deepEqual([restored.name, restored.original_name, restored.original_contact], ['原名', null, 'old-wechat']);
});

test('the admin name starts as the submitted name; after that it and the applicant name change independently', async () => {
  const env = environment();
  await apply(env, { name: '甲称呼', contact: 'wechat-one' });
  await apply(env, { name: '别人', contact: 'wechat-two' });
  const admin = await signedIn(env);
  const { id } = (await admin.get('/api/admin/applications?q=甲称呼')).items[0];
  const save = (field, value) => admin.send(`/api/admin/applications/${id}/field`, { method: 'POST', body: { field, value } });
  const names = async () => { const detail = await admin.get(`/api/admin/applications/${id}`); return [detail.real_name, detail.name]; };
  const search = async (q) => (await admin.get(`/api/admin/applications?q=${encodeURIComponent(q)}`)).items.map((item) => [item.real_name, item.name]);
  assert.deepEqual(await names(), ['甲称呼', '甲称呼']);
  for (const invalid of ['', '   ', 'x'.repeat(101), '两\n行', 7]) assert.equal((await save('realName', invalid)).status, 400, String(invalid));
  assert.equal((await save('realName', '  丙姓名  ')).status, 200);
  assert.deepEqual(await names(), ['丙姓名', '甲称呼']);
  assert.equal((await save('name', '乙称呼')).status, 200);
  assert.deepEqual(await names(), ['丙姓名', '乙称呼']);
  assert.equal((await save('realName', '丁姓名')).status, 200);
  assert.deepEqual(await names(), ['丁姓名', '乙称呼']);
  // Search and the list use the current values only; what was submitted or replaced is not found.
  for (const q of ['丁姓名', '乙称呼']) assert.deepEqual(await search(q), [['丁姓名', '乙称呼']], q);
  for (const q of ['甲称呼', '丙姓名']) assert.deepEqual(await search(q), [], q);
});

test('the project and role actually joined are recorded apart from what was applied for, and can be cleared', async () => {
  const env = environment();
  await apply(env, { project: 'any', roles: ['dev'] });
  const admin = await signedIn(env);
  const [{ id }] = (await admin.get('/api/admin/applications')).items;
  const save = (field, value) => admin.send(`/api/admin/applications/${id}/field`, { method: 'POST', body: { field, value } });
  for (const [field, value] of [['joinedProject', 'any'], ['joinedProject', 'no-such-project'], ['joinedRole', 'ceo'], ['joinedRole', 3]]) assert.equal((await save(field, value)).status, 400, `${field}=${value}`);
  assert.equal((await save('joinedProject', 'stadium')).status, 200);
  assert.equal((await save('joinedRole', 'design')).status, 200);
  const detail = await admin.get(`/api/admin/applications/${id}`);
  assert.deepEqual([detail.project, detail.roles, detail.joined_project, detail.joined_role], ['any', ['dev'], 'stadium', 'design']);
  // The applied-for choice still drives the list filter and the statistics.
  assert.equal((await admin.get('/api/admin/applications?project=any')).total, 1);
  assert.equal((await admin.get('/api/admin/applications?project=stadium')).total, 0);
  assert.deepEqual((await admin.get('/api/admin/stats')).byProject, { any: 1 });
  assert.equal((await save('joinedProject', '')).status, 200);
  assert.equal((await admin.get(`/api/admin/applications/${id}`)).joined_project, null);
});

test('the list finds applications by part of a current name or the contact, treating % and _ literally', async () => {
  const env = environment();
  await apply(env, { name: '张三', contact: 'zhang_wechat' });
  await apply(env, { name: '李四', contact: 'li@example.invalid' });
  await apply(env, { name: '100%努力', contact: 'zhangXwechat' });
  const admin = await signedIn(env);
  const found = async (q, extra = '') => (await admin.get(`/api/admin/applications?q=${encodeURIComponent(q)}${extra}`)).items.map((item) => item.name).sort();
  assert.deepEqual(await found('张'), ['张三']);
  assert.deepEqual(await found('EXAMPLE'), ['李四']);
  assert.deepEqual(await found('zhang_'), ['张三']);
  assert.deepEqual(await found('%'), ['100%努力']);
  assert.deepEqual(await found('没有这个人'), []);
  assert.deepEqual(await found('  '), ['100%努力', '张三', '李四']);
  // A search looks inside the filters that come with it, not past them.
  assert.deepEqual(await found('zhang', '&status=new'), ['100%努力', '张三']);
  assert.deepEqual(await found('zhang', '&status=contacted'), []);
  assert.deepEqual(await found('zhang', '&status=new&role=design'), []);
  const { id } = (await admin.get('/api/admin/applications?q=李四')).items[0];
  await admin.send(`/api/admin/applications/${id}/field`, { method: 'POST', body: { field: 'name', value: '李思' } });
  // The admin's own name for the applicant is a separate field and still reads 李四.
  assert.deepEqual(await found('李四'), ['李思']);
  await admin.send(`/api/admin/applications/${id}/field`, { method: 'POST', body: { field: 'realName', value: '李思' } });
  assert.deepEqual(await found('李四'), []);
  assert.deepEqual(await found('李思'), ['李思']);
});

test('status changes, notes and note deletions record which signed-in user made them', async () => {
  const env = environment();
  await apply(env);
  const admin = await signedIn(env);
  const [{ id }] = (await admin.get('/api/admin/applications')).items;
  await admin.send(`/api/admin/applications/${id}/status`, { method: 'POST', body: { status: 'left' } });
  await admin.send(`/api/admin/applications/${id}/notes`, { method: 'POST', body: { body: '备注' } });
  const [note] = (await admin.get(`/api/admin/applications/${id}`)).notes;
  await admin.send(`/api/admin/applications/${id}/notes/${note.id}`, { method: 'DELETE' });
  const owner = (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(OWNER).first()).id;
  assert.deepEqual(await env.DB.prepare('SELECT status, created_by FROM status_events').first(), { status: 'left', created_by: owner });
  assert.deepEqual(await env.DB.prepare('SELECT created_by, deleted_by FROM notes').first(), { created_by: owner, deleted_by: owner });
  assert.equal((await admin.get('/api/admin/meta')).statuses.left, '已退出');
});

test('deleting removes the record, notes, history and resume file, and only that application', async () => {
  const env = environment();
  await apply(env, { name: '删除' });
  await apply(env, { name: '保留', contact: 'keep' });
  const admin = await signedIn(env);
  const items = (await admin.get('/api/admin/applications')).items;
  const { id } = items.find((item) => item.name === '删除');
  await admin.send(`/api/admin/applications/${id}/status`, { method: 'POST', body: { status: 'rejected' } });
  await admin.send(`/api/admin/applications/${id}/notes`, { method: 'POST', body: { body: '备注' } });
  assert.equal((await admin.send(`/api/admin/applications/${id}`, { method: 'DELETE' })).status, 200);
  for (const path of ['', '/resume']) assert.equal((await admin.send(`/api/admin/applications/${id}${path}`)).status, 404);
  for (const table of ['notes', 'status_events']) assert.equal((await env.DB.prepare(`SELECT COUNT(*) AS total FROM ${table}`).first()).total, 0);
  assert.deepEqual((await env.DB.prepare('SELECT application_id FROM application_roles').all()).results.length, 1);
  assert.equal(env.FILES.objects.size, 1);
  assert.deepEqual((await admin.get('/api/admin/applications')).items.map((item) => item.name), ['保留']);
  assert.equal((await admin.get('/api/admin/stats')).total, 1);
});

test('statistics count projects, roles, Beijing weeks, stages reached and time to first contact', () => {
  const application = (id, submitted_at, project, status) => ({ id, submitted_at, project, status });
  const stats = computeStats({
    applications: [
      application('a', '2026-11-29T15:59:59Z', 'any', 'joined'),      // Sunday 23:59 Beijing: week of 11-23
      application('b', '2026-11-29T16:00:00Z', 'stadium', 'contacted'), // Monday 00:00 Beijing: week of 11-30
      application('c', '2026-12-02T00:00:00Z', 'stadium', 'new'),
      application('d', '2026-12-03T00:00:00Z', 'any', 'new'),
    ],
    roles: [{ application_id: 'a', role: 'dev' }, { application_id: 'a', role: 'design' }, { application_id: 'b', role: 'dev' }],
    events: [
      { application_id: 'a', status: 'joined', first_at: '2026-11-30T00:00:00Z' },
      { application_id: 'b', status: 'contacted', first_at: '2026-11-29T18:00:00Z' },
      { application_id: 'c', status: 'contacted', first_at: '2026-12-02T06:00:00Z' },
      { application_id: 'c', status: 'new', first_at: '2026-12-02T07:00:00Z' },
      { application_id: 'd', status: 'rejected', first_at: '2026-12-03T01:00:00Z' },
    ],
  });
  assert.deepEqual(stats, {
    total: 4, byProject: { any: 2, stadium: 2 }, byRole: { dev: 2, design: 1 }, byStatus: { joined: 1, contacted: 1, new: 2 },
    byWeek: [{ week: '2026-11-23', total: 1 }, { week: '2026-11-30', total: 3 }],
    reached: { contacted: 3, interviewing: 1, joined: 1 }, medianHoursToContact: 4,
  });
  assert.equal(computeStats({ applications: [], roles: [], events: [] }).medianHoursToContact, null);
  // Someone who left had joined, even when that step was never recorded.
  assert.deepEqual(computeStats({ applications: [application('x', '2026-12-01T00:00:00Z', 'any', 'left')], roles: [], events: [{ application_id: 'x', status: 'left', first_at: '2026-12-05T00:00:00Z' }] }).reached, { contacted: 1, interviewing: 1, joined: 1 });
});

test('statistics agree with the list under the same date range', async () => {
  const env = environment();
  await apply(env, { project: 'stadium', roles: ['dev', 'design'] }, { now: new Date('2026-12-01T03:00:00Z') });
  await apply(env, { project: 'any', roles: ['dev'] }, { now: new Date('2026-12-05T03:00:00Z') });
  const admin = await signedIn(env);
  for (const query of ['', 'from=2026-12-02', 'to=2026-12-01', 'from=2026-12-06']) {
    const [list, stats] = [await admin.get(`/api/admin/applications?${query}`), await admin.get(`/api/admin/stats?${query}`)];
    assert.equal(stats.total, list.total);
    for (const project of ['any', 'stadium']) assert.equal(stats.byProject[project] || 0, (await admin.get(`/api/admin/applications?${query}&project=${project}`)).total);
    for (const role of ['dev', 'design']) assert.equal(stats.byRole[role] || 0, (await admin.get(`/api/admin/applications?${query}&role=${role}`)).total);
  }
});
