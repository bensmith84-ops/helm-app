const test = require('node:test');
const assert = require('node:assert');
const { sampleReviews } = require('../src/routes/plm-reviews')._internal;

test('unpublished reviews get their own share and are tagged', () => {
  const pub = Array.from({ length: 400 }, (_, i) => ({ rating: i % 5 + 1, title: `p${i}`, body: 'published', source: 'bazaarvoice' }));
  const unp = Array.from({ length: 200 }, (_, i) => ({ rating: 1, title: `u${i}`, body: 'rejected one', source: 'bazaarvoice', moderation: i % 2 ? 'rejected' : 'pending' }));
  const lines = sampleReviews([...unp, ...pub]);
  const tagged = lines.filter((l) => l.includes('not published'));
  assert.strictEqual(tagged.length, 90);
  assert.ok(lines.filter((l) => !l.includes('not published') && /\[[123]★/.test(l)).length >= 100, 'published low-star reviews still included');
  assert.ok(tagged.some((l) => l.includes('(pending)')) && tagged.some((l) => l.includes('(rejected)')));
});
