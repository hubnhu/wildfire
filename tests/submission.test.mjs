import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';
import { handleSubmission } from '../worker/submission.mjs';
import { termsVersion } from '../src/lib/content.mjs';

const VERSION = termsVersion;
const NOW = new Date('2026-12-11T11:30:00.000Z');
const MB = 1024 * 1024;
const pdf = (size = 40, name = '合成计划书.pdf') => {
  const bytes = Buffer.alloc(size, 0x20); bytes.write('%PDF-1.4\n');
  return new File([bytes], name, { type: 'application/pdf' });
};
// A stored (uncompressed) ZIP holding the named empty entries, enough for the directory check.
const zip = (...names) => {
  const local = []; const central = []; let offset = 0;
  for (const name of names) {
    const title = Buffer.from(name);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(header, title); central.push(entry, title); offset += 30 + title.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
};
const fields = { name: '合成提交人甲', email: 'submitter@example.invalid', projectName: '合成项目', support: 'partners', summary: '第一行\n第二行', links: 'https://example.invalid/a\nhttps://example.invalid/b', tos: 'yes', termsVersion: VERSION };
const form = (overrides = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides })) if (value !== undefined) data.set(key, value);
  return data;
};
const request = (body = form(), headers = {}) => new Request('https://wildfire.example/api/submit', { method: 'POST', body, headers: { Accept: 'application/json', Origin: 'https://wildfire.example', ...headers } });
const environment = () => ({
  EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 'test-only', EMAIL_FROM: '野火申请 <forms@wildfire.example>', APPLY_TO_EMAIL: 'owner@example.invalid', TERMS_VERSION: VERSION, RESUME_MAX_MB: '5',
  APPLY_RATE_LIMITER: { limit: async () => ({ success: true }) },
});
const successful = async () => Response.json({ id: 'test-message' });
const options = { version: VERSION, now: NOW, fetcher: successful };
// Runs one submission and returns the answer with every email request it caused.
const submit = async (body, env = environment(), headers) => {
  const calls = [];
  const response = await handleSubmission(request(body, headers), env, { ...options, fetcher: async (url, init) => { calls.push({ url, init }); return successful(); } });
  return { response, calls, mail: calls[0] && JSON.parse(calls[0].init.body) };
};

test('a complete submission sends one email: renamed sender, reply to the submitter, the fields in order, the file attached', async () => {
  const body = form(); body.set('file', pdf());
  const { response, calls, mail } = await submit(body);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, message: '' });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(mail.from, '野火项目提交 <forms@wildfire.example>');
  assert.deepEqual(mail.to, ['owner@example.invalid']);
  assert.equal(mail.reply_to, 'submitter@example.invalid');
  assert.equal(mail.subject, '【野火项目提交】合成提交人甲 · 合成项目');
  assert.equal(mail.text, [
    '你的名字：合成提交人甲',
    '联系邮箱：submitter@example.invalid',
    '项目名称：合成项目',
    '希望获得的支持：自己能够牵头推进，希望找到感兴趣的参与伙伴。',
    // A form sends line breaks as CRLF; the email keeps them as received.
    '项目简介：第一行\r\n第二行',
    '项目补充文件：合成计划书.pdf',
    '项目补充链接：https://example.invalid/a\r\nhttps://example.invalid/b',
    '',
    '已勾选同意参与须知：是',
    `参与须知最后更新：${VERSION}`,
    '提交时间（北京时间）：2026-12-11 19:30:00（UTC 2026-12-11 11:30:00）',
  ].join('\n'));
  assert.equal(mail.attachments.length, 1);
  assert.equal(mail.attachments[0].filename, '合成计划书.pdf');
  assert.equal(mail.attachments[0].content_type, 'application/pdf');
  assert.deepEqual(Buffer.from(mail.attachments[0].content, 'base64'), Buffer.from(await pdf().arrayBuffer()));
});

test('without a file or links the email says so and carries no attachment', async () => {
  const body = form({ links: '', support: 'lead' });
  // What a browser sends for an untouched file input.
  body.set('file', new File([], ''));
  const { response, mail } = await submit(body);
  assert.equal(response.status, 200);
  assert.match(mail.text, /^希望获得的支持：有项目想法，希望有人协助牵头推进。$/m);
  assert.match(mail.text, /^项目补充文件：未上传\n项目补充链接：未填写$/m);
  assert.equal('attachments' in mail, false);
});

test('a sender configured as a bare address is still renamed', async () => {
  const { mail } = await submit(form(), { ...environment(), EMAIL_FROM: 'forms@wildfire.example' });
  assert.equal(mail.from, '野火项目提交 <forms@wildfire.example>');
});

test('staging mails the configured testers with a labeled subject', async () => {
  const { mail, calls } = await submit(form(), { ...environment(), STAGING: '1', STAGING_EMAIL_API_KEY: 'staging-test-only', STAGING_EMAIL_FROM: 'staging@wildfire.example', STAGING_APPLY_TO_EMAILS: 'qa1@example.invalid, qa2@example.invalid' });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer staging-test-only');
  assert.deepEqual(mail.to, ['qa1@example.invalid', 'qa2@example.invalid']);
  assert.equal(mail.from, '野火项目提交 <staging@wildfire.example>');
  assert.equal(mail.subject, '[测试] 【野火项目提交】合成提交人甲 · 合成项目');
});

