import { test, expect } from '@playwright/test';

const pdf = { name: '合成计划书.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF') };
const button = (page) => page.getByRole('button', { name: '提交项目' });
const errors = (page) => page.locator('#submission-form .field-error:visible').allTextContents();
const accept = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"message":""}' });
const refuse = (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ ok: false, message: '提交没有成功，请稍后再试。' }) });

async function fillForm(page) {
  await page.getByLabel('你的名字').fill('合成提交人甲');
  await page.getByLabel('联系邮箱').fill('submitter@example.invalid');
  await page.getByLabel('项目名称').fill('合成项目');
  await page.getByLabel('自己能够牵头推进，希望找到感兴趣的参与伙伴。').check();
  await page.getByLabel('项目简介').fill('合成项目简介');
  await page.locator('[name=tos]').check();
}

test('the three entries are plain links to the form in the same tab, and each reports where it was clicked', async ({ page }) => {
  for (const [route, text, link, location] of [
    ['/', '没有想加入的，但手上有自己的项目或想法？ 提交项目 →', '提交项目 →', 'projects'],
    ['/', '当然，如果想带着自己的项目来野火，欢迎提交项目。', '提交项目', 'join'],
    ['/apply', '想带着自己的项目来野火？去提交项目', '去提交项目', 'apply'],
  ]) {
    await page.goto(route);
    const entry = page.getByText(text, { exact: true }).getByRole('link', { name: link, exact: true });
    await expect(entry).toHaveAttribute('href', '/submit');
    expect(await entry.getAttribute('target')).toBeNull();
    // Stay on the page so the recorded event can be read.
    await page.evaluate(() => document.addEventListener('click', (event) => event.preventDefault(), true));
    await entry.click();
    expect(await page.evaluate(() => window.dataLayer)).toEqual([{ event: 'project_submit_entry_click', entry_location: location }]);
  }
  await page.goto('/');
  // On the home page the first entry sits under the project cards and the second under the apply button.
  const order = await page.evaluate(() => {
    const top = (selector) => document.querySelector(selector).getBoundingClientRect().top;
    return [top('#project-scroller') < top('[data-submit-entry=projects]'), top('#apply .button') < top('[data-submit-entry=join]')];
  });
  expect(order).toEqual([true, true]);
  // The header keeps a single button, on every page.
  for (const route of ['/', '/apply', '/submit']) {
    await page.goto(route);
    expect(await page.locator('header a.button').allTextContents()).toEqual(['申请加入']);
  }
});

test('the form shows its fields in order, marks the required ones and starts with nothing chosen', async ({ page }) => {
  await page.goto('/submit');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('向野火提交项目');
  expect(await page.locator('#submission-form').evaluate((form) => [...form.querySelectorAll('.field > label, legend')].map((label) => label.textContent))).toEqual([
    '你的名字*', '联系邮箱*', '项目名称*', '希望获得的支持*', '项目简介*', '补充材料（选填）', '补充材料链接（选填）',
  ]);
  expect(await page.locator('[name=support]').evaluateAll((options) => options.map((option) => [option.parentElement.textContent, option.checked]))).toEqual([
    ['有项目想法，希望有人协助牵头推进。', false], ['自己能够牵头推进，希望找到感兴趣的参与伙伴。', false],
  ]);
  await expect(page.locator('[name=links]')).toHaveAttribute('placeholder', '请填写材料链接，每行一个链接，以 https:// 开头');
  await expect(page.locator('[name=tos]')).not.toBeChecked();
  await expect(page.locator('.consent')).toHaveText('我已阅读并同意参与须知。');
  const terms = page.locator('.consent').getByRole('link', { name: '参与须知' });
  await expect(terms).toHaveAttribute('href', '/terms');
  await expect(terms).toHaveAttribute('target', '_blank');
  const unlabeled = await page.locator('#submission-form').locator('input:not([type=hidden]), textarea').evaluateAll((fields) => fields.filter((field) => !field.labels?.length).map((field) => field.name));
  expect(unlabeled).toEqual([]);
});

