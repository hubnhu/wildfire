import { site, termsVersion } from '../src/lib/content.mjs';
import { ApplicationError, validateApplication } from './validation.mjs';
import { sendApplicationEmail } from './email.mjs';
import { handleAdmin } from './admin.mjs';
import { handleSubmission } from './submission.mjs';
import { FAILURE, limitedFormData, overLimit, refusal, reply as formReply, trapped } from './form.mjs';
import { deleteApplication, insertApplication, markNotified, resumeQuotaAvailable } from './db.mjs';

const PAGE = { title: '野火申请表', heading: '收到了', receipt: site.applicationSuccess, home: ['/', '回到首页'], back: ['/apply', '申请加入'], wrongType: '请使用申请表提交。' };
const reply = (...answer) => formReply(PAGE, ...answer);

// Environments share one account-wide free tier, so the test site sets a smaller cap than the built-in one.
function resumeLimits(env) {
  const megabytes = Number(env.RESUME_STORAGE_MAX_MB);
  return Number.isFinite(megabytes) && megabytes >= 0 && env.RESUME_STORAGE_MAX_MB !== undefined && env.RESUME_STORAGE_MAX_MB !== '' ? { total: megabytes * 1024 * 1024 } : {};
}

export async function handleApply(request, env, dependencies = {}) {
  const refused = refusal(PAGE, request);
  if (refused) return refused;
  try {
    const limited = await overLimit(PAGE, request, env, 'apply');
    if (limited) return limited;
    const form = await limitedFormData(request, site.resumeMaxMb, `简历不能超过 ${site.resumeMaxMb}MB。`);
    if (trapped(form)) return reply(request, 400, FAILURE);
    const application = await validateApplication(form);
    const version = dependencies.version ?? termsVersion;
    if (!version || env.TERMS_VERSION !== version || Number(env.RESUME_MAX_MB) !== site.resumeMaxMb) return reply(request, 503, FAILURE);
    if (application.termsVersion !== version) return reply(request, 409, '参与须知已更新，请重新阅读并勾选同意后再提交。', false, { termsVersion: version });
    if (!env.DB) return reply(request, 503, FAILURE);
    const now = dependencies.now ?? new Date();
    const id = crypto.randomUUID();
    // Past the free-tier guard or on a storage error, the resume travels only as the email attachment.
    let resumeKey = null;
    try {
      if (env.FILES && await resumeQuotaAvailable(env.DB, application.resume.size, now, dependencies.resumeLimits ?? resumeLimits(env))) {
        const key = `resumes/${crypto.randomUUID()}`;
        await env.FILES.put(key, await application.resume.arrayBuffer());
        resumeKey = key;
      }
    } catch { resumeKey = null; }
    try {
      await insertApplication(env.DB, {
        id, submittedAt: now.toISOString(), name: application.name, contact: application.contact, applicantStatus: application.status, project: application.project,
        roles: application.roleIds, time: application.time, work: application.work, why: application.why, termsVersion: version,
        resumeName: application.resume.name, resumeSize: application.resume.size, resumeKey,
      });
    } catch (error) {
      if (resumeKey) await env.FILES.delete(resumeKey).catch(() => {});
      throw error;
    }
    try {
      await sendApplicationEmail(application, version, env, dependencies.fetcher, now);
    } catch (error) {
      // The stored record keeps the application, so a delivery failure is not the applicant's problem.
      // Without a stored resume the email was its only copy, and missing email settings must stay loud.
      if (resumeKey && error?.message !== 'email_not_configured') return reply(request, 200, '', true);
      await deleteApplication(env.DB, id);
      if (resumeKey) await env.FILES.delete(resumeKey).catch(() => {});
      throw error;
    }
    // A failed mark only leaves the email time unrecorded; the application itself is saved.
    await markNotified(env.DB, id, now).catch(() => {});
    return reply(request, 200, '', true);
  } catch (error) {
    if (error instanceof ApplicationError) return reply(request, error.status, error.message);
    // Do not expose/log exceptions or responses containing applicant information.
    return reply(request, 502, FAILURE);
  }
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/api/apply') return handleApply(request, env);
    if (path === '/api/submit') return handleSubmission(request, env);
    if (/^\/(api\/)?admin(\/|$)/.test(path)) return handleAdmin(request, env);
    if (path.startsWith('/api/')) return new Response(null, { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
