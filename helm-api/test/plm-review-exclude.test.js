const test = require('node:test');
const assert = require('node:assert');
const { excludeMatcher } = require('../src/routes/plm-reviews')._internal;

test('reviews: excluded terms match page addresses and quotes', () => {
  const m = excludeMatcher(['Power Pebbles']);
  assert.equal(m('https://uk.earthbreeze.com/products/power-pebbles-dishwasher-tablets', 'No residue'), true);
  assert.equal(m('https://example.com', 'I tried the Power Pebbles and...'), true);
  assert.equal(m('https://earthbreeze.com/pages/p/pure-clean', 'Best tablets'), false);
  assert.equal(excludeMatcher([])('anything'), false);
});
