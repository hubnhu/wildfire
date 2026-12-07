import assert from 'node:assert/strict';

// Compare every card, including those outside the scroller viewport.
export async function checkProjectCardAlignment(page) {
  const cards = await page.locator('.project-card').evaluateAll((elements) => elements.map((card) => {
    const rect = (element) => {
      const { top, bottom, left, height } = element.getBoundingClientRect();
      return { top, bottom, left, height };
    };
    const summary = card.querySelector('.project-summary');
    const facts = card.querySelector('.card-facts');
    const recruitment = card.querySelector('.recruitment-roles');
    return {
      regions: ['h3', '.status', '.project-summary', '.project-details', '.card-facts'].map((selector) => rect(card.querySelector(selector))),
      labels: [...facts.querySelectorAll('dt')].map(rect),
      values: [...facts.querySelectorAll('dd')].map(rect),
      summaryLineHeight: parseFloat(getComputedStyle(summary).lineHeight),
      recruitmentHeight: rect(recruitment).height,
      recruitmentLineHeight: parseFloat(getComputedStyle(recruitment).lineHeight),
      fits: card.scrollWidth <= card.clientWidth,
    };
  }));
  assert(cards.length > 0);
  const same = (actual, expected, label) => assert(Math.abs(actual - expected) < 1, `${label}: ${actual} vs ${expected}`);
  for (const card of cards) {
    same(card.regions[2].height, card.summaryLineHeight * 5, 'summary reserves five lines');
    same(card.recruitmentHeight, card.recruitmentLineHeight * 3, 'recruitment reserves three lines');
    assert(card.fits, 'card must not overflow horizontally');
    for (let index = 0; index < card.regions.length; index++) {
      same(card.regions[index].top, cards[0].regions[index].top, `region ${index} top`);
      same(card.regions[index].bottom, cards[0].regions[index].bottom, `region ${index} bottom`);
    }
    for (let index = 0; index < card.labels.length; index++) {
      same(card.labels[index].top, cards[0].labels[index].top, `label ${index} across cards`);
      same(card.values[index].top, cards[0].values[index].top, `value ${index} across cards`);
      same(card.labels[index].top, card.values[index].top, `label/value ${index} within card`);
      same(card.labels[index].left, card.labels[0].left, `label ${index} column`);
      same(card.values[index].left, card.values[0].left, `value ${index} column`);
    }
  }
}
