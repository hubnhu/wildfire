import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import projects from '../../src/data/projects.json' with { type: 'json' };
import roles from '../../src/data/roles.json' with { type: 'json' };
import site from '../../src/data/site.json' with { type: 'json' };
import { checkProjectCardAlignment, projectHeadingLayout, FULL_DISPLAY_WIDTH } from '../helpers/project-card-layout.mjs';

const routes = ['/', '/projects/stadium', '/initiators/ma', '/projects/point', '/projects/wildfire', '/projects/holdem-manager', '/projects/taste', '/initiators/bai', '/apply', '/submit', '/terms'];
const pdf = { name: 'resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF') };
const started = (project = 'any') => ({ event: 'apply_start', form_id: 'application-form', apply_project: project });
const succeeded = (project = 'any') => ({ event: 'apply_success', form_id: 'application-form', apply_project: project });

async function fillForm(page) {
  await page.getByLabel('怎么称呼你').fill('浏览器测试');
  await page.getByLabel('联系方式', { exact: true }).fill('test@example.invalid');
  await page.getByLabel('在校学生', { exact: true }).check();
  await page.getByLabel('每周大概能投入多少时间').fill('如实填写');
  await page.getByLabel('简历', { exact: true }).setInputFiles(pdf);
  await page.locator('[name=tos]').check();
}

const loaded = (image) => image.evaluate((element) => element.complete && element.naturalWidth > 0);
// The content type this site answers with for the address a tag in the page's head points to.
async function served(page, selector, attribute) {
  const address = new URL(await page.locator(selector).getAttribute(attribute), page.url());
  const response = await page.request.get(address.pathname);
  return response.ok() ? response.headers()['content-type'] : `status ${response.status()}`;
}

test('page routes: mobile overflow, metadata, external requests, labels and keyboard focus', async ({ page, baseURL }) => {
  const remote = [];
  page.on('request', (request) => { if (new URL(request.url()).origin !== new URL(baseURL).origin) remote.push(request.url()); });
  for (const route of routes) {
    const response = await page.goto(route);
    expect(response.status()).toBe(200);
    if (route.startsWith('/projects/')) await expect(page.getByText('是一份真实工作的样子', { exact: true })).toHaveCount(0);
    if (route === '/') await expect(page.getByRole('heading', { name: '加入之后，是一份真实工作的样子', exact: true })).toBeVisible();
    expect(await page.locator('html').getAttribute('lang')).toBe('zh-CN');
    expect(await page.title()).toContain('野火');
    expect(await page.locator('meta[name=description]').getAttribute('content')).toBeTruthy();
    // The mark in the header and the footer is a picture that loaded, named for people who cannot see it.
    expect(await loaded(page.getByRole('banner').getByRole('img', { name: '野火', exact: true }))).toBe(true);
    expect(await loaded(page.getByRole('contentinfo').getByRole('img', { name: '野火 Wildfire' }))).toBe(true);
    await expect(page.getByRole('banner').getByRole('link', { name: '野火 WILDFIRE' })).toHaveAttribute('href', route === '/' ? '#top' : '/');
    // The tab icon, the home-screen icon and the picture shown when a link is shared all exist as what they claim to be.
    expect(await served(page, 'link[rel=icon]', 'href')).toBe('image/svg+xml');
    expect(await served(page, 'link[rel=apple-touch-icon]', 'href')).toBe('image/png');
    expect(await page.locator('meta[property="og:image"]').getAttribute('content')).toMatch(/^https:\/\/wildfire\.hubn\.com\/.+\.png$/);
    expect(await served(page, 'meta[property="og:image"]', 'content')).toBe('image/png');
    expect(await page.locator('meta[name="twitter:card"]').getAttribute('content')).toBe('summary_large_image');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const anchor of await page.locator('a').all()) {
      if ((await anchor.textContent()).includes('申请')) {
        const target = new URL(await anchor.getAttribute('href'), page.url());
        expect(target.origin).toBe(new URL(page.url()).origin);
        expect(target.pathname).toBe('/apply');
        expect(target.hash).toBe('');
      }
    }
  }
  expect(remote).toEqual([]);
  await page.goto('/apply');
  const unlabeled = await page.locator('input:not([type=hidden]), select, textarea').evaluateAll((fields) => fields.filter((field) => !field.labels?.length).map((field) => field.name));
  expect(unlabeled).toEqual([]);
  await page.getByLabel('怎么称呼你').focus();
  const visited = new Set();
  for (let index = 0; index < 30; index++) {
    visited.add(await page.evaluate(() => document.activeElement?.getAttribute('name') || document.activeElement?.tagName));
    await page.keyboard.press('Tab');
  }
  for (const name of ['name', 'contact', 'status', 'project', 'role', 'resume', 'time', 'work', 'why', 'tos', 'BUTTON']) expect(visited.has(name)).toBe(true);
});

