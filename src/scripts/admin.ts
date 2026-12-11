// Applicant-supplied text is only ever written with textContent, never as HTML.
type Named = { name: string };
type Meta = {
  email: string; pageSize: number; statuses: Record<string, string>; applicantStatuses: Record<string, string>;
  projects: (Named & { slug: string })[]; roles: (Named & { id: string })[];
};
type Row = { id: string; submitted_at: string; name: string; real_name: string; project: string; status: string; resume_key: string | null; roles: string[] };
type Detail = Row & {
  original_name: string | null; original_contact: string | null; original_applicant_status: string | null; original_time: string | null;
  edited_at: string | null; joined_project: string | null; joined_role: string | null;
  contact: string; applicant_status: string; time: string; work: string; why: string; terms_version: string; resume_name: string; resume_size: number;
  events: { status: string; created_at: string }[]; notes: { id: string; body: string; created_at: string }[];
  others: { id: string; submitted_at: string; project: string; status: string }[];
};
type Stats = {
  total: number; byProject: Record<string, number>; byRole: Record<string, number>; byStatus: Record<string, number>;
  byWeek: { week: string; total: number }[]; reached: Record<string, number>; medianHoursToContact: number | null;
};

const page = document.body.dataset.page;
const errorBox = document.querySelector<HTMLElement>('#admin-error')!;
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const params = new URLSearchParams(location.search);

function showError(message: string) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  errorBox.focus();
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (response.status === 401) { location.href = '/admin/login'; throw new Error('请先登录。'); }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || '操作没有成功，请稍后再试。');
  return data as T;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const beijingTime = (iso: string) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(iso));

function labels(meta: Meta) {
  const projects = Object.fromEntries(meta.projects.map(({ slug, name }) => [slug, name]));
  const roles = Object.fromEntries(meta.roles.map(({ id, name }) => [id, name]));
  return {
    project: (slug: string) => projects[slug] ?? slug,
    role: (id: string) => roles[id] ?? id,
    status: (id: string) => meta.statuses[id] ?? id,
    applicantStatus: (id: string) => meta.applicantStatuses[id] ?? id,
  };
}

function fillSelect(select: HTMLSelectElement, options: [string, string][], selected: string) {
  for (const [value, label] of options) {
    const option = el('option', label);
    option.value = value;
    select.append(option);
  }
  select.value = selected;
}

function restoreDates() {
  for (const name of ['from', 'to']) $<HTMLInputElement>(`#f-${name}`).value = params.get(name) || '';
}

async function startShell() {
  const meta = await call<Meta>('/api/admin/meta');
  $('#admin-email').textContent = meta.email;
  $('#admin-logout').addEventListener('click', async () => {
    try { await call('/api/admin/logout', 'POST'); location.href = '/admin/login'; }
    catch (error) { showError((error as Error).message); }
  });
  return meta;
}

// The list's search, filters and page, kept for this browser tab so the list comes back as it was left.
const LIST_STATE = 'wildfire-admin-list';
function rememberedList() { try { return sessionStorage.getItem(LIST_STATE) ?? ''; } catch { return ''; } }
function rememberList(query: string) {
  try { if (query) sessionStorage.setItem(LIST_STATE, query); else sessionStorage.removeItem(LIST_STATE); } catch { /* Private windows may refuse storage; the list still works. */ }
}

