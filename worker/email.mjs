import { Buffer } from 'node:buffer';
import { documentContentType } from './validation.mjs';

export const emailPattern = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

// The three closing lines are the record of consent; every form's email ends with them.
export function consentRecord(version, now) {
  const beijing = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(now);
  const utc = now.toISOString().replace('T', ' ').slice(0, 19);
  return ['', '已勾选同意参与须知：是', `参与须知最后更新：${version}`, `提交时间（北京时间）：${beijing}（UTC ${utc}）`];
}

export function formatApplicationEmail(application, version, now = new Date()) {
  const text = [
    `怎么称呼你：${application.name}`,
    `联系方式：${application.contact}`,
    `你现在的状态：${application.statusLabel}`,
    `想加入哪个项目：${application.projectName}`,
    `想做的岗位：${application.roles.join('、') || '未填写'}`,
    `简历：${application.resume.name}`,
    `每周大概能投入多少时间：${application.time}`,
    `你做过的东西：${application.work || '未填写'}`,
    `为什么想来：${application.why || '未填写'}`,
    ...consentRecord(version, now),
  ].join('\n');
  return { subject: `【野火申请】${application.name} · ${application.projectName}`, text };
}

// From and To are fixed on the server. `senderName` renames the sender without changing its address; `file` is the
// one attachment, if any; `idempotencyKey` makes the provider send a repeated request only once.
export async function sendEmail(env, { subject, text, replyTo, file, senderName, idempotencyKey }, fetcher = fetch) {
  const staging = env.STAGING === '1';
  const apiKey = staging ? env.STAGING_EMAIL_API_KEY : env.EMAIL_API_KEY;
  const sender = staging ? env.STAGING_EMAIL_FROM : env.EMAIL_FROM;
  const to = staging ? [...new Set((env.STAGING_APPLY_TO_EMAILS ?? '').split(',').map((address) => address.trim()))] : [env.APPLY_TO_EMAIL ?? ''];
  if (env.EMAIL_PROVIDER !== 'resend' || !apiKey || !sender || to.length > 50 || to.some((address) => !emailPattern.test(address))) throw new Error('email_not_configured');
  const from = senderName ? `${senderName} <${(sender.match(/<([^<>]+)>\s*$/)?.[1] ?? sender).trim()}>` : sender;
  const attachments = file ? [{ filename: file.name, content: Buffer.from(await file.arrayBuffer()).toString('base64'), content_type: documentContentType(file.name) }] : [];
  const response = await fetcher('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({
      from, to, subject: staging ? `[测试] ${subject}` : subject, text,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(attachments.length ? { attachments } : {}),
    }),
    signal: AbortSignal.timeout(30000),
  });
  // Never log the provider response; it may contain submitted information.
  if (!response.ok) throw new Error('email_send_failed');
  const result = await response.json();
  if (typeof result.id !== 'string' || !result.id) throw new Error('email_send_failed');
}

export async function sendApplicationEmail(application, version, env, fetcher = fetch, now = new Date()) {
  // Contact also accepts WeChat IDs. Only a single plain email address can be a reply header.
  const replyTo = emailPattern.test(application.contact) ? application.contact : undefined;
  await sendEmail(env, { ...formatApplicationEmail(application, version, now), replyTo, file: application.resume }, fetcher);
}