test('content remains readable without JavaScript; project rail and table scroll locally', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('h1')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.goto('/');
  await expect(page.locator('.project-card')).toHaveCount(5);
  expect(await page.locator('.project-scroller').evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await page.locator('.comparison-wrap').evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await context.close();
});

test('application options, role order and project preselection follow the shared data; consent defaults unchecked', async ({ page }) => {
  await page.goto('/projects/point');
  await expect(page.getByRole('link', { name: '体验产品', exact: true })).toHaveCount(0);
  await expect(page.getByText('加入之后', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '想做Point？', exact: true })).toBeVisible();
  await expect(page.locator('.detail-facts')).toContainText('低');
  await page.locator('.button-row').getByRole('link', { name: '申请加入', exact: true }).click();
  await expect(page.locator('#f-project')).toHaveValue('point');
  await expect(page.locator('#project-help')).toBeVisible();
  await expect(page.locator('#f-project')).toHaveAttribute('aria-describedby', 'project-help');
  await expect(page.locator('#f-project option')).toHaveCount(6);
  await expect(page.locator('#f-project option')).toHaveText(['还没确定，想先聊聊', '野火本身', 'Stadium', 'Taste', 'Point', 'Holdem Manager']);
  await expect(page.locator('[name=role]')).toHaveCount(5);
  expect(await page.locator('[name=role]').evaluateAll((items) => items.map((item) => item.value))).toEqual(['product', 'design', 'dev', 'data', 'social']);
  await expect(page.locator('[name=role]').locator('..')).toHaveText(['产品', '设计', '开发', '数据', '社交媒体运营']);
  await expect(page.locator('[name=tos]')).not.toBeChecked();
  await expect(page.locator('.consent a')).toHaveAttribute('target', '_blank');
  await page.goto('/projects/holdem-manager');
  await expect(page.getByRole('link', { name: '体验产品', exact: true })).toHaveCount(0);
  await expect(page.getByText('加入之后', { exact: true })).toHaveCount(0);
  await page.locator('.button-row').getByRole('link', { name: '申请加入', exact: true }).click();
  await expect(page.locator('#f-project')).toHaveValue('holdem-manager');
  await page.goto('/projects/taste');
  await expect(page.getByRole('link', { name: '体验产品', exact: true })).toHaveCount(0);
  await expect(page.getByText('加入之后', { exact: true })).toHaveCount(0);
  await page.locator('.button-row').getByRole('link', { name: '申请加入', exact: true }).click();
  await expect(page.locator('#f-project')).toHaveValue('taste');
  for (const slug of ['unpublished-example']) {
    await page.goto(`/apply?project=${slug}`);
    await expect(page.locator('#f-project')).toHaveValue('any');
  }
  await page.goto('/apply?project=wildfire');
  await expect(page.locator('#f-project')).toHaveValue('wildfire');
  await expect(page.locator('[name=role]')).toHaveCount(5);
  await page.goto('/projects/wildfire');
  await expect(page.locator('.button-row a')).toHaveAttribute('href', '/apply?project=wildfire');
});

test('second initiator and project follow data order without changing the site founder', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.project-card h3')).toHaveText(['野火本身', 'Stadium', 'Taste', 'Point', 'Holdem Manager']);
  await expect(page.locator('[data-count]')).toHaveText('5');
  await expect(page.locator('#founder h2')).toHaveText('白老师');
  await page.goto('/initiators/ma');
  await expect(page.getByRole('heading', { name: '小马老师', exact: true })).toBeVisible();
  await expect(page.locator('.initiator-project')).toHaveCount(1);
  await expect(page.locator('.initiator-project-name a')).toHaveAttribute('href', '/projects/stadium');
  await expect(page.locator('.detail-hero .button-row')).toHaveCount(0);
  await page.goto('/projects/stadium');
  await expect(page.getByText('加入之后', { exact: true })).toHaveCount(0);
  await expect(page.locator('.role-card h3')).toHaveText(['开发', '产品', '设计']);
  await page.locator('.button-row').getByRole('link', { name: '申请加入', exact: true }).click();
  await expect(page.locator('#f-project')).toHaveValue('stadium');
});