async function listPage() {
  // Taken over before anything is awaited: the form must never submit on its own.
  $('#search').addEventListener('submit', (event) => event.preventDefault());
  // An address with its own filters wins; a bare /admin returns to what was last shown.
  const opened = location.search.length > 1 ? location.search.slice(1) : rememberedList();
  // An address from before search words were kept out of it is cleaned at once, whatever happens next.
  if (new URLSearchParams(location.search).has('q')) {
    rememberList(opened);
    history.replaceState(null, '', location.pathname);
  }
  const meta = await startShell();
  const label = labels(meta);
  let state = new URLSearchParams(opened);
  const filters = { project: $<HTMLSelectElement>('#f-project'), role: $<HTMLSelectElement>('#f-role'), status: $<HTMLSelectElement>('#f-status') };
  const search = $<HTMLInputElement>('#f-q');
  const previous = $<HTMLButtonElement>('#page-prev');
  const next = $<HTMLButtonElement>('#page-next');
  fillSelect(filters.project, meta.projects.map(({ slug, name }) => [slug, name]), state.get('project') || '');
  fillSelect(filters.role, meta.roles.map(({ id, name }) => [id, name]), state.get('role') || '');
  fillSelect(filters.status, Object.entries(meta.statuses), state.get('status') || '');
  search.value = state.get('q') || '';

  let latest = 0;
  async function load() {
    for (const key of [...state.keys()]) if (!state.get(key) || (key === 'page' && state.get(key) === '1')) state.delete(key);
    const query = state.toString();
    // Search words can be a name or a contact detail and never enter the address: while a search is on,
    // the address stays bare and this tab's storage alone holds the list's state.
    history.replaceState(null, '', query && !state.get('q') ? `?${query}` : location.pathname);
    rememberList(query);
    const request = ++latest;
    const { total, items } = await call<{ total: number; items: Row[] }>(`/api/admin/applications?${query}`);
    // A slower, older answer must not overwrite a newer one.
    if (request !== latest) return;
    const current = Math.max(1, Number.parseInt(state.get('page') || '1', 10) || 1);
    const pages = Math.max(1, Math.ceil(total / meta.pageSize));
    const term = state.get('q') || '';
    const filtered = Object.keys(filters).some((key) => state.get(key));
    const count = `共 ${total} 条，第 ${current} / ${pages} 页`;
    $('#list-summary').textContent = term
      ? (total ? `搜索“${term}”，${count}` : filtered ? `在当前筛选里没有找到“${term}”。` : `没有找到“${term}”。`)
      : (total ? count : '没有符合条件的申请。');
    // The box always shows the search whose results are on screen, and is empty when there is none.
    search.value = term;
    $('#search-end').hidden = !term;
    // Nothing found inside the filters: one step to look for the same words everywhere.
    $('#search-all').hidden = !(term && filtered && !total);
    $('#f-clear').hidden = !(term || filtered);
    previous.hidden = current <= 1;
    next.hidden = current >= pages;
    $('#list-body').replaceChildren(...items.map((item) => {
      const row = el('tr');
      const name = el('td');
      const link = el('a', item.real_name);
      link.href = `/admin/application?id=${item.id}`;
      name.append(link);
      // The applicant's own name for themselves, when it differs from the admin's name for them.
      if (item.real_name !== item.name) name.append(el('div', `称呼：${item.name}`, 'admin-alias'));
      const status = el('td');
      status.append(el('span', label.status(item.status), 'status'));
      if (!item.resume_key) status.append(' ', el('span', '简历见邮件', 'status'));
      row.append(name, el('td', label.project(item.project)), el('td', item.roles.map(label.role).join('、') || '未填写'), status, el('td', beijingTime(item.submitted_at), 'nowrap'));
      return row;
    }));
  }
  const show = (changes: Record<string, string>) => {
    for (const [key, value] of Object.entries(changes)) state.set(key, value);
    load().catch((error: Error) => showError(error.message));
  };
  // Choosing a filter starts over from that filter: a search on screen ends, it is not narrowed further.
  for (const [key, select] of Object.entries(filters)) select.addEventListener('change', () => show({ [key]: select.value, q: '', page: '' }));
  $('#search-end').addEventListener('click', () => show({ q: '', page: '' }));
  $('#search-all').addEventListener('click', () => {
    for (const select of Object.values(filters)) select.value = '';
    show({ project: '', role: '', status: '', page: '' });
  });
  $('#search').addEventListener('submit', () => show({ q: search.value.trim(), page: '' }));
  // Emptying the box, by hand or with the field's own clear control, ends the search without another click.
  search.addEventListener('input', () => { if (!search.value.trim() && state.get('q')) show({ q: '', page: '' }); });
  $('#f-clear').addEventListener('click', () => {
    state = new URLSearchParams();
    for (const select of Object.values(filters)) select.value = '';
    show({});
  });
  const page = () => Math.max(1, Number.parseInt(state.get('page') || '1', 10) || 1);
  previous.addEventListener('click', () => show({ page: String(page() - 1) }));
  next.addEventListener('click', () => show({ page: String(page() + 1) }));
  await load();
}

