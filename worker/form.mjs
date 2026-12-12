// What the public form endpoints share: request checks, a bounded body read, and one answer in JSON or plain HTML.
import { ApplicationError } from './validation.mjs';

export const FAILURE = '提交没有成功，请稍后再试。';
const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// `page` words the HTML a browser without JavaScript gets: title, success heading and receipt, and the two links.
export function reply(page, request, status, message, ok = false, extra = {}) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if ((request.headers.get('Accept') || '').includes('text/html')) {
    const [href, label] = ok ? page.home : page.back;
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${page.title}</title><link rel="stylesheet" href="/response.css"></head><body><main><h1>${ok ? page.heading : escapeHtml(message)}</h1>${ok ? `<p>${escapeHtml(page.receipt)}</p>` : ''}<a href="${href}">${label}</a></main></body></html>`;
    return new Response(html, { status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
  }
  return Response.json({ ok, message, ...extra }, { status, headers });
}

// Only a same-origin multipart POST is a form submission.
export function refusal(page, request) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
  const origin = request.headers.get('Origin');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if ((origin && origin !== new URL(request.url).origin) || fetchSite === 'cross-site') return reply(page, request, 403, FAILURE);
  if (!/^multipart\/form-data\s*;/i.test(request.headers.get('Content-Type') || '')) return reply(page, request, 415, page.wrongType);
  return null;
}

// Platform counters are per Cloudflare location, not global accounting. Each form counts on its own.
export async function overLimit(page, request, env, form) {
  if (!env.APPLY_RATE_LIMITER) return reply(page, request, 503, FAILURE);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const { success } = await env.APPLY_RATE_LIMITER.limit({ key: `${form}:${ip}` });
  return success ? null : reply(page, request, 429, '提交过于频繁，请稍后再试。');
}

// The hidden trap field stays empty for people.
export const trapped = (form) => form.getAll('website').some((value) => typeof value !== 'string' || value.trim());

export async function limitedFormData(request, maxMb, tooLarge) {
  const max = maxMb * 1024 * 1024 + 128 * 1024;
  const length = request.headers.get('Content-Length');
  if (length && (!/^\d+$/.test(length) || Number(length) > max)) throw new ApplicationError(tooLarge, 413);
  if (!request.body) throw new ApplicationError('请填写所有必填项。');
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) { await reader.cancel(); throw new ApplicationError(tooLarge, 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.byteLength; }
  try { return await new Response(bytes, { headers: { 'Content-Type': request.headers.get('Content-Type') } }).formData(); }
  catch { throw new ApplicationError('请检查填写内容。'); }
}
