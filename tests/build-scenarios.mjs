import assert from 'node:assert/strict';
import { readFile, writeFile, rm, access } from 'node:fs/promises';
import { spawnSync, spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { checkProjectCardAlignment, projectHeadingLayout, FULL_DISPLAY_WIDTH } from './helpers/project-card-layout.mjs';

const projectPath = 'src/data/projects.json';
const initiatorPath = 'src/data/initiators.json';
const rolePath = 'src/data/roles.json';
const sitePath = 'src/data/site.json';
const originalInitiators = await readFile(initiatorPath);
const originalRoles = await readFile(rolePath);
const originalSite = await readFile(sitePath);
const initiators = JSON.parse(originalInitiators);
const roles = JSON.parse(originalRoles);
const site = JSON.parse(originalSite);
const termsPath = 'src/data/terms/current.json';
const archivePath = 'src/data/terms/archive/2026-09-01.json';
const originalProjects = await readFile(projectPath);
const originalTerms = await readFile(termsPath);
const projects = JSON.parse(originalProjects.toString());
const terms = JSON.parse(originalTerms.toString());
try { await access(archivePath); throw new Error('测试归档路径已被真实数据占用，停止。'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const build = () => {
  const result = spawnSync('npm', ['run', 'build:draft'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
};
const read = (path) => readFile(`dist/${path}`, 'utf8');
const checkParticipantTotals = async (page, expectedTotal = site.participantCount) => {
  assert.equal(await page.locator('.community-members').count(), 2);
  assert.equal(await page.locator('#top .community-members svg').count(), 1);
  assert.equal(await page.locator('#projects .community-members svg').count(), 1);
  assert.equal((await page.locator('#top .community-members').textContent()).trim(), `已有 ${expectedTotal} 人加入野火`);
  assert.equal((await page.locator('#projects .community-members').textContent()).trim(), `已有 ${expectedTotal} 人参与`);
  assert.equal(await page.locator('.project-card .project-members').count(), 0);
};
let server;
let browser;
try {
  server = spawn(process.execPath, ['scripts/serve.mjs'], { env: { ...process.env, PORT: '4322' }, stdio: 'pipe' });
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`Local server exited: ${code}`)));
  });
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await chromium.launch(existsSync(chrome) ? { executablePath: chrome } : {});
  const page = await browser.newPage({ baseURL: 'http://127.0.0.1:4322', viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
  const scenarios = [
    ['unpublished-fixture', [...projects, { ...projects[0], slug: 'unpublished-example', name: '未发布测试项目', published: false }], projects.length],
    ['hide-point', projects.map((project) => ({ ...project, published: project.slug === 'point' ? false : project.published })), projects.length - 1],
    ['one-project', projects.map((project) => ({ ...project, published: project.slug === 'taste' })), 1],
    ['ten-projects', Array.from({ length: 10 }, (_, index) => ({ ...projects[0], slug: `test-${index}`, name: `测试项目 ${index}`, published: true })), 10],
  ];
  for (const [label, data, count] of scenarios) {
    await writeFile(projectPath, JSON.stringify(data, null, 2)); build();
    const home = await read('index.html');
    const apply = await read('apply/index.html');
    const initiator = await read('initiators/bai/index.html');
    assert.equal((home.match(/class="project-card"/g) || []).length, count);
    assert.match(home, new RegExp(`data-count>${count}</span>`));
    assert.equal((apply.match(/<option /g) || []).length, 1 + data.filter((item) => item.published).length);
    assert(apply.includes('value="any"'));
    assert.equal((initiator.match(/class="initiator-project stack/g) || []).length, data.filter((item) => item.published && item.initiator === 'bai').length);
    if (label === 'unpublished-fixture') {
      for (const html of [home, apply, initiator]) assert(!html.includes('未发布测试项目'));
      await page.goto('http://127.0.0.1:4322/apply?project=unpublished-example');
      assert.equal(await page.locator('#f-project').inputValue(), 'any');
    }
    if (label === 'hide-point') {
      assert(!home.includes('/projects/point')); assert(!apply.includes('value="point"')); assert(!initiator.includes('/projects/point'));
      const response = await fetch('http://127.0.0.1:4322/projects/point'); assert.equal(response.status, 404);
    }
    for (const path of ['/', '/apply', '/initiators/bai']) {
      await page.goto(`http://127.0.0.1:4322${path}`);
      if (path === '/') await checkParticipantTotals(page);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label} overflows ${path}`);
    }
    console.log(`PASS ${label}: cards/count/options/initiator and 390px layout`);
  }

  // Names at the 14-unit limit show in full from 360px. All-caps names may be cut depending on the
  // system font, so they are only required to stay on one line inside the card.
  for (const [label, name, fullFrom] of [
    ['chinese', '野'.repeat(9), FULL_DISPLAY_WIDTH],
    ['english', 'Holdem Manager', FULL_DISPLAY_WIDTH],
    ['mixed', '「野火」！野Point', FULL_DISPLAY_WIDTH],
    ['uppercase', 'HOLDEM MANAGER', Infinity],
  ]) {
    await writeFile(projectPath, JSON.stringify(projects.map((project, index) => index === 0 ? { ...project, name } : project))); build();
    for (const width of [320, FULL_DISPLAY_WIDTH, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      const card = page.locator(`[data-project="${projects[0].slug}"]`);
      assert.equal(await card.locator('h3').textContent(), name);
      assert.equal(await card.locator('h3').getAttribute('title'), name);
      const heading = await projectHeadingLayout(card);
      const at = `${label} name "${name}" at ${width}px`;
      assert(heading.statusBelowName && heading.statusLeftAligned, `${at}: status is not below and left-aligned`);
      assert(heading.singleLine && heading.fitsCard, `${at}: name wraps or overflows the card`);
      if (width >= fullFrom) assert(heading.nameFullyVisible, `${at}: name is cut off`);
      if (width === 320 && label === 'chinese') assert(!heading.nameFullyVisible, `${at}: expected an ellipsis below 360px`);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (width === 390) await card.screenshot({ path: `artifacts/screenshots/project-heading-${label}-mobile.png` });
    }
  }
  await writeFile(projectPath, originalProjects);
  await page.setViewportSize({ width: 390, height: 844 });
  console.log('PASS project headings: names at the limit show in full from 360px, status sits below and left-aligned, all-caps names stay on one line');

  // A long summary, every role with large counts, a long collaboration text and a card without details.
  const alignmentProjects = projects.map((project, index) => ({
    ...project,
    oneLiner: index === 0 ? '野'.repeat(70) : index === 1 ? 'W'.repeat(70) : '短简介',
    hasDetailPage: index !== 2,
    collaboration: index === 0 ? '合成合作条件'.repeat(8) : project.collaboration,
    roles: index === 0
      ? roles.map(({ id }) => ({ role: id, description: '合成岗位说明', filledCount: 12, requiredCount: 40 }))
      : project.roles.slice(0, 1),
  }));
  await writeFile(projectPath, JSON.stringify(alignmentProjects)); build();
  for (const width of [320, FULL_DISPLAY_WIDTH, 390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    const cards = await checkProjectCardAlignment(page);
    const firstCard = page.locator(`[data-project="${projects[0].slug}"]`);
    const first = cards.find((card) => card.slug === projects[0].slug);
    assert.equal(await firstCard.locator('.project-summary').textContent(), '野'.repeat(70));
    assert.deepEqual(first.roles.map((role) => role.text), roles.map(({ name }) => `${name}（12/40）`), `every role is listed at ${width}px`);
    const summaryCut = await firstCard.locator('.project-summary').evaluate((element) => element.scrollHeight > element.clientHeight + 1);
    assert.equal(summaryCut, width < FULL_DISPLAY_WIDTH, `70-character summary ${summaryCut ? 'is cut' : 'is complete'} at ${width}px`);
    assert.equal(await page.locator(`[data-project="${projects[2].slug}"] .project-details a`).count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await firstCard.locator('.project-link').click();
    assert.equal(await page.locator('.role-card').count(), roles.length, 'details retain every recruitment position');
    await page.goto('/');
    if (width !== 320) await page.locator('.project-scroller').screenshot({ path: `artifacts/screenshots/project-alignment-${width}.png` });
  }
  console.log('PASS card alignment: summaries up to five lines, every role shown and unsplit from 360px, shared separators and fact rows, missing detail links');

  // Short summaries do not reserve five lines.
  await writeFile(projectPath, JSON.stringify(projects.map((project) => ({ ...project, oneLiner: '短简介' })))); build();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/');
  const shortCards = await checkProjectCardAlignment(page);
  assert(shortCards.every((card) => card.summaryLines < 1.05), `one-line summaries take ${shortCards.map((card) => card.summaryLines.toFixed(2)).join(', ')} lines`);
  await writeFile(projectPath, originalProjects);
  await page.setViewportSize({ width: 390, height: 844 });
  console.log('PASS short summaries: the summary row shrinks to the longest summary');

  for (const participantCount of [0, 37]) {
    await writeFile(sitePath, JSON.stringify({ ...site, participantCount })); build();
    await page.goto('/');
    await checkParticipantTotals(page, participantCount);
  }
  await writeFile(sitePath, originalSite);
  console.log('PASS site participants: both totals follow site data, including zero, independently of projects and roles');

  // Fresh processes import the edited JSON graph, avoiding the local server's module cache.
  const checkApplication = (project, role, expected, projectName) => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { handleApply } from './worker/index.mjs';
      import { termsVersion, site } from './src/lib/content.mjs';
      import { createLocalD1, createLocalR2 } from './scripts/local-bindings.mjs';
      const [project, role, expected, projectName] = process.argv.slice(1);
      const form = new FormData();
      for (const [key, value] of Object.entries({ name: '数据场景申请', contact: 'synthetic@example.invalid', status: 'student', project, time: '测试投入', tos: 'yes', termsVersion })) form.set(key, value);
      form.set('role', role); form.set('resume', new File(['%PDF-1.4\\n'], 'synthetic.pdf', { type: 'application/pdf' }));
      let mail, calls = 0;
      const response = await handleApply(new Request('https://example.invalid/api/apply', { method: 'POST', body: form, headers: { Accept: 'application/json' } }), {
        EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 'synthetic-only', EMAIL_FROM: 'sender@example.invalid', APPLY_TO_EMAIL: 'owner@example.invalid', TERMS_VERSION: termsVersion, RESUME_MAX_MB: String(site.resumeMaxMb), APPLY_RATE_LIMITER: { limit: async () => ({ success: true }) }, DB: createLocalD1(), FILES: createLocalR2(),
      }, { fetcher: async (_url, init) => { calls++; mail = JSON.parse(init.body); return Response.json({ id: 'synthetic-message' }); } });
      assert.equal(response.status, Number(expected));
      if (Number(expected) === 200) {
        assert.equal(calls, 1); assert.equal(mail.subject, '【野火申请】数据场景申请 · ' + projectName);
        assert(mail.text.includes('想加入哪个项目：' + projectName)); assert(mail.text.includes('想做的岗位：测试岗位'));
        assert.deepEqual(mail.to, ['owner@example.invalid']);
      } else {
        assert.equal(calls, 0); assert.equal((await response.json()).message, '这个项目暂未开放申请，请重新选择。');
      }
    `, project, role, String(expected), projectName], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  };
  const newInitiator = { slug: 'synthetic-founder', name: '测试发起人', oneLiner: '合成发起人介绍', bio: ['合成简介'], xhsUrl: initiators[0].xhsUrl, links: [{ label: '合成博客', url: 'https://example.invalid/blog' }] };
  const newRole = { id: 'synthetic-role', name: '测试岗位' };
  const newProject = { ...projects[0], slug: 'synthetic-project', name: '测试开放项目', initiator: newInitiator.slug, hasDetailPage: true, about: ['合成项目介绍'], progress: ['合成进展'], roles: [{ role: newRole.id, description: '合成岗位说明' }] };
  const data = [...projects, newProject];
  await writeFile(initiatorPath, JSON.stringify([...initiators, newInitiator, { ...newInitiator, slug: 'synthetic-orphan', name: '没有已发布项目的发起人' }]));
  await writeFile(rolePath, JSON.stringify([...roles, newRole]));
  await writeFile(sitePath, JSON.stringify({ ...site, founder: newInitiator.slug }));
  await writeFile(projectPath, JSON.stringify(data)); build();
  const home = await read('index.html');
  assert.equal((home.match(/class="project-card"/g) || []).length, projects.length + 1);
  assert(home.includes(`data-count>${projects.length + 1}</span>`));
  assert(home.includes('测试开放项目') && home.includes('测试岗位（0/4）'));
  assert(home.includes('<h2>测试发起人</h2>'));
  const initiator = await read(`initiators/${newInitiator.slug}/index.html`);
  assert(initiator.includes('测试发起人') && initiator.includes('/projects/synthetic-project'));
  assert(!existsSync('dist/initiators/synthetic-orphan/index.html'));
  await page.goto(`http://127.0.0.1:4322/initiators/${newInitiator.slug}`);
  const publicLink = page.getByRole('link', { name: '合成博客', exact: true });
  assert.equal(await publicLink.getAttribute('href'), 'https://example.invalid/blog');
  assert.equal(await publicLink.getAttribute('target'), '_blank');
  assert.equal(await publicLink.getAttribute('rel'), 'noopener noreferrer');
  const detail = await read(`projects/${newProject.slug}/index.html`);
  assert(detail.includes('测试开放项目') && detail.includes('测试岗位') && detail.includes('合成岗位说明'));
  assert(!detail.includes('是一份真实工作的样子'));
  assert(detail.includes('/apply?project=synthetic-project') && detail.includes('想做测试开放项目？'));
  const extendedApply = await read('apply/index.html');
  assert(extendedApply.includes('value="synthetic-project">测试开放项目</option>'));
  assert(extendedApply.includes('name="role" value="synthetic-role"') && extendedApply.includes('测试岗位'));
  checkApplication(newProject.slug, newRole.id, 200, newProject.name);
  for (const route of ['/', '/apply', '/initiators/synthetic-founder', '/projects/synthetic-project']) {
    await page.goto(`http://127.0.0.1:4322${route}`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `data-only addition overflows ${route}`);
  }
  console.log('PASS data-only addition: founder, role, project, pages, options and backend/email name');

  // Build real pages from synthetic recruitment data, then exercise both JS and no-JS paths.
  const jsPage = await browser.newPage({ baseURL: 'http://127.0.0.1:4322', viewport: { width: 390, height: 844 } });
  newProject.roles[0].filledCount = 5;
  newProject.roles[0].requiredCount = 4;
  await writeFile(projectPath, JSON.stringify(data)); build();
  await page.goto('/');
  const recruitmentCard = page.locator('[data-project="synthetic-project"]');
  assert.equal(await recruitmentCard.locator('.status').textContent(), '已上线 · 已满员');
  assert.equal(await recruitmentCard.locator('.status').evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(92, 95, 84)');
  await checkParticipantTotals(page);
  assert((await recruitmentCard.textContent()).includes('测试岗位（5/4）'));
  await recruitmentCard.screenshot({ path: 'artifacts/screenshots/recruitment-full-example.png' });
  for (const applicationPage of [page, jsPage]) {
    await applicationPage.goto('/apply?project=synthetic-project');
    const option = applicationPage.locator('option[value="synthetic-project"]');
    assert.equal(await option.textContent(), '测试开放项目（已满员，无法申请）');
    assert.equal(await option.isDisabled(), true);
    assert.equal(await applicationPage.locator('#f-project').inputValue(), 'any');
  }
  await page.goto('/projects/synthetic-project');
  assert.equal(await page.locator('.button-row a').getAttribute('href'), '/apply');
  checkApplication(newProject.slug, newRole.id, 400, newProject.name);
  let posts = 0;
  await jsPage.route('**/api/apply', async (route) => { posts++; await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  await jsPage.locator('#f-name').fill('合成测试');
  await jsPage.locator('#f-contact').fill('synthetic@example.invalid');
  await jsPage.locator('[name=status][value=student]').check();
  await jsPage.locator('#f-time').fill('测试投入');
  await jsPage.locator('#f-resume').setInputFiles({ name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') });
  await jsPage.locator('#f-tos').check();
  await jsPage.locator('#f-project').evaluate((select) => { select.value = 'synthetic-project'; });
  await jsPage.locator('[type=submit]').click();
  assert.equal(await jsPage.locator('#form-error').textContent(), '这个项目已满员，请重新选择。');
  assert.equal(posts, 0);
  console.log('PASS full project: overfilled roles, unchanged site participants, gray label, disabled option, preselection and API rejection');

  const allFull = data.map((project) => ({ ...project, roles: project.roles.map((role) => ({ ...role, filledCount: 4, requiredCount: 4 })) }));
  await writeFile(projectPath, JSON.stringify(allFull)); build();
  await page.goto('/');
  await checkParticipantTotals(page);
  assert.equal(await page.locator('.project-card .status-full').count(), allFull.length);
  assert.deepEqual(await page.locator('.project-card .status').allTextContents(), allFull.map((project) => `${project.status} · 已满员`));
  for (const link of await page.getByRole('link', { name: '申请加入', exact: true }).all()) assert.equal(await link.getAttribute('href'), '/apply');
  await page.goto('/apply');
  assert.equal(await page.locator('#f-project option:disabled').count(), allFull.length);
  assert.equal(await page.locator('option[value=any]').isEnabled(), true);
  checkApplication('any', newRole.id, 200, site.generalApplicationLabel);
  console.log('PASS all full: global application links and general application remain available');

  newProject.roles[0].filledCount = 3;
  await writeFile(projectPath, JSON.stringify(data)); build();
  await page.goto('/');
  assert.equal(await recruitmentCard.locator('.status').textContent(), '已上线 · 招募中');
  assert.equal(await recruitmentCard.locator('.status').evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(255, 106, 43)');
  assert.equal(await recruitmentCard.locator('.status').evaluate((element) => element.scrollWidth <= element.clientWidth), true);
  await jsPage.goto('/apply?project=synthetic-project');
  assert.equal(await jsPage.locator('#f-project').inputValue(), 'synthetic-project');
  assert.equal(await jsPage.locator('option[value="synthetic-project"]').isEnabled(), true);
  checkApplication(newProject.slug, newRole.id, 200, newProject.name);
  await jsPage.close();
  console.log('PASS reopened project: card, option, preselection and backend update together');

  newProject.published = false;
  await writeFile(projectPath, JSON.stringify(data)); build();
  assert(!(await read('apply/index.html')).includes('value="synthetic-project"'));
  assert(!existsSync('dist/projects/synthetic-project/index.html'));
  checkApplication(newProject.slug, newRole.id, 400, newProject.name);
  console.log('PASS project unpublished: option and page removed, backend rejection without email');
  await writeFile(initiatorPath, originalInitiators);
  await writeFile(rolePath, originalRoles);
  await writeFile(sitePath, originalSite);

  // Reject each invalid relationship before page generation.
  const invalidCases = [
    ...['野'.repeat(71), 'W'.repeat(71), '中A1! '.repeat(14) + '!'].map((oneLiner) => [projectPath, projects.map((project, index) => index === 0 ? { ...project, oneLiner } : project), '项目简介不得超过70个字符']),
    ...['野'.repeat(10), 'W'.repeat(15), '野'.repeat(9) + 'A'].map((name) => [projectPath, projects.map((project, index) => index === 0 ? { ...project, name } : project), '超过上限 14']),
    ...[{ label: ' ', url: 'https://example.invalid' }, { label: '博客', url: 'http://example.invalid' }, { label: '博客' }].map((link) => [initiatorPath, initiators.map((item, i) => i === 0 ? { ...item, links: [link] } : item), '发起人链接需要非空 label 和 https:// URL']),
    [initiatorPath, initiators.map((item, i) => i === 0 ? { ...item, links: {} } : item), '发起人 links 必须为数组'],
    [rolePath, [...roles, roles[0]], '岗位 id 不得重复'],
    [projectPath, projects.map((item, i) => i === 0 ? { ...item, roles: [{ role: 'missing-role' }] } : item), '项目岗位不存在'],
    [projectPath, projects.map((item, i) => i === 0 ? { ...item, initiator: '' } : item), '已发布项目必须有发起人'],
    [projectPath, projects.map((item, i) => i === 0 ? { ...item, initiator: 'missing-founder' } : item), '发起人不存在'],
    [projectPath, projects.map((item) => item.hasDetailPage ? { ...item, roles: item.roles.map(({ role }) => ({ role })) } : item), '详情页岗位需要说明'],
    ...[-1, 1.5, '21', null].map((participantCount) => [sitePath, { ...site, participantCount }, 'participantCount 必须为非负安全整数']),
    [projectPath, projects.map((item, i) => i === 0 ? { ...item, roles: item.roles.map((role) => ({ ...role, filledCount: '4' })) } : item), 'filledCount 必须为非负安全整数'],
    [projectPath, projects.map((item, i) => i === 0 ? { ...item, roles: item.roles.map((role) => ({ ...role, requiredCount: 1.5 })) } : item), 'requiredCount 必须为非负安全整数'],
    [sitePath, { ...site, founder: 'missing-founder' }, '站点发起人不存在'],
  ];
  const originals = new Map([[initiatorPath, originalInitiators], [projectPath, originalProjects], [rolePath, originalRoles], [sitePath, originalSite]]);
  await writeFile(projectPath, originalProjects);
  for (const [path, invalid, message] of invalidCases) {
    await writeFile(path, JSON.stringify(invalid));
    try {
      const result = spawnSync(process.execPath, ['scripts/validate-data.mjs'], { encoding: 'utf8' });
      assert.notEqual(result.status, 0); assert((result.stdout + result.stderr).includes(message));
    } finally { await writeFile(path, originals.get(path)); }
  }
  console.log('PASS data validation: catalog, founder, role descriptions and publication/application constraints');
  await writeFile(projectPath, originalProjects);
  const oldTerms = { ...terms, version: '2026-09-01' };
  await writeFile(archivePath, JSON.stringify(oldTerms, null, 2));
  await writeFile(termsPath, JSON.stringify(terms, null, 2)); build();
  const archive = await read('terms/archive/2026-09-01/index.html');
  assert(archive.includes('2026-09-01'));
  await page.goto('http://127.0.0.1:4322/terms/archive/2026-09-01');
  const archivedText = await page.locator('body').innerText();
  for (const section of oldTerms.sections) {
    assert(archivedText.includes(section.title));
    for (const text of [...section.paragraphs, ...section.items]) assert(archivedText.includes(text));
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const current = await read('terms/index.html');
  const apply = await read('apply/index.html');
  assert(current.includes(`data-terms-version>最后更新：${terms.version}`));
  assert(apply.includes(`name="termsVersion" value="${terms.version}"`));
  console.log('PASS terms archive: full original text, public route, mobile layout and shared current version');
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill('SIGTERM'); await new Promise((resolve) => server.once('exit', resolve));
  }
  await writeFile(projectPath, originalProjects);
  await writeFile(termsPath, originalTerms);
  await writeFile(initiatorPath, originalInitiators);
  await writeFile(rolePath, originalRoles);
  await writeFile(sitePath, originalSite);
  await rm(archivePath, { force: true });
  build();
  console.log('Restored project, initiator, role, site data and current terms; regenerated draft build.');
}