function logItem(time: string, text: string, className: string) {
  const item = el('li', '', className);
  const head = el('div', '', 'admin-log-head');
  head.append(el('time', beijingTime(time)));
  item.append(head, el('span', text));
  return item;
}

async function detailPage() {
  const meta = await startShell();
  const label = labels(meta);
  const id = params.get('id') || '';
  const base = `/api/admin/applications/${encodeURIComponent(id)}`;
  const application = await call<Detail>(base);
  const displayName = application.real_name;
  document.title = `${displayName} · 野火后台`;
  $('#d-name').textContent = displayName;
  $('#d-status').textContent = label.status(application.status);
  $('#d-summary').textContent = `${displayName !== application.name ? `称呼“${application.name}” · ` : ''}申请${label.project(application.project)} · ${application.roles.map(label.role).join('、') || '未选岗位'} · 提交于 ${beijingTime(application.submitted_at)}`;

  if (application.others.length) {
    const others = $('#d-others');
    others.append(`此人还有 ${application.others.length} 条申请：`);
    application.others.forEach((other, index) => {
      const link = el('a', `${beijingTime(other.submitted_at)} ${label.project(other.project)}（${label.status(other.status)}）`);
      link.href = `/admin/application?id=${other.id}`;
      others.append(index ? '；' : '', link);
    });
    others.hidden = false;
  }

  const act = async (work: () => Promise<unknown>, done: () => void = () => location.reload()) => {
    try { await work(); done(); } catch (error) { showError((error as Error).message); }
  };

  // A fact the admin can change in place.
  type Edit = { field: string; value: string; options?: [string, string][]; maxLength?: number };
  const fact = (list: string, term: string, display: string, edit?: Edit, ...extra: Node[]) => {
    const value = el('dd');
    const show = () => {
      const row = el('div', '', 'admin-fact');
      row.append(el('span', display));
      if (edit) {
        const change = el('button', '修改', 'admin-plain');
        change.type = 'button';
        change.setAttribute('aria-label', `修改${term}`);
        change.addEventListener('click', open);
        row.append(change);
      }
      row.append(...extra);
      value.replaceChildren(row);
    };
    const open = () => {
      if (!edit) return;
      const form = el('form', '', 'admin-fact-form');
      let control: HTMLInputElement | HTMLSelectElement;
      if (edit.options) { control = el('select'); fillSelect(control, edit.options, edit.value); }
      else { control = el('input'); control.value = edit.value; control.maxLength = edit.maxLength ?? 200; control.required = true; }
      control.className = 'field-control';
      control.setAttribute('aria-label', term);
      const save = el('button', '保存', 'button admin-button');
      save.type = 'submit';
      const cancel = el('button', '取消', 'admin-plain');
      cancel.type = 'button';
      cancel.addEventListener('click', show);
      form.addEventListener('submit', (event) => { event.preventDefault(); act(() => call(`${base}/field`, 'POST', { field: edit.field, value: control.value })); });
      form.append(control, save, cancel);
      value.replaceChildren(form);
      control.focus();
    };
    show();
    const pair = el('div');
    pair.append(el('dt', term), value);
    $(list).append(pair);
  };
  const unset = '未填写';
  fact('#d-person', '姓名', displayName, { field: 'realName', value: displayName, maxLength: 100 });
  fact('#d-person', '称呼', application.name, { field: 'name', value: application.name, maxLength: 100 });
  const copy = el('button', '复制', 'admin-plain');
  copy.type = 'button';
  copy.setAttribute('aria-label', '复制联系方式');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(application.contact); copy.textContent = '已复制'; setTimeout(() => { copy.textContent = '复制'; }, 2000); }
    catch { showError('没有复制成功，请手动选择后复制。'); }
  });
  fact('#d-person', '联系方式', application.contact, { field: 'contact', value: application.contact, maxLength: 200 }, copy);
  fact('#d-person', '现在的状态', label.applicantStatus(application.applicant_status), { field: 'applicantStatus', value: application.applicant_status, options: Object.entries(meta.applicantStatuses) });
  fact('#d-person', '每周投入时间', application.time, { field: 'time', value: application.time, maxLength: 200 });
  if (application.edited_at) { const edited = $('#d-edited'); edited.textContent = `资料最近修改：${beijingTime(application.edited_at)}`; edited.hidden = false; }

  fact('#d-application', '想加入的项目', label.project(application.project));
  fact('#d-application', '想做的岗位', application.roles.map(label.role).join('、') || unset);
  const size = application.resume_size < 1024 * 1024 ? `${Math.max(1, Math.round(application.resume_size / 1024))} KB` : `${(application.resume_size / 1024 / 1024).toFixed(1)} MB`;
  const resumeLink = (text: string, href: string, newTab: boolean) => {
    const link = el('a', text, 'text-link');
    link.href = href;
    if (newTab) { link.target = '_blank'; link.rel = 'noopener'; }
    return link;
  };
  // Browsers can show a PDF themselves; Word files can only be downloaded.
  const resumeActions = !application.resume_key ? [el('span', '后台没有保存这份简历，请在申请邮件的附件中查看。', 'admin-fact-original')]
    : [...(application.resume_name.toLowerCase().endsWith('.pdf') ? [resumeLink('查看简历', `${base}/resume?view=1`, true)] : []), resumeLink('下载简历', `${base}/resume`, false)];
  fact('#d-application', '简历', `${application.resume_name}（${size}）`, undefined, ...resumeActions);
  fact('#d-application', '做过的东西', application.work || unset);
  fact('#d-application', '为什么想来', application.why || unset);

  fact('#d-record', '提交时间', `${beijingTime(application.submitted_at)}（北京时间）`);
  fact('#d-record', '参与须知', `已勾选同意，须知最后更新于 ${application.terms_version}`);

  // Where someone ended up only matters once they have joined.
  if (['joined', 'left'].includes(application.status)) {
    const unassigned = '未安排';
    fact('#d-joined', '实际加入的项目', application.joined_project ? label.project(application.joined_project) : unassigned, { field: 'joinedProject', value: application.joined_project ?? '', options: [['', unassigned], ...meta.projects.filter(({ slug }) => slug !== 'any').map(({ slug, name }): [string, string] => [slug, name])] });
    fact('#d-joined', '实际岗位', application.joined_role ? label.role(application.joined_role) : unassigned, { field: 'joinedRole', value: application.joined_role ?? '', options: [['', unassigned], ...meta.roles.map(({ id, name }): [string, string] => [id, name])] });
  }

  const select = $<HTMLSelectElement>('#d-status-select');
  fillSelect(select, Object.entries(meta.statuses), application.status);
  $('#status-form').addEventListener('submit', (event) => { event.preventDefault(); act(() => call(`${base}/status`, 'POST', { status: select.value })); });
  // One follow-up record: notes and status changes together, newest first. The page keeps a fixed
  // number of entries so its height never moves; the whole record opens in a dialog.
  const noteItem = (note: Detail['notes'][number]) => {
    const item = logItem(note.created_at, note.body, 'admin-note');
    const remove = el('button', '删除', 'admin-plain admin-note-delete');
    remove.type = 'button';
    remove.setAttribute('aria-label', `删除备注：${note.body.slice(0, 20)}`);
    remove.addEventListener('click', () => {
      if (confirm('确定删除这条备注吗？')) act(() => call(`${base}/notes/${note.id}`, 'DELETE'));
    });
    item.firstElementChild!.append(remove);
    return item;
  };
  const entries: { at: string; build: () => HTMLElement }[] = [
    { at: application.submitted_at, build: () => logItem(application.submitted_at, '提交申请', 'admin-event') },
    ...application.events.map((event) => ({ at: event.created_at, build: () => logItem(event.created_at, `状态改为“${label.status(event.status)}”`, 'admin-event') })),
    ...application.notes.map((note) => ({ at: note.created_at, build: () => noteItem(note) })),
  ].map((entry, index) => ({ ...entry, index })).sort((a, b) => b.at.localeCompare(a.at) || b.index - a.index);
  const shown = 3;
  const log = $('#d-log');
  log.append(...entries.slice(0, shown).map((entry) => entry.build()));
  if (entries.length > shown) {
    const dialog = $<HTMLDialogElement>('#d-log-dialog');
    $('#d-log-all').append(...entries.map((entry) => entry.build()));
    const more = el('button', `查看全部 ${entries.length} 条`, 'admin-plain');
    more.type = 'button';
    more.addEventListener('click', () => dialog.showModal());
    log.after(more);
    $('#d-log-close').addEventListener('click', () => dialog.close());
    // A click on the dimmed area outside the panel lands on the dialog element itself.
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  }

  const noteField = $<HTMLTextAreaElement>('#d-note');
  $('#note-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!noteField.value.trim()) { showError('备注不能为空。'); return; }
    act(() => call(`${base}/notes`, 'POST', { body: noteField.value }));
  });

  $('#d-delete').addEventListener('click', () => {
    if (!confirm(`确定彻底删除“${displayName}”的这条申请吗？备注、状态历史和简历会一并删除，不可恢复。`)) return;
    act(() => call(base, 'DELETE'), () => { location.href = '/admin'; });
  });
  $('#detail').hidden = false;
}

