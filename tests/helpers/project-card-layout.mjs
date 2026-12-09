import assert from 'node:assert/strict';

// Cards are guaranteed to show names and keep each role on one line from this width up.
export const FULL_DISPLAY_WIDTH = 360;

// Heading geometry of one card, as a visitor would see it.
export async function projectHeadingLayout(card) {
  return card.locator('.card-heading').evaluate((heading) => {
    const title = heading.querySelector('h3');
    const titleRect = title.getBoundingClientRect();
    const statusRect = heading.querySelector('.status').getBoundingClientRect();
    return {
      statusBelowName: statusRect.top >= titleRect.bottom,
      statusLeftAligned: Math.abs(statusRect.left - titleRect.left) < 1,
      singleLine: titleRect.height <= parseFloat(getComputedStyle(title).lineHeight) + 1,
      nameFullyVisible: title.scrollWidth <= title.clientWidth,
      fitsCard: heading.scrollWidth <= heading.clientWidth,
    };
  });
}

// Compare every card in the rail, including those outside the scroller viewport.
export async function checkProjectCardAlignment(page) {
  const width = page.viewportSize().width;
  const cards = await page.locator('.project-card').evaluateAll((elements) => elements.map((card) => {
    const rect = (element) => {
      const { top, bottom, left, right, width, height } = element.getBoundingClientRect();
      return { top, bottom, left, right, width, height };
    };
    const lineHeight = (element) => parseFloat(getComputedStyle(element).lineHeight);
    const oneLineWidth = (element) => {
      const probe = element.cloneNode(true);
      Object.assign(probe.style, { position: 'absolute', whiteSpace: 'nowrap', width: 'auto', maxWidth: 'none' });
      element.parentElement.append(probe);
      const measured = probe.getBoundingClientRect().width;
      probe.remove();
      return measured;
    };
    const summary = card.querySelector('.project-summary');
    const facts = card.querySelector('.card-facts');
    const recruitment = card.querySelector('.recruitment-roles');
    return {
      slug: card.dataset.project,
      regions: ['h3', '.status', '.project-summary', '.project-details', '.card-facts'].map((selector) => rect(card.querySelector(selector))),
      labels: [...facts.querySelectorAll('dt')].map(rect),
      values: [...facts.querySelectorAll('dd')].map(rect),
      summaryLines: rect(summary).height / lineHeight(summary),
      recruitment: { ...rect(recruitment), clipped: recruitment.scrollHeight > recruitment.clientHeight + 1 },
      roles: [...recruitment.querySelectorAll('.recruitment-role')].map((role) => ({
        text: role.textContent,
        ...rect(role),
        lines: rect(role).height / lineHeight(role),
        oneLineWidth: oneLineWidth(role),
      })),
      fits: card.scrollWidth <= card.clientWidth,
    };
  }));
  assert(cards.length > 0, 'no project cards rendered');
  const same = (actual, expected, label) => assert(Math.abs(actual - expected) < 1, `${label} at ${width}px: ${actual} vs ${expected}`);
  for (const card of cards) {
    const at = `${card.slug} at ${width}px`;
    assert(card.fits, `${at}: card overflows horizontally`);
    assert(card.summaryLines <= 5.05, `${at}: summary takes ${card.summaryLines.toFixed(2)} lines, more than five`);
    assert(!card.recruitment.clipped, `${at}: recruitment roles are clipped`);
    for (const role of card.roles) {
      assert(role.bottom <= card.recruitment.bottom + 1 && role.right <= card.recruitment.right + 1, `${at}: role ${role.text} is outside the recruitment area`);
      if (width >= FULL_DISPLAY_WIDTH && role.oneLineWidth <= card.recruitment.width) {
        assert(role.lines < 1.05, `${at}: role ${role.text} splits across ${role.lines.toFixed(2)} lines though it fits on one`);
      }
    }
    for (let index = 0; index < card.regions.length; index++) {
      same(card.regions[index].top, cards[0].regions[index].top, `${card.slug} region ${index} top`);
      same(card.regions[index].bottom, cards[0].regions[index].bottom, `${card.slug} region ${index} bottom`);
    }
    for (let index = 0; index < card.labels.length; index++) {
      same(card.labels[index].top, cards[0].labels[index].top, `${card.slug} label ${index} across cards`);
      same(card.values[index].top, cards[0].values[index].top, `${card.slug} value ${index} across cards`);
      same(card.labels[index].top, card.values[index].top, `${card.slug} label/value ${index} within card`);
      same(card.labels[index].left, card.labels[0].left, `${card.slug} label ${index} column`);
      same(card.values[index].left, card.values[0].left, `${card.slug} value ${index} column`);
    }
  }
  return cards;
}