test('homepage participant totals, icons and project cards follow data at narrow widths', async ({ page }) => {
  const published = projects.filter((project) => project.published);
  const expectedTotal = site.participantCount;
  const roleNames = Object.fromEntries(roles.map(({ id, name }) => [id, name]));
  for (const width of [320, FULL_DISPLAY_WIDTH, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('.community-members')).toHaveCount(2);
    await expect(page.locator('#top .community-members')).toHaveText(`已有 ${expectedTotal} 人加入野火`);
    await expect(page.locator('#projects .community-members')).toHaveText(`已有 ${expectedTotal} 人参与`);
    for (const counter of await page.locator('.community-members').all()) {
      await expect(counter).toBeVisible();
      await expect(counter.locator('svg')).toHaveCount(1);
      await expect(counter.locator('svg')).toBeVisible();
    }
    const cards = page.locator('.project-card');
    await expect(cards).toHaveCount(published.length);
    for (const project of published) {
      const card = page.locator(`[data-project="${project.slug}"]`);
      await expect(card.locator('.project-members')).toHaveCount(0);
      const full = project.roles.length > 0 && project.roles.every((position) => (position.filledCount ?? 0) >= (position.requiredCount ?? 4));
      await expect(card.locator('.status')).toHaveClass(full ? /status-full/ : /status-recruiting/);
      await expect(card.locator('.status')).toHaveText(`${project.status} · ${full ? '已满员' : '招募中'}`);
      await expect(card.locator('.card-heading h3')).toHaveAttribute('title', project.name);
      const heading = await projectHeadingLayout(card);
      expect(heading, `${project.slug} heading at ${width}px`).toMatchObject({ statusBelowName: true, statusLeftAligned: true, singleLine: true, fitsCard: true });
      if (width >= FULL_DISPLAY_WIDTH) expect(heading.nameFullyVisible, `${project.slug} name cut off at ${width}px`).toBe(true);
      await expect(card.locator('.recruitment-role')).toHaveText(project.roles.map((position) => `${roleNames[position.role]}（${position.filledCount ?? 0}/${position.requiredCount ?? 4}）`));
      expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    await checkProjectCardAlignment(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('project count has even spacing around the number; consent checkbox lines up with its first line of text', async ({ page }) => {
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const gaps = await page.locator('[data-count]').evaluate((count) => {
      const before = document.createRange(); before.selectNodeContents(count.previousSibling ?? count.parentElement.firstChild);
      const after = document.createRange(); after.setStart(count.nextSibling, 0); after.setEnd(count.nextSibling, 2);
      const number = count.getBoundingClientRect();
      return { left: number.left - before.getBoundingClientRect().right, right: after.getBoundingClientRect().left - number.right };
    });
    expect(Math.abs(gaps.left - gaps.right), `space before and after the project count at ${width}px: ${gaps.left} vs ${gaps.right}`).toBeLessThan(1);

    await page.goto('/apply');
    const consent = await page.locator('.consent').evaluate((label) => {
      const box = label.querySelector('input').getBoundingClientRect();
      const text = document.createRange(); text.selectNodeContents(label.querySelector('span').firstChild);
      const line = text.getClientRects()[0];
      return { box: box.top + box.height / 2, text: line.top + line.height / 2 };
    });
    expect(Math.abs(consent.box - consent.text), `consent checkbox center vs first text line at ${width}px: ${consent.box} vs ${consent.text}`).toBeLessThan(2);
  }
});

test('Chinese client validation prevents missing, wrong files, oversized files and no consent', async ({ page }) => {
  const posts = [];
  page.on('request', (request) => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.goto('/apply');
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.locator('#form-error')).toContainText('请填写');
  // Looking, submitting empty, moving between fields and the hidden trap field are not a start.
  await page.getByLabel('怎么称呼你').focus();
  await page.getByLabel('联系方式', { exact: true }).focus();
  await page.locator('#f-website').evaluate((field) => { field.value = 'bot'; field.dispatchEvent(new Event('input', { bubbles: true })); field.value = ''; });
  expect(await page.evaluate(() => window.dataLayer ?? [])).toEqual([]);
  // The first character typed is the start, before the field is left.
  await page.getByLabel('怎么称呼你').pressSequentially('合');
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started()]);
  await fillForm(page);
  await page.getByLabel('简历', { exact: true }).setInputFiles({ name: 'resume.txt', mimeType: 'text/plain', buffer: Buffer.from('not a resume') });
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.locator('#form-error')).toContainText('PDF');
  await page.getByLabel('简历', { exact: true }).setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.locator('#form-error')).toContainText('5MB');
  await page.getByLabel('简历', { exact: true }).setInputFiles(pdf);
  await page.locator('[name=tos]').uncheck();
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.locator('#form-error')).toHaveText('请阅读并同意参与须知。');
  expect(posts).toEqual([]);
  // Filling every field and failing validation four times is still one start, and no success.
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started()]);
});

