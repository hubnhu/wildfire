// Records which of the links to the project submission form was used. The place is fixed in the page, not typed by anyone.
document.querySelectorAll<HTMLAnchorElement>('[data-submit-entry]').forEach((link) => {
  link.addEventListener('click', () => {
    const analyticsWindow = window as Window & { dataLayer?: unknown[] };
    analyticsWindow.dataLayer ??= [];
    analyticsWindow.dataLayer.push({ event: 'project_submit_entry_click', entry_location: link.dataset.submitEntry });
  });
});