test('an empty form shows every error at once under its field, brings the first into view, and clears each as it is fixed', async ({ page }) => {
  const posts = [];
  page.on('request', (request) => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.goto('/submit');
  await button(page).scrollIntoViewIfNeeded();
  await button(page).click();
  expect(await errors(page)).toEqual(['请填写你的名字', '请填写联系邮箱', '请填写项目名称', '请选择希望获得的支持', '请填写项目简介', '请勾选参与须知']);
  await expect(page.getByLabel('你的名字')).toBeFocused();
  await expect(page.locator('[data-field=name]')).toBeInViewport({ ratio: 1 });
  // Each message sits below the control it belongs to, in red, and the control's border turns red.
  const layout = await page.evaluate(() => [...document.querySelectorAll('#submission-form [data-field]')].filter((group) => !group.querySelector('.field-error').hidden).map((group) => {
    const control = [...group.querySelectorAll('input, textarea')].at(-1);
    const error = group.querySelector('.field-error');
    return [error.getBoundingClientRect().top >= control.getBoundingClientRect().bottom, getComputedStyle(error).color, getComputedStyle(group.querySelector('input:not([type=radio]):not([type=checkbox]), textarea') ?? error).borderTopColor];
  }));
  expect(layout).toEqual([
    [true, 'rgb(255, 107, 107)', 'rgb(255, 107, 107)'], [true, 'rgb(255, 107, 107)', 'rgb(255, 107, 107)'], [true, 'rgb(255, 107, 107)', 'rgb(255, 107, 107)'],
    [true, 'rgb(255, 107, 107)', 'rgb(255, 107, 107)'], [true, 'rgb(255, 107, 107)', 'rgb(255, 107, 107)'], [true, 'rgb(255, 107, 107)', 'rgb(255, 107, 107)'],
  ]);
  // Spaces alone are not an answer; a real one clears only its own message.
  await page.getByLabel('你的名字').fill('   ');
  expect((await errors(page))[0]).toBe('请填写你的名字');
  await page.getByLabel('你的名字').fill('合成提交人甲');
  expect(await errors(page)).toEqual(['请填写联系邮箱', '请填写项目名称', '请选择希望获得的支持', '请填写项目简介', '请勾选参与须知']);
  await page.getByLabel('联系邮箱').fill('submitter@');
  expect(await errors(page)).toEqual(['请填写有效的邮箱地址', '请填写项目名称', '请选择希望获得的支持', '请填写项目简介', '请勾选参与须知']);
  await page.getByLabel('联系邮箱').fill('submitter@example.invalid');
  await page.getByLabel('有项目想法，希望有人协助牵头推进。').check();
  await page.locator('[name=tos]').check();
  expect(await errors(page)).toEqual(['请填写项目名称', '请填写项目简介']);
  expect(posts).toEqual([]);
});

test('the optional file is checked for type and size, and can be removed and chosen again', async ({ page }) => {
  const posts = [];
  page.on('request', (request) => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.goto('/submit');
  await fillForm(page);
  const file = page.getByLabel('补充材料（选填）');
  const remove = page.getByRole('button', { name: '移除已选文件' });
  await expect(remove).toBeHidden();
  await file.setInputFiles({ name: '合成截图.png', mimeType: 'image/png', buffer: Buffer.from('not allowed') });
  await button(page).click();
  expect(await errors(page)).toEqual(['请上传PDF、PPT/PPTX、DOC/DOCX类型文件']);
  await file.setInputFiles({ name: '合成大文件.pptx', mimeType: 'application/octet-stream', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  expect(await errors(page)).toEqual(['文件不能超过10MB，较大的材料可以填写链接']);
  await remove.click();
  expect(await errors(page)).toEqual([]);
  expect(await file.evaluate((input) => input.files.length)).toBe(0);
  await expect(remove).toBeHidden();
  await file.setInputFiles(pdf);
  await expect(remove).toBeVisible();
  expect(await errors(page)).toEqual([]);
  expect(posts).toEqual([]);
});

test('waiting disables the button; failure keeps everything for another try; success thanks the submitter and records one event', async ({ page }) => {
  await page.goto('/submit');
  await page.evaluate(() => { window.dataLayer = [{ event: 'existing_event' }]; });
  await fillForm(page);
  await page.getByLabel('补充材料链接（选填）').fill('https://example.invalid/a\nhttps://example.invalid/b');
  await page.getByLabel('补充材料（选填）').setInputFiles(pdf);
  const bodies = [];
  let release;
  await page.route('**/api/submit', async (route) => {
    bodies.push(route.request().postData());
    await new Promise((resolve) => { release = resolve; });
    await refuse(route);
  });
  await button(page).click();
  // While waiting the button is disabled and says so.
  const waiting = page.getByRole('button', { name: '提交中…' });
  await expect(waiting).toBeDisabled();
  await expect(page.locator('#submission-form')).toHaveAttribute('aria-busy', 'true');
  await page.getByLabel('你的名字').press('Enter');
  expect(bodies.length).toBe(1);
  release();
  const failed = page.getByRole('dialog', { name: '项目提交失败' });
  await expect(failed).toBeVisible();
  await expect(failed).toContainText('本次提交未成功，已保留你填写的内容及所选文件。可返回表单重新提交。');
  await failed.getByRole('button', { name: '重新提交' }).click();
  await expect(failed).toBeHidden();
  await expect(button(page)).toBeEnabled();
  await expect(page.getByLabel('你的名字')).toHaveValue('合成提交人甲');
  await expect(page.getByLabel('项目简介')).toHaveValue('合成项目简介');
  await expect(page.getByLabel('自己能够牵头推进，希望找到感兴趣的参与伙伴。')).toBeChecked();
  await expect(page.locator('[name=tos]')).toBeChecked();
  expect(await page.getByLabel('补充材料（选填）').evaluate((input) => input.files[0].name)).toBe('合成计划书.pdf');
  expect(await page.evaluate(() => window.dataLayer)).toEqual([{ event: 'existing_event' }]);
  await page.unroute('**/api/submit');
  await page.route('**/api/submit', (route) => { bodies.push(route.request().postData()); return accept(route); });
  await button(page).click();
  const sent = page.getByRole('dialog', { name: '项目提交成功' });
  await expect(sent).toBeVisible();
  await expect(sent).toContainText('感谢你分享项目想法。如需进一步沟通，野火团队会通过你填写的邮箱联系你。');
  await expect(sent.getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
  // Behind the dialog the form is empty again, so closing it cannot lead to sending the same thing twice.
  await expect(page.getByLabel('你的名字')).toHaveValue('');
  expect(await page.getByLabel('补充材料（选填）').evaluate((input) => input.files.length)).toBe(0);
  await expect(page.getByRole('button', { name: '移除已选文件' })).toBeHidden();
  // The event names the form and nothing the submitter typed.
  expect(await page.evaluate(() => window.dataLayer)).toEqual([{ event: 'existing_event' }, { event: 'project_submit_success', form_id: 'project-submission-form' }]);
  // Each press is its own submission: the two requests carry different ids.
  const ids = bodies.map((body) => body.match(/name="requestId"\r\n\r\n([0-9a-f-]{36})\r\n/)?.[1]);
  expect(ids.every(Boolean)).toBe(true);
  expect(ids[0]).not.toBe(ids[1]);
});

test('no answer within sixty seconds is a failed submission', async ({ page }) => {
  await page.clock.install();
  await page.goto('/submit');
  await fillForm(page);
  await page.route('**/api/submit', () => {});
  await button(page).click();
  const waiting = page.getByRole('button', { name: '提交中…' });
  await expect(waiting).toBeDisabled();
  await page.clock.runFor(59000);
  await expect(waiting).toBeDisabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.clock.runFor(1000);
  await expect(page.getByRole('dialog', { name: '项目提交失败' })).toBeVisible();
  await expect(button(page)).toBeEnabled();
});

test('problems the server finds are shown under their fields; updated terms ask for consent again', async ({ page }) => {
  await page.goto('/submit');
  await fillForm(page);
  await page.route('**/api/submit', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ ok: false, message: '请填写有效的邮箱地址', errors: { email: '请填写有效的邮箱地址', file: '请上传PDF、PPT/PPTX、DOC/DOCX类型文件' } }) }));
  await button(page).click();
  await expect.poll(() => errors(page)).toEqual(['请填写有效的邮箱地址', '请上传PDF、PPT/PPTX、DOC/DOCX类型文件']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('联系邮箱')).toBeFocused();
  await page.unroute('**/api/submit');
  await page.route('**/api/submit', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, message: '参与须知已更新，请重新阅读并勾选同意后再提交。', termsVersion: '2026-10-14' }) }));
  await button(page).click();
  await expect.poll(() => errors(page)).toEqual(['参与须知已更新，请重新阅读并勾选同意后再提交。']);
  await expect(page.locator('[name=tos]')).not.toBeChecked();
  await expect(page.locator('[name=termsVersion]')).toHaveValue('2026-10-14');
  await expect(page.getByLabel('你的名字')).toHaveValue('合成提交人甲');
});

