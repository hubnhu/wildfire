import { projects, roles, roleNames, site, statusOptions } from '../src/lib/content.mjs';
import { currentSession, finishLogin, logout, startLogin } from './auth.mjs';
import { STATUSES, PAGE_SIZE, addNote, deleteApplication, correctField, deleteNote, getApplication, listApplications, setAdminField, setStatus, statsRows } from './db.mjs';
import { ApplicationError, validateProfile } from './validation.mjs';

const FAILED = '操作没有成功，请稍后再试。';
// Admin addresses carry record ids, so no admin response lets the browser pass its address on as a referrer.
const PRIVATE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const json = (status, body) => Response.json(body, { status, headers: PRIVATE });
const fail = (status, message) => json(status, { ok: false, message });
const redirect = (location) => new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
// Request field name → [validateProfile key, database column].
const CORRECTIONS = { name: ['name', 'name'], contact: ['contact', 'contact'], applicantStatus: ['status', 'applicant_status'], time: ['time', 'time'] };
const resumeTypes = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

// Dates in the admin UI are Beijing calendar days; the database stores UTC.
function dayRange(params) {
  const day = (name) => { const value = params.get(name) || ''; return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00+08:00`)) ? value : ''; };
  const from = day('from');
  const to = day('to');
  return {
    from: from ? new Date(`${from}T00:00:00+08:00`).toISOString() : '',
    to: to ? new Date(Date.parse(`${to}T00:00:00+08:00`) + 24 * 60 * 60 * 1000).toISOString() : '',
  };
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export function computeStats({ applications, roles: roleRows, events }) {
  const count = (keys) => { const totals = {}; for (const key of keys) totals[key] = (totals[key] || 0) + 1; return totals; };
  const weeks = count(applications.map(({ submitted_at }) => {
    // Monday of the Beijing week containing the submission.
    const local = new Date(Date.parse(submitted_at) + 8 * 60 * 60 * 1000);
    local.setUTCDate(local.getUTCDate() - ((local.getUTCDay() + 6) % 7));
    return local.toISOString().slice(0, 10);
  }));
  const reachedBy = new Map();
  for (const { application_id, status, first_at } of events) {
    if (!reachedBy.has(application_id)) reachedBy.set(application_id, {});
    reachedBy.get(application_id)[status] = first_at;
  }
  // Reaching a later stage implies the earlier ones, even when a step was skipped.
  const order = ['contacted', 'interviewing', 'joined', 'left'];
  const reached = Object.fromEntries(order.slice(0, 3).map((stage, index) => [stage, [...reachedBy.values()].filter((seen) => order.slice(index).some((later) => seen[later])).length]));
  const submitted = new Map(applications.map(({ id, submitted_at }) => [id, Date.parse(submitted_at)]));
  const hours = [...reachedBy].filter(([, seen]) => seen.contacted).map(([id, seen]) => (Date.parse(seen.contacted) - submitted.get(id)) / 3600000);
  return {
    total: applications.length,
    byProject: count(applications.map(({ project }) => project)),
    byRole: count(roleRows.map(({ role }) => role)),
    byStatus: count(applications.map(({ status }) => status)),
    byWeek: Object.entries(weeks).sort(([a], [b]) => a.localeCompare(b)).map(([week, total]) => ({ week, total })),
    reached,
    medianHoursToContact: median(hours),
  };
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > 20000) return null;
  try { const body = JSON.parse(text); return body && typeof body === 'object' ? body : null; } catch { return null; }
}

async function api(request, env, session, path, dependencies) {
  const url = new URL(request.url);
  const { method } = request;
  const now = dependencies.now ?? new Date();
  if (path === '/api/admin/logout' && method === 'POST') {
    const response = await logout(request, env, session);
    response.headers.set('Referrer-Policy', PRIVATE['Referrer-Policy']);
    return response;
  }
  if (path === '/api/admin/meta' && method === 'GET') {
    return json(200, {
      email: session.email, statuses: STATUSES, applicantStatuses: statusOptions, pageSize: PAGE_SIZE,
      projects: [{ slug: 'any', name: site.generalApplicationLabel }, ...projects.map(({ slug, name }) => ({ slug, name }))],
      roles: roles.map(({ id, name }) => ({ id, name })),
    });
  }
  if (path === '/api/admin/applications' && method === 'GET') {
    const params = url.searchParams;
    const page = Math.max(1, Math.min(100000, Number.parseInt(params.get('page') || '1', 10) || 1));
    return json(200, await listApplications(env.DB, { project: params.get('project') || '', status: params.get('status') || '', role: params.get('role') || '', q: (params.get('q') || '').trim().slice(0, 200), ...dayRange(params) }, page));
  }
  if (path === '/api/admin/stats' && method === 'GET') return json(200, computeStats(await statsRows(env.DB, dayRange(url.searchParams))));

  const match = path.match(/^\/api\/admin\/applications\/([0-9a-f-]{36})(?:\/(status|notes|resume|field)(?:\/([0-9a-f-]{36}))?)?$/);
  if (!match) return fail(404, '没有找到。');
  const [, id, action, noteId] = match;
  const application = await getApplication(env.DB, id);
  if (!application) return fail(404, '没有找到这条申请。');
  if (!action && method === 'GET') return json(200, application);
  if (!action && method === 'DELETE') {
    // File first: a failure leaves the record visible so the deletion can be retried.
    if (application.resume_key) await env.FILES.delete(application.resume_key);
    await deleteApplication(env.DB, id);
    return json(200, { ok: true });
  }
  if (noteId) {
    if (action !== 'notes') return fail(404, '没有找到。');
    if (method !== 'DELETE') return fail(405, '不支持这个操作。');
    return await deleteNote(env.DB, id, noteId, now, session.user_id) ? json(200, { ok: true }) : fail(404, '没有找到这条备注。');
  }
  if (action === 'field' && method === 'POST') {
    const body = await readJson(request);
    const value = body?.value;
    if (Object.hasOwn(CORRECTIONS, body?.field ?? '')) {
      // One field changes; the whole profile is checked by the application form's own rules.
      const [key, column] = CORRECTIONS[body.field];
      let profile;
      try { profile = validateProfile({ name: application.name, contact: application.contact, time: application.time, status: application.applicant_status, [key]: value }); }
      catch (error) { if (error instanceof ApplicationError) return fail(400, error.message); throw error; }
      if (profile[key] !== application[column]) await correctField(env.DB, application, column, profile[key], now, session.user_id);
      return json(200, { ok: true });
    }
    if (body?.field === 'joinedProject' || body?.field === 'joinedRole') {
      const known = body.field === 'joinedProject' ? projects.some((project) => project.slug === value) : Object.hasOwn(roleNames, typeof value === 'string' ? value : '');
      if (value !== '' && !known) return fail(400, body.field === 'joinedProject' ? '请选择有效的项目。' : '请选择有效的岗位。');
      await setAdminField(env.DB, id, body.field === 'joinedProject' ? 'joined_project' : 'joined_role', value);
      return json(200, { ok: true });
    }
    if (body?.field === 'realName') {
      // Its own field with the rules of a name. It started as the submitted name and has no tie to it since.
      let realName;
      try { realName = validateProfile({ name: value, contact: application.contact, time: application.time, status: application.applicant_status }).name; }
      catch (error) { if (error instanceof ApplicationError) return fail(400, error.message); throw error; }
      await setAdminField(env.DB, id, 'real_name', realName);
      return json(200, { ok: true });
    }
    return fail(400, '这一项不能修改。');
  }
  if (action === 'status' && method === 'POST') {
    const body = await readJson(request);
    if (!body || !Object.hasOwn(STATUSES, body.status)) return fail(400, '请选择有效的状态。');
    if (body.status !== application.status) await setStatus(env.DB, id, body.status, now, session.user_id);
    return json(200, { ok: true });
  }
  if (action === 'notes' && method === 'POST') {
    const body = await readJson(request);
    const note = typeof body?.body === 'string' ? body.body.trim() : '';
    if (!note || note.length > 5000) return fail(400, '备注不能为空，且不超过 5000 字。');
    await addNote(env.DB, id, note, now, session.user_id);
    return json(200, { ok: true });
  }
  if (action === 'resume' && method === 'GET') {
    const object = application.resume_key ? await env.FILES.get(application.resume_key) : null;
    if (!object) return fail(404, '后台没有保存这份简历，请在申请邮件的附件中查看。');
    const extension = application.resume_name.split('.').pop().toLowerCase();
    return new Response(object.body, { headers: {
      ...PRIVATE, 'Content-Type': resumeTypes[extension] || 'application/octet-stream',
      // Only a PDF may open in the browser; Word files are always downloaded.
      'Content-Disposition': `${extension === 'pdf' && url.searchParams.has('view') ? 'inline' : 'attachment'}; filename="resume.${extension}"; filename*=UTF-8''${encodeURIComponent(application.resume_name)}`,
    } });
  }
  return fail(405, '不支持这个操作。');
}

async function page(request, env) {
  const response = await env.ASSETS.fetch(request);
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Robots-Tag', 'noindex');
  headers.set('Referrer-Policy', PRIVATE['Referrer-Policy']);
  return new Response(response.body, { status: response.status, headers });
}

// Every admin page and API passes through here, on any hostname the Worker answers.
export async function handleAdmin(request, env, dependencies = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '/admin/auth/google') return startLogin(request, env);
  if (path === '/admin/auth/callback') return finishLogin(request, env, dependencies);
  let session;
  try { session = await currentSession(request, env, dependencies.now); }
  catch {
    // The session lives in the database; without it nobody can be let in, and a redirect to the login page would loop.
    if (path.startsWith('/api/')) return fail(500, FAILED);
    return new Response('后台暂时无法使用，请稍后再试。', { status: 503, headers: { ...PRIVATE, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  if (path.startsWith('/api/')) {
    if (!session) return fail(401, '请先登录。');
    const origin = request.headers.get('Origin');
    if (!['GET', 'HEAD'].includes(request.method) && origin !== url.origin) return fail(403, '请求来源无效。');
    try { return await api(request, env, session, path, dependencies); }
    // Do not log: errors may carry applicant information.
    catch { return fail(500, FAILED); }
  }
  if (path === '/admin/login') return session ? redirect('/admin') : page(request, env);
  return session ? page(request, env) : redirect('/admin/login');
}
