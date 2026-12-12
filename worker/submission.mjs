// Project submissions: checked, then sent to the owner's inbox as one email. Nothing is stored.
import { site, submissionFileMaxMb, supportOptions, termsVersion } from '../src/lib/content.mjs';
import { ApplicationError, documentProblem, scalar, unsafeFileName } from './validation.mjs';
import { consentRecord, emailPattern, sendEmail } from './email.mjs';
import { FAILURE, limitedFormData, overLimit, refusal, reply as formReply, trapped } from './form.mjs';

const PAGE = {
  title: '野火项目提交', heading: '项目提交成功', receipt: site.submissionSuccess,
  home: ['/', '返回首页'], back: ['/submit', '返回提交表单'], wrongType: '请使用提交表单提交。',
};
const reply = (...answer) => formReply(PAGE, ...answer);
const TOO_LARGE = `文件不能超过${submissionFileMaxMb}MB，较大的材料可以填写链接`;
const WRONG_FILE = '请上传PDF、PPT/PPTX、DOC/DOCX类型文件';
const SAME_REQUEST = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Every problem is reported at once, keyed by form field, so the page can mark each field.
async function validateSubmission(form) {
  const errors = {};
  const line = (name, maxLength, missing) => {
    const value = scalar(form, name, maxLength);
    if (/[\r\n]/.test(value)) throw new ApplicationError('请检查填写内容。');
    if (!value) errors[name] = missing;
    return value;
  };
  const name = line('name', 100, '请填写你的名字');
  const email = line('email', 200, '请填写联系邮箱');
  if (email && !emailPattern.test(email)) errors.email = '请填写有效的邮箱地址';
  const projectName = line('projectName', 100, '请填写项目名称');
  const support = scalar(form, 'support', 20);
  if (!Object.hasOwn(supportOptions, support)) errors.support = '请选择希望获得的支持';
  const summary = scalar(form, 'summary', 5000);
  if (!summary) errors.summary = '请填写项目简介';
  const links = scalar(form, 'links', 2000);
  // A browser sends an empty unnamed part when no file was chosen.
  const files = form.getAll('file').filter((file) => typeof file === 'string' || file.name || file.size);
  const file = files[0] ?? null;
  if (files.length > 1) errors.file = '最多上传1个文件';
  else if (file && (typeof file === 'string' || unsafeFileName(file.name))) errors.file = WRONG_FILE;
  else if (file && file.size > submissionFileMaxMb * 1024 * 1024) errors.file = TOO_LARGE;
  else if (file && await documentProblem(file, ['pdf', 'ppt', 'pptx', 'doc', 'docx'])) errors.file = WRONG_FILE;
  if (scalar(form, 'tos', 10) !== 'yes') errors.tos = '请勾选参与须知';
  const requestId = scalar(form, 'requestId', 36);
  if (requestId && !SAME_REQUEST.test(requestId)) throw new ApplicationError('请检查填写内容。');
  return { errors, submission: { name, email, projectName, support, summary, links, file, requestId, termsVersion: scalar(form, 'termsVersion', 100) } };
}

function formatSubmissionEmail(submission, version, now) {
  const text = [
    `你的名字：${submission.name}`,
    `联系邮箱：${submission.email}`,
    `项目名称：${submission.projectName}`,
    `希望获得的支持：${supportOptions[submission.support]}`,
    `项目简介：${submission.summary}`,
    `项目补充文件：${submission.file?.name ?? '未上传'}`,
    `项目补充链接：${submission.links || '未填写'}`,
    ...consentRecord(version, now),
  ].join('\n');
  return { subject: `【野火项目提交】${submission.name} · ${submission.projectName}`, text };
}

export async function handleSubmission(request, env, dependencies = {}) {
  const refused = refusal(PAGE, request);
  if (refused) return refused;
  try {
    const limited = await overLimit(PAGE, request, env, 'submit');
    if (limited) return limited;
    const form = await limitedFormData(request, submissionFileMaxMb, TOO_LARGE);
    if (trapped(form)) return reply(request, 400, FAILURE);
    const { errors, submission } = await validateSubmission(form);
    const [first] = Object.values(errors);
    if (first) return reply(request, 400, first, false, { errors });
    const version = dependencies.version ?? termsVersion;
    if (!version || env.TERMS_VERSION !== version) return reply(request, 503, FAILURE);
    if (submission.termsVersion !== version) return reply(request, 409, '参与须知已更新，请重新阅读并勾选同意后再提交。', false, { termsVersion: version });
    // Success means the mail provider accepted the request; with nothing stored, a failed send is a failed submission.
    await sendEmail(env, {
      ...formatSubmissionEmail(submission, version, dependencies.now ?? new Date()),
      replyTo: submission.email, file: submission.file, senderName: '野火项目提交',
      // The page sends one id per press of the button, so a request the network delivers twice is mailed once.
      idempotencyKey: submission.requestId ? `project-submission/${submission.requestId.toLowerCase()}` : undefined,
    }, dependencies.fetcher);
    return reply(request, 200, '', true);
  } catch (error) {
    if (error instanceof ApplicationError) return reply(request, error.status, error.message);
    // Do not expose/log exceptions or responses containing submitted information.
    return reply(request, 502, FAILURE);
  }
}