test('the local backend, which has no email settings, fails safely and keeps the form', async ({ page }) => {
  await page.goto('/submit');
  await fillForm(page);
  await button(page).click();
  await expect(page.getByRole('dialog', { name: '项目提交失败' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: '项目提交成功' })).toBeHidden();
  expect(await page.evaluate(() => window.dataLayer ?? [])).toEqual([]);
});

test('without JavaScript the form still reaches the server and gets a readable answer', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/submit');
  await fillForm(page);
  await page.getByLabel('联系邮箱').fill('a@b');
  await button(page).click();
  await expect(page).toHaveURL(/\/api\/submit$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('请填写有效的邮箱地址');
  await expect(page.getByRole('link', { name: '返回提交表单' })).toHaveAttribute('href', '/submit');
  await context.close();
});

test('the terms page speaks to submitters too and shows the added clauses in place', async ({ page }) => {
  await page.goto('/terms');
  await expect(page.getByText('申请加入或提交项目前请读完。提交时需要勾选同意。', { exact: true })).toBeVisible();
  const clause = page.locator('.terms-clause').filter({ has: page.getByRole('heading', { name: '9. 申请资料用途' }) });
  expect(await clause.evaluate((section) => [...section.children].slice(2).map((child) => [child.tagName, child.textContent]))).toEqual([
    ['P', '如果你提交的是项目，你提供的项目信息和介绍材料，野火可以用于评估项目、联系你，以及推进这个项目。这包括：'],
    ['UL', '给有意向带项目的发起人看，看看能不能帮忙带起来；把项目放到野火网站上介绍，用来招募参与者；在野火团队和相关参与者之间讨论。'],
    ['P', '所以请不要提交需要保密的内容。你的名字和联系邮箱不会公开展示，只用于野火负责人和意向发起人联系你。'],
    ['P', '提交不代表野火承诺采纳或推进这个项目。'],
  ]);
  await expect(page.locator('.terms-clause').filter({ has: page.getByRole('heading', { name: '3. 成果归谁' }) }).locator('li').last()).toHaveText('项目提交者在提交前已经拥有的知识产权、原有作品及其他既有成果，不因向野火提交项目而自动转让。项目提交材料的使用和后续合作中的成果归属，按照本须知及实际合作约定执行。');
  await expect(page.locator('.terms-clause').filter({ has: page.getByRole('heading', { name: '6. 退出' }) }).locator('p').last()).toHaveText('如果你提交的项目尚未进入实际合作，也可以通过联系野火负责人说明不再继续推进。已经开展的评估和沟通，以实际情况处理。');
});