test('the id of one press reaches the mail provider as its idempotency key; a submission without one has none', async () => {
  const withId = await submit(form({ requestId: '0F8FAD5B-D9CB-469F-A165-70867728950E' }));
  assert.equal(withId.calls[0].init.headers['Idempotency-Key'], 'project-submission/0f8fad5b-d9cb-469f-a165-70867728950e');
  const without = await submit(form());
  assert.equal('Idempotency-Key' in without.calls[0].init.headers, false);
  const invented = await submit(form({ requestId: 'not-an-id' }));
  assert.equal(invented.response.status, 400);
  assert.equal(invented.calls.length, 0);
});

test('every missing or wrong field is reported at once, in form order, and nothing is sent', async () => {
  const { response, calls } = await submit(form({ name: '  ', email: '', projectName: '\n', support: undefined, summary: ' \n ', tos: undefined }));
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
  const result = await response.json();
  assert.equal(result.ok, false);
  assert.equal(result.message, '请填写你的名字');
  assert.deepEqual(Object.entries(result.errors), [
    ['name', '请填写你的名字'], ['email', '请填写联系邮箱'], ['projectName', '请填写项目名称'],
    ['support', '请选择希望获得的支持'], ['summary', '请填写项目简介'], ['tos', '请勾选参与须知'],
  ]);
});

for (const [label, overrides, errors] of [
  ['an email without a domain', { email: 'submitter@' }, { email: '请填写有效的邮箱地址' }],
  ['two addresses in the email field', { email: 'a@example.invalid, b@example.invalid' }, { email: '请填写有效的邮箱地址' }],
  ['an invented support option', { support: 'money' }, { support: '请选择希望获得的支持' }],
  ['consent sent as anything but yes', { tos: 'no' }, { tos: '请勾选参与须知' }],
]) test(`rejects ${label}`, async () => {
  const { response, calls } = await submit(form(overrides));
  assert.equal(response.status, 400);
  assert.deepEqual((await response.json()).errors, errors);
  assert.equal(calls.length, 0);
});

const WRONG_FILE = '请上传PDF、PPT/PPTX、DOC/DOCX类型文件';
const office = { ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
for (const [label, file, expected] of [
  ['a real PowerPoint 97 file', new File([Buffer.from('d0cf11e0a1b11ae1', 'hex')], '合成介绍.ppt', { type: office.ppt }), null],
  ['a PPTX holding a presentation', new File([zip('[Content_Types].xml', 'ppt/presentation.xml')], '合成介绍.pptx', { type: office.pptx }), null],
  ['a DOCX holding a document', new File([zip('[Content_Types].xml', 'word/document.xml')], '合成介绍.docx', { type: office.docx }), null],
  ['a file of exactly 10MB', pdf(10 * MB), null],
  ['a Word document renamed to .pptx', new File([zip('[Content_Types].xml', 'word/document.xml')], '合成介绍.pptx', { type: office.pptx }), WRONG_FILE],
  ['text renamed to .ppt', new File(['plain text'], '合成介绍.ppt', { type: office.ppt }), WRONG_FILE],
  ['a PDF name on other content', new File(['not a PDF'], '合成介绍.pdf', { type: 'application/pdf' }), WRONG_FILE],
  ['an image', new File([Buffer.from('89504e470d0a1a0a', 'hex')], '合成截图.png', { type: 'image/png' }), WRONG_FILE],
  ['an empty named file', new File([], '合成介绍.pdf', { type: 'application/pdf' }), WRONG_FILE],
  ['a file name with a path in it', pdf(40, '../合成介绍.pdf'), WRONG_FILE],
  ['a file one byte over 10MB', pdf(10 * MB + 1), '文件不能超过10MB，较大的材料可以填写链接'],
]) test(`${expected ? 'rejects' : 'accepts'} ${label}`, async () => {
  const body = form(); body.set('file', file);
  const { response, calls, mail } = await submit(body);
  if (expected) {
    assert.equal(response.status, 400);
    assert.deepEqual((await response.json()).errors, { file: expected });
    assert.equal(calls.length, 0);
  } else {
    assert.equal(response.status, 200);
    assert.equal(mail.attachments[0].filename, file.name);
    assert.equal(mail.attachments[0].content_type, file.type);
    assert.equal(Buffer.from(mail.attachments[0].content, 'base64').length, file.size);
  }
});

test('a second file is refused, not silently dropped', async () => {
  const body = form(); body.append('file', pdf()); body.append('file', pdf(40, '合成附录.pdf'));
  const { response, calls } = await submit(body);
  assert.deepEqual((await response.json()).errors, { file: '最多上传1个文件' });
  assert.equal(calls.length, 0);
});

test('links are passed on as typed, whatever their form', async () => {
  const { response, mail } = await submit(form({ links: '还没有链接，网盘 example.invalid/x 提取码 合成' }));
  assert.equal(response.status, 200);
  assert.match(mail.text, /^项目补充链接：还没有链接，网盘 example\.invalid\/x 提取码 合成$/m);
});

test('header injection, duplicated fields and over-long text are refused before any email', async () => {
  for (const mutate of [
    (body) => body.set('name', '合成\r\nBcc: other@example.invalid'), (body) => body.set('projectName', '合成\n项目'),
    (body) => body.append('email', 'second@example.invalid'), (body) => body.set('projectName', '长'.repeat(101)),
    (body) => body.set('summary', '长'.repeat(5001)), (body) => body.set('links', '长'.repeat(2001)),
  ]) {
    const body = form(); mutate(body);
    const { response, calls } = await submit(body);
    assert.equal(response.status, 400);
    assert.equal(calls.length, 0);
  }
});

test('a failed or unconfirmed send is a failed submission and exposes no provider detail', async () => {
  for (const fetcher of [async () => Response.json({ error: 'private provider detail' }, { status: 500 }), async () => { throw new Error('private timeout detail'); }, async () => Response.json({})]) {
    const response = await handleSubmission(request(), environment(), { ...options, fetcher });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { ok: false, message: '提交没有成功，请稍后再试。' });
  }
});