function table(target: HTMLElement, headers: string[], rows: (string | number)[][]) {
  const head = el('tr');
  headers.forEach((header, index) => head.append(el('th', header, index ? 'number' : '')));
  const thead = el('thead');
  thead.append(head);
  const tbody = el('tbody');
  if (!rows.length) { const empty = el('td', '暂无数据', 'muted'); empty.colSpan = headers.length; const row = el('tr'); row.append(empty); tbody.append(row); }
  for (const cells of rows) {
    const row = el('tr');
    cells.forEach((cell, index) => row.append(el('td', String(cell), index ? 'number' : '')));
    tbody.append(row);
  }
  target.append(thead, tbody);
}

async function statsPage() {
  const meta = await startShell();
  const label = labels(meta);
  restoreDates();
  const stats = await call<Stats>(`/api/admin/stats?${params}`);
  const share = (count: number) => (stats.total ? `${Math.round((count / stats.total) * 100)}%` : '0%');
  const hours = stats.medianHoursToContact;
  const duration = hours === null ? '暂无' : hours < 48 ? `${hours.toFixed(1)} 小时` : `${(hours / 24).toFixed(1)} 天`;
  for (const [term, value] of [['申请总数', String(stats.total)], ['提交到首次联系的时长中位数', duration]]) {
    const tile = el('div');
    tile.append(el('dt', term), el('dd', value));
    $('#s-tiles').append(tile);
  }
  const byCount = (totals: Record<string, number>, name: (key: string) => string) => Object.entries(totals).sort(([, a], [, b]) => b - a).map(([key, count]) => [name(key), count, share(count)]);
  table($('#s-reached'), ['阶段', '申请数', '占全部申请'], ['contacted', 'interviewing', 'joined'].map((stage) => [label.status(stage), stats.reached[stage], share(stats.reached[stage])]));
  table($('#s-status'), ['状态', '申请数', '占全部申请'], Object.keys(meta.statuses).map((status) => [label.status(status), stats.byStatus[status] || 0, share(stats.byStatus[status] || 0)]));
  table($('#s-project'), ['项目', '申请数', '占全部申请'], byCount(stats.byProject, label.project));
  table($('#s-role'), ['岗位', '选择次数'], Object.entries(stats.byRole).sort(([, a], [, b]) => b - a).map(([role, count]) => [label.role(role), count]));
  table($('#s-week'), ['周一日期', '申请数'], stats.byWeek.map(({ week, total }) => [week, total]));
  $('#stats').hidden = false;
}

if (page === 'login') {
  const reason = params.get('error');
  if (reason) showError(reason === 'denied' ? '这个账号没有访问权限。' : '登录没有成功，请再试一次。');
} else {
  const start = { list: listPage, detail: detailPage, stats: statsPage }[page as 'list' | 'detail' | 'stats'];
  start?.().catch((error: Error) => showError(error.message));
}
