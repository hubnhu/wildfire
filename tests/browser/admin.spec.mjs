import { test, expect } from '@playwright/test';

test('admin pages need a session; listing, detail, changes, download, delete and statistics work at phone width', async ({ page, baseURL }) => {
  const remote = [];
  page.on('request', (request) => { if (!request.url().startsWith(baseURL)) remote.push(request.url()); });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  for (const path of ['/admin', '/admin/application?id=x', '/admin/stats']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/admin\/login$/);
  }
  await expect(page.getByRole('link', { name: '使用 Google 登录' })).toHaveAttribute('href', '/admin/auth/google');
  expect(await page.locator('meta[name=robots]').getAttribute('content')).toContain('noindex');
  // The admin carries the same mark and tab icon as the site.
  expect(await page.getByRole('banner').getByRole('img', { name: '野火', exact: true }).evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
  expect((await page.request.get(await page.locator('link[rel=icon]').getAttribute('href'))).headers()['content-type']).toBe('image/svg+xml');
  // The site's analytics tag, added outside this repository, is switched off on every admin page.
  expect(await page.evaluate(() => window['ga-disable-G-CJ0C1V3HQC'])).toBe(true);
  expect((await page.request.get('/api/admin/applications')).status()).toBe(401);
  await page.goto('/admin/login?error=denied');
  await expect(page.getByRole('alert')).toHaveText('这个账号没有访问权限。');

  await page.goto('/__local/seed');
  await page.goto('/__local/login');
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.locator('#list-summary')).toHaveText('共 3 条，第 1 / 1 页');
  const rows = page.locator('#list-body tr');
  await expect(rows).toHaveCount(3);
  // Applicant text is shown literally, never interpreted as markup.
  await expect(rows.nth(1).getByRole('link')).toHaveText('<b>合成申请人乙</b>');
  // Whether the email went out is not a status; only the follow-up status is shown.
  await expect(page.locator('#list-body')).not.toContainText('通知');
  await expect(rows.nth(0)).toContainText('简历见邮件');
  expect(await page.locator('#list-body b').count()).toBe(0);
  expect(await fits()).toBe(true);

  const search = page.getByLabel('搜索姓名、称呼或联系方式');
  const clear = page.getByRole('button', { name: '清除', exact: true });
  const endSearch = page.getByRole('button', { name: '结束搜索' });
  const summary = page.locator('#list-summary');
  // Holds the page's first request until answer() is called; asked resolves once the page has made it.
  const holdFirstAnswer = async () => {
    let asked;
    let release;
    const made = new Promise((resolve) => { asked = resolve; });
    await page.route('**/api/admin/meta', async (route) => { asked(); await new Promise((resolve) => { release = resolve; }); await route.continue(); }, { times: 1 });
    return { asked: made, answer: () => release() };
  };
  await expect(clear).toBeHidden();
  await expect(endSearch).toBeHidden();
  await search.fill('申请人丙');
  await search.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(summary).toHaveText('搜索“申请人丙”，共 1 条，第 1 / 1 页');
  // Search words never enter the address.
  await expect(page).toHaveURL(/\/admin$/);
  await endSearch.click();
  await expect(rows).toHaveCount(3);
  await expect(search).toHaveValue('');
  await expect(summary).toHaveText('共 3 条，第 1 / 1 页');
  await expect(clear).toBeHidden();

  // A dropdown applies as soon as it is chosen, without a button and without reloading the page.
  await page.evaluate(() => { window.__sameDocument = true; });
  await page.getByLabel('岗位').selectOption('product');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('合成申请人乙');
  await expect(page).toHaveURL(/\?role=product$/);
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
  await expect(clear).toBeVisible();

  // A search looks inside the chosen filters, so every row still matches the dropdowns.
  await search.fill('申请人');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(summary).toHaveText('搜索“申请人”，共 1 条，第 1 / 1 页');
  await expect(rows.first()).toContainText('合成申请人乙');
  await expect(search).toHaveValue('申请人');
  // While a search is on the address is bare, and a reload still brings back the search and its filters.
  await expect(page).toHaveURL(/\/admin$/);
  await page.reload();
  await expect(search).toHaveValue('申请人');
  await expect(page.getByLabel('岗位')).toHaveValue('product');
  await expect(summary).toHaveText('搜索“申请人”，共 1 条，第 1 / 1 页');
  await expect(page).toHaveURL(/\/admin$/);
  // Ending the search puts the filters that are still on back into the address.
  await endSearch.click();
  await expect(page).toHaveURL(/\/admin\?role=product$/);
  await expect(rows).toHaveCount(1);
  // Nothing found inside the filters offers the same words across every application.
  await search.fill('申请人丙');
  await search.press('Enter');
  await expect(rows).toHaveCount(0);
  await expect(summary).toHaveText('在当前筛选里没有找到“申请人丙”。');
  await page.getByRole('button', { name: '在全部申请中搜索' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('合成申请人丙');
  await expect(page.getByLabel('岗位')).toHaveValue('');
  await expect(search).toHaveValue('申请人丙');
  // Choosing a filter ends the search and shows everything under that filter.
  await page.getByLabel('岗位').selectOption('product');
  await expect(search).toHaveValue('');
  await expect(summary).toHaveText('共 1 条，第 1 / 1 页');
  await expect(rows.first()).toContainText('合成申请人乙');
  await expect(endSearch).toBeHidden();
  expect(await fits()).toBe(true);

  // The list comes back as it was left: from the detail page, and from the navigation.
  await rows.first().getByRole('link').click();
  await page.getByRole('link', { name: '← 返回列表' }).click();
  await expect(page).toHaveURL(/\/admin\?role=product$/);
  await expect(page.getByLabel('岗位')).toHaveValue('product');
  await expect(rows).toHaveCount(1);
  await page.goto('/admin/stats');
  await page.getByRole('link', { name: '申请', exact: true }).click();
  await expect(page.getByLabel('岗位')).toHaveValue('product');
  await expect(rows).toHaveCount(1);

  await rows.first().getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('<b>合成申请人乙</b>');
  await expect(page.locator('#detail')).toContainText('synthetic@example.invalid');
  await expect(page.locator('#detail')).toContainText('合成作品说明');
  await expect(page.locator('.admin-heading')).not.toContainText('通知');
  expect(await fits()).toBe(true);

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: '复制联系方式' }).click();
  await expect(page.getByRole('button', { name: '复制联系方式' })).toHaveText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('synthetic@example.invalid');
  await page.getByRole('combobox', { name: '修改状态' }).selectOption('contacted');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('#d-status')).toHaveText('已联系');
  await expect(page.locator('#d-log li.admin-event')).toHaveCount(2);
  await page.getByRole('textbox', { name: '添加备注' }).fill('已加微信，约周三聊');
  await page.getByRole('button', { name: '添加备注' }).click();
  await expect(page.locator('#d-log li.admin-note')).toHaveText(/已加微信，约周三聊/);
  await page.reload();
  await expect(page.locator('#d-status')).toHaveText('已联系');
  await expect(page.locator('#d-log li.admin-note')).toHaveCount(1);

  // A wrong note can be removed; the other one stays.
  await page.getByRole('textbox', { name: '添加备注' }).fill('写错的备注');
  await page.getByRole('button', { name: '添加备注' }).click();
  await expect(page.locator('#d-log li.admin-note')).toHaveCount(2);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '删除备注：写错的备注' }).click();
  await expect(page.locator('#d-log li.admin-note')).toHaveCount(1);
  await expect(page.locator('#d-log li.admin-note')).toHaveText(/已加微信，约周三聊/);

  // Notes and status changes share one record, newest first. The page keeps three entries so it never grows;
  // the whole record opens in a dialog.
  for (const text of ['第二条', '第三条', '第四条']) {
    await page.getByRole('textbox', { name: '添加备注' }).fill(text);
    await page.getByRole('button', { name: '添加备注' }).click();
    await expect(page.locator('#d-log li').filter({ hasText: text })).toHaveCount(1);
  }
  await expect(page.locator('#d-log li')).toHaveCount(3);
  await expect(page.locator('#d-log li').first()).toContainText('第四条');
  await expect(page.locator('#d-log')).not.toContainText('已加微信，约周三聊');
  const record = page.getByRole('dialog', { name: '跟进记录' });
  await expect(record).toBeHidden();
  await page.getByRole('button', { name: '查看全部 6 条' }).click();
  await expect(record.locator('li')).toHaveCount(6);
  await expect(record.locator('li').first()).toContainText('第四条');
  await expect(record.locator('li').last()).toContainText('提交申请');
  await expect(record).toContainText('状态改为“已联系”');
  expect(await fits()).toBe(true);
  await record.getByRole('button', { name: '关闭' }).click();
  await expect(record).toBeHidden();

  // Each detail is corrected in place; the submitted value stays visible beside the latest one.
  await page.getByRole('button', { name: '修改称呼' }).click();
  await page.getByRole('textbox', { name: '称呼' }).fill('合成申请人乙（改）');
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.locator('#detail')).not.toContainText('合成申请人乙（改）');
  await page.getByRole('button', { name: '修改称呼' }).click();
  await page.getByRole('textbox', { name: '称呼' }).fill('合成申请人乙（改）');
  await page.getByRole('button', { name: '保存' }).first().click();
  // The corrected name shows without any "edited" marking, and the admin's name for the applicant does not follow it.
  await expect(page.locator('#d-person')).toContainText('合成申请人乙（改）');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('<b>合成申请人乙</b>');
  await expect(page.locator('#d-summary')).toContainText('称呼“合成申请人乙（改）”');
  await expect(page.locator('#detail')).not.toContainText('已修改');
  await expect(page.locator('#detail')).not.toContainText('提交时填写');
  expect(await page.locator('#detail b').count()).toBe(0);
  await expect(page.locator('#d-edited')).toContainText('资料最近修改');
  await page.getByRole('button', { name: '修改现在的状态' }).click();
  await page.getByRole('combobox', { name: '现在的状态' }).selectOption('switch');
  await page.getByRole('button', { name: '保存' }).first().click();
  await expect(page.locator('#detail')).toContainText('已经工作，想转行');
  // The admin's name for the applicant is its own field: it kept the submitted name above, and changes on its own.
  await page.getByRole('button', { name: '修改姓名' }).click();
  await page.getByRole('textbox', { name: '姓名' }).fill('合成真名');
  await page.getByRole('button', { name: '保存' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('合成真名');
  await expect(page.locator('#d-summary')).toContainText('称呼“合成申请人乙（改）”');
  await page.goto('/admin');
  await expect(rows.filter({ hasText: '合成真名' })).toContainText('称呼：合成申请人乙（改）');
  // Only current values are shown or searched: the submitted name is gone from both.
  await expect(page.locator('#list-body')).not.toContainText('<b>合成申请人乙</b>');
  await page.getByLabel('搜索姓名、称呼或联系方式').fill('<b>');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#list-summary')).toHaveText('在当前筛选里没有找到“<b>”。');
  await page.getByLabel('搜索姓名、称呼或联系方式').fill('真名');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await rows.first().getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('合成真名');

  // What was applied for cannot be changed; where the applicant ended up is recorded separately.
  await expect(page.getByRole('button', { name: '修改想加入的项目' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '修改做过的东西' })).toHaveCount(0);
  await expect(page.locator('#detail')).not.toContainText('实际岗位');
  await page.getByRole('combobox', { name: '修改状态' }).selectOption('joined');
  await page.locator('#status-form button').click();
  await expect(page.locator('#d-joined')).toContainText('未安排');
  await page.getByRole('button', { name: '修改实际岗位' }).click();
  await page.getByRole('combobox', { name: '实际岗位' }).selectOption('design');
  await page.locator('#d-joined').getByRole('button', { name: '保存' }).click();
  await expect(page.locator('#detail')).toContainText('设计');
  expect(await fits()).toBe(true);

  await expect(page.getByRole('link', { name: '查看简历' })).toHaveAttribute('href', /\/resume\?view=1$/);
  await expect(page.getByRole('link', { name: '查看简历' })).toHaveAttribute('target', '_blank');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '下载简历' }).click()]);
  expect(download.suggestedFilename()).toBe('合成简历.pdf');

  await page.goto('/admin/stats');
  await expect(page.locator('#s-tiles')).toContainText('申请总数3');
  await expect(page.locator('#s-reached tbody tr').first()).toHaveText(/已联系\s*1\s*33%/);
  expect(await fits()).toBe(true);

  // The remembered search is still in force until it is cleared.
  await page.goto('/admin');
  await expect(page.getByLabel('搜索姓名、称呼或联系方式')).toHaveValue('真名');
  await expect(rows).toHaveCount(1);
  // An address that names its own filters wins over what this tab remembers.
  await page.goto('/admin?status=new');
  await expect(page.getByLabel('状态')).toHaveValue('new');
  await expect(search).toHaveValue('');
  await expect(rows).toHaveCount(2);
  await expect(page).toHaveURL(/\/admin\?status=new$/);
  await page.getByRole('button', { name: '清除', exact: true }).click();
  await expect(rows).toHaveCount(3);
  await expect(page).toHaveURL(/\/admin$/);
  await rows.filter({ hasText: '合成申请人甲' }).getByRole('link').click();
  await expect(page.locator('#d-others')).toContainText('此人还有 1 条申请');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '删除这条申请' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(rows).toHaveCount(2);

  // Enter pressed while the page is still waiting for its first answer does not submit the form on its own.
  let held = await holdFirstAnswer();
  await page.goto('/admin');
  await held.asked;
  // Listening on the window sees the event after the form has handled it.
  await page.evaluate(() => { addEventListener('submit', (event) => { window.__submitPrevented = event.defaultPrevented; }); });
  await search.press('Enter');
  expect(await page.evaluate(() => window.__submitPrevented)).toBe(true);
  await held.answer();
  await expect(rows).toHaveCount(2);
  // Before the page's script has run, or if it never loads, pressing Enter still keeps the words out of the address.
  await page.route('**/*.js', (route) => route.abort());
  await page.goto('/admin');
  await search.fill('申请人丙');
  await search.press('Enter');
  // The browser submits the form itself, and nothing typed goes with it.
  await expect(page).toHaveURL(/\/admin\?$/);
  await page.unroute('**/*.js');
  // An address from before this rule, with the words in it, is cleaned before the first answer and searched once.
  const lists = [];
  page.on('request', (request) => { if (request.url().includes('/api/admin/applications?')) lists.push(new URL(request.url()).search); });
  held = await holdFirstAnswer();
  await page.goto(`/admin?status=new&q=${encodeURIComponent('申请人丙')}`);
  await held.asked;
  await expect(page).toHaveURL(/\/admin$/);
  await held.answer();
  await expect(summary).toHaveText('搜索“申请人丙”，共 1 条，第 1 / 1 页');
  await expect(page.getByLabel('状态')).toHaveValue('new');
  expect(lists).toEqual([`?status=new&q=${encodeURIComponent('申请人丙')}`]);
  await expect(page).toHaveURL(/\/admin$/);
  await endSearch.click();
  await expect(page).toHaveURL(/\/admin\?status=new$/);
  await expect(rows).toHaveCount(1);

  await page.getByRole('button', { name: '退出' }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect((await page.request.get('/api/admin/meta')).status()).toBe(401);
  expect(remote).toEqual([]);
});