test('missing email settings, draft terms and a mismatched deployed version block sending', async () => {
  for (const [env, dependencies] of [
    [{ ...environment(), EMAIL_API_KEY: '' }, {}], [{ ...environment(), APPLY_TO_EMAIL: undefined }, {}],
    [environment(), { version: '' }], [{ ...environment(), TERMS_VERSION: '2026-10-08' }, {}],
  ]) {
    const calls = [];
    const response = await handleSubmission(request(), env, { ...options, fetcher: async () => { calls.push(1); return successful(); }, ...dependencies });
    assert(response.status >= 500);
    assert.equal((await response.json()).ok, false);
    assert.equal(calls.length, 0);
  }
});

test('consent to an older version of the terms is refused with the current version', async () => {
  const { response, calls } = await submit(form({ termsVersion: '2026-10-08' }));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { ok: false, message: '参与须知已更新，请重新阅读并勾选同意后再提交。', termsVersion: VERSION });
  assert.equal(calls.length, 0);
});

test('the trap field, the rate limiter, other origins, other methods and other body types stop a request before any email', async () => {
  const limiterKeys = [];
  const counting = { ...environment(), APPLY_RATE_LIMITER: { limit: async ({ key }) => { limiterKeys.push(key); return { success: false }; } } };
  for (const [incoming, env, status] of [
    [request(form({ website: 'bot' })), environment(), 400],
    [request(form(), { 'CF-Connecting-IP': '203.0.113.7' }), counting, 429],
    [request(), { ...environment(), APPLY_RATE_LIMITER: undefined }, 503],
    [request(form(), { Origin: 'https://other.example' }), environment(), 403],
    [request(form(), { Origin: undefined, 'Sec-Fetch-Site': 'cross-site' }), environment(), 403],
    [new Request('https://wildfire.example/api/submit'), environment(), 405],
    [new Request('https://wildfire.example/api/submit', { method: 'POST', body: '{}' }), environment(), 415],
  ]) {
    const calls = [];
    const response = await handleSubmission(incoming, env, { ...options, fetcher: async () => { calls.push(1); return successful(); } });
    assert.equal(response.status, status);
    assert.equal(calls.length, 0);
  }
  // Counted apart from the application form, per visitor address.
  assert.deepEqual(limiterKeys, ['submit:203.0.113.7']);
});

test('the body limit holds even without Content-Length', async () => {
  const response = await handleSubmission(new Request('https://wildfire.example/api/submit', {
    method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=x' }, body: new Uint8Array(10 * MB + 128 * 1024 + 1),
  }), environment(), options);
  assert.equal(response.status, 413);
  assert.equal((await response.json()).message, '文件不能超过10MB，较大的材料可以填写链接');
});

test('without JavaScript the answer is a readable page: the receipt on success, the first problem and a way back on failure', async () => {
  const sent = await submit(form(), environment(), { Accept: 'text/html' });
  assert.equal(sent.response.status, 200);
  assert.match(sent.response.headers.get('Content-Type'), /text\/html/);
  const receipt = await sent.response.text();
  assert(receipt.includes('<h1>项目提交成功</h1><p>感谢你分享项目想法。如需进一步沟通，野火团队会通过你填写的邮箱联系你。</p><a href="/">返回首页</a>'));
  const refused = await submit(form({ email: 'submitter@' }), environment(), { Accept: 'text/html' });
  assert.equal(refused.response.status, 400);
  assert((await refused.response.text()).includes('<h1>请填写有效的邮箱地址</h1><a href="/submit">返回提交表单</a>'));
  assert.equal(refused.calls.length, 0);
});

test('the Worker routes /api/submit to the submission handler', async () => {
  const response = await worker.fetch(new Request('https://wildfire.example/api/submit'), {});
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('Allow'), 'POST');
});