test('pending prevents duplicate posts; success and failure display correctly and preserve input', async ({ page }) => {
  await page.goto('/apply');
  await fillForm(page);
  let release;
  let calls = 0;
  await page.route('**/api/apply', async (route) => {
    calls++;
    await new Promise((resolve) => { release = resolve; });
    await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ ok: false, message: '提交没有成功，请稍后再试。' }) });
  });
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.getByRole('button', { name: '提交申请' })).toBeDisabled();
  expect(calls).toBe(1);
  release();
  await expect(page.locator('#form-error')).toHaveText('提交没有成功，请稍后再试。');
  await expect(page.locator('#f-name')).toHaveValue('浏览器测试');
  expect(await page.locator('#f-resume').evaluate((element) => element.files.length)).toBe(1);
  await expect(page.locator('[data-state=sent]')).toBeHidden();
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started()]);
  await page.unroute('**/api/apply');
  await page.route('**/api/apply', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.getByRole('heading', { name: '收到了' })).toBeVisible();
  await expect(page.locator('[data-state=sent]')).toContainText('你的申请已经收到。我们会尽快查看，并通过你留下的联系方式与你联系。');
  await expect(page.locator('[data-state=form]')).toBeHidden();
  // The retry after a failure adds the success and no second start.
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started(), succeeded()]);
});

test('an application still goes through in a browser without the newer timeout helper', async ({ page }) => {
  // Safari before iOS 16 has no AbortSignal.timeout.
  await page.addInitScript(() => { delete AbortSignal.timeout; });
  const posts = [];
  await page.route('**/api/apply', (route) => { posts.push(route.request().method()); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  await page.goto('/apply');
  expect(await page.evaluate(() => 'timeout' in AbortSignal)).toBe(false);
  await fillForm(page);
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.getByRole('heading', { name: '收到了' })).toBeVisible();
  expect(posts).toEqual(['POST']);
});

test('no answer to an application within forty-five seconds is a failed submission', async ({ page }) => {
  await page.clock.install();
  await page.goto('/apply');
  await fillForm(page);
  await page.route('**/api/apply', () => {});
  const submit = page.getByRole('button', { name: '提交申请' });
  await submit.click();
  await expect(submit).toBeDisabled();
  await page.clock.runFor(44000);
  await expect(submit).toBeDisabled();
  await expect(page.locator('#form-error')).toBeHidden();
  await page.clock.runFor(1000);
  await expect(page.locator('#form-error')).toHaveText('提交没有成功，请稍后再试。');
  await expect(submit).toBeEnabled();
  await expect(page.locator('#f-name')).toHaveValue('浏览器测试');
});

test('successful project submission preserves dataLayer and adds only the start and the success for that project', async ({ page }) => {
  await page.goto('/apply?project=point');
  await page.evaluate(() => { window.dataLayer = [{ event: 'existing_event' }]; });
  await fillForm(page);
  await page.route('**/api/apply', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.getByRole('heading', { name: '收到了' })).toBeVisible();
  expect(await page.evaluate(() => window.dataLayer)).toEqual([
    { event: 'existing_event' }, started('point'), succeeded('point'),
  ]);
  await expect(page.locator('#f-project')).toHaveValue('any');
});

test('the success event names the project that was sent, even if the choice changes while waiting', async ({ page }) => {
  await page.goto('/apply?project=point');
  // A project chosen by the link is not an entry; a choice reported only as a change is.
  expect(await page.evaluate(() => window.dataLayer ?? [])).toEqual([]);
  await page.locator('[name=status]').first().evaluate((field) => { field.checked = true; field.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started('point')]);
  await fillForm(page);
  let release;
  let sent;
  await page.route('**/api/apply', async (route) => {
    sent = route.request().postData();
    await new Promise((resolve) => { release = resolve; });
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.getByRole('button', { name: '提交申请' })).toBeDisabled();
  await page.locator('#f-project').selectOption('any');
  release();
  await expect(page.getByRole('heading', { name: '收到了' })).toBeVisible();
  expect(sent).toMatch(/name="project"\r\n\r\npoint\r\n/);
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started('point'), succeeded('point')]);
});

