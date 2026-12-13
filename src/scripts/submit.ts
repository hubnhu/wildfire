const form = document.querySelector<HTMLFormElement>('#submission-form');
if (form) {
  // Custom validation gives Chinese feedback under each field, whatever the browser locale.
  form.noValidate = true;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const file = form.querySelector<HTMLInputElement>('[name="file"]')!;
  const removeFile = form.querySelector<HTMLButtonElement>('[data-remove-file]')!;
  const consent = form.querySelector<HTMLInputElement>('[name="tos"]')!;
  const dialog = (result: string) => document.querySelector<HTMLDialogElement>(`[data-result="${result}"]`)!;
  const value = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value.trim();
  const maxMb = Number(form.dataset.fileMax);

  // One rule per field, in form order; each returns the message to show, or nothing when the field is fine.
  const rules: Record<string, () => string | undefined> = {
    name: () => (value('name') ? undefined : '请填写你的名字'),
    email: () => {
      if (!value('email')) return '请填写联系邮箱';
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value('email')) ? undefined : '请填写有效的邮箱地址';
    },
    projectName: () => (value('projectName') ? undefined : '请填写项目名称'),
    support: () => (form.querySelector('[name="support"]:checked') ? undefined : '请选择希望获得的支持'),
    summary: () => (value('summary') ? undefined : '请填写项目简介'),
    file: () => {
      // The input takes one file; a second one can only arrive at the server, which refuses it.
      const chosen = file.files?.[0];
      if (!chosen) return undefined;
      if (!/\.(pdf|ppt|pptx|doc|docx)$/i.test(chosen.name)) return '请上传PDF、PPT/PPTX、DOC/DOCX类型文件';
      return chosen.size > maxMb * 1024 * 1024 ? `文件不能超过${maxMb}MB，较大的材料可以填写链接` : undefined;
    },
    tos: () => (consent.checked ? undefined : '请勾选参与须知'),
  };
  const group = (name: string) => form.querySelector<HTMLElement>(`[data-field="${name}"]`)!;
  const show = (name: string, message?: string) => {
    const error = group(name).querySelector<HTMLElement>('.field-error')!;
    error.textContent = message ?? '';
    error.hidden = !message;
    group(name).querySelectorAll('input, textarea').forEach((control) => {
      if (message) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
    });
  };
  // Shows every given error and brings the first one, in form order, into view.
  const reveal = (errors: Record<string, string | undefined>) => {
    const failed = Object.keys(rules).filter((name) => errors[name]);
    for (const name of Object.keys(rules)) show(name, errors[name]);
    if (!failed.length) return false;
    group(failed[0]).scrollIntoView({ block: 'start' });
    group(failed[0]).querySelector<HTMLElement>('input, textarea')!.focus({ preventScroll: true });
    return true;
  };
  // A field already marked wrong is checked again as it changes; the other marks stay.
  const recheck = (event: Event) => {
    const name = (event.target as HTMLElement).closest<HTMLElement>('[data-field]')?.dataset.field;
    if (name && !group(name).querySelector<HTMLElement>('.field-error')!.hidden) show(name, rules[name]());
  };
  form.addEventListener('input', recheck);
  form.addEventListener('change', recheck);
  file.addEventListener('change', () => { removeFile.hidden = !file.files?.length; });
  removeFile.addEventListener('click', () => {
    file.value = '';
    file.dispatchEvent(new Event('change', { bubbles: true }));
    file.focus();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (reveal(Object.fromEntries(Object.entries(rules).map(([name, rule]) => [name, rule()])))) return;
    // A disabled button also stops a second submission by the keyboard.
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = submit.dataset.busyLabel!;
    form.setAttribute('aria-busy', 'true');
    // One id per press: the server passes it on so a request the network delivers twice is mailed once.
    (form.elements.namedItem('requestId') as HTMLInputElement).value = crypto.randomUUID?.() ?? '';
    // No answer within a minute counts as a failed submission.
    const waiting = new AbortController();
    const deadline = setTimeout(() => waiting.abort(), 60000);
    try {
      const response = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' }, signal: waiting.signal });
      const result = await response.json();
      if (response.ok && result.ok === true) {
        const analyticsWindow = window as Window & { dataLayer?: unknown[] };
        analyticsWindow.dataLayer ??= [];
        // Analytics carry the form only, never anything the person typed.
        analyticsWindow.dataLayer.push({ event: 'project_submit_success', form_id: 'project-submission-form' });
        form.reset();
        removeFile.hidden = true;
        dialog('sent').showModal();
        return;
      }
      if (response.status === 409 && /^\d{4}-\d{2}-\d{2}$/.test(result.termsVersion || '')) {
        (form.elements.namedItem('termsVersion') as HTMLInputElement).value = result.termsVersion;
        consent.checked = false;
        reveal({ tos: result.message });
        return;
      }
      // The server names the fields it refused; anything else is a failed submission.
      if (!(result.errors && reveal(result.errors))) dialog('failed').showModal();
    } catch {
      dialog('failed').showModal();
    } finally {
      clearTimeout(deadline);
      submit.disabled = false;
      submit.textContent = label;
      form.removeAttribute('aria-busy');
    }
  });
}