test('actual local backend fails safely without email configuration', async ({ page }) => {
  await page.goto('/apply');
  await fillForm(page);
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.locator('#form-error')).toHaveText('提交没有成功，请稍后再试。');
  await expect(page.locator('#f-name')).toHaveValue('浏览器测试');
  await expect(page.locator('[data-state=sent]')).toBeHidden();
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started()]);
});

test('project arrows and mouse dragging work without activating the dragged link', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: '下一个项目' }).click();
  await expect.poll(() => page.locator('.project-scroller').evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const link = page.locator('.project-card[data-project=point] .project-link');
  await link.scrollIntoViewIfNeeded();
  const box = await link.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  expect(new URL(page.url()).pathname).toBe('/');
});

test('updated terms require fresh consent without losing the application', async ({ page }) => {
  await page.goto('/apply');
  await fillForm(page);
  await page.route('**/api/apply', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, message: '参与须知已更新，请重新阅读并勾选同意后再提交。', termsVersion: '2026-10-14' }) }));
  await page.getByRole('button', { name: '提交申请' }).click();
  await expect(page.locator('[name=tos]')).not.toBeChecked();
  expect(await page.evaluate(() => window.dataLayer)).toEqual([started()]);
  await expect(page.locator('[name=termsVersion]')).toHaveValue('2026-10-14');
  await expect(page.locator('#f-name')).toHaveValue('浏览器测试');
});

test('capture desktop and mobile screenshots for visual inspection', async ({ page }) => {
  await mkdir('artifacts/screenshots', { recursive: true });
  for (const route of routes) {
    await page.goto(route);
    const name = route === '/' ? 'home' : route.split('/').pop();
    const qr = page.locator('.qr');
    if (await qr.count()) {
      await qr.scrollIntoViewIfNeeded();
      await expect.poll(() => qr.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    }
    await page.screenshot({ path: `artifacts/screenshots/${name}-mobile.png`, fullPage: true });
    if (route === '/') {
      await page.screenshot({ path: 'artifacts/screenshots/home-mobile-first.png' });
      await page.locator('#projects').screenshot({ path: 'artifacts/screenshots/recruitment-mobile.png' });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.locator('.qr').scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator('.qr').evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: 'artifacts/screenshots/home-desktop.png', fullPage: true });
  await page.screenshot({ path: 'artifacts/screenshots/home-desktop-first.png' });
  await page.locator('#projects').screenshot({ path: 'artifacts/screenshots/recruitment-desktop.png' });
  await page.goto('/projects/wildfire');
  await page.screenshot({ path: 'artifacts/screenshots/wildfire-desktop.png', fullPage: true });
  await page.goto('/submit');
  await page.screenshot({ path: 'artifacts/screenshots/submit-desktop.png', fullPage: true });
});

test('visible text contrast and link/button hit targets meet the specification', async ({ page }) => {
  for (const route of routes) {
    await page.goto(route);
    const failures = await page.evaluate(() => {
      const rgb = (value) => value.match(/[\d.]+/g)?.map(Number) || [];
      const luminance = (channels) => channels.slice(0, 3).map((channel) => {
        const value = channel / 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const failures = [];
      for (const element of document.querySelectorAll('main *, header *, footer *')) {
        if (!element.getClientRects().length || !element.textContent.trim()) continue;
        if (element.matches('a, button') && element.getBoundingClientRect().height < 44) failures.push(`small target: ${element.textContent}`);
        if (element.childElementCount || element.matches('script, style, option, select, textarea')) continue;
        const style = getComputedStyle(element);
        const foreground = rgb(style.color);
        let ancestor = element;
        let background;
        while (ancestor) {
          const candidate = rgb(getComputedStyle(ancestor).backgroundColor);
          if (candidate.length === 3 || candidate[3] === 1) { background = candidate; break; }
          ancestor = ancestor.parentElement;
        }
        if (!background || !foreground.length) continue;
        const first = luminance(foreground); const second = luminance(background);
        const contrast = (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
        if (contrast < 4.5) failures.push(`contrast ${contrast.toFixed(2)}: ${element.textContent}`);
      }
      return failures;
    });
    expect(failures, route).toEqual([]);
  }
});
