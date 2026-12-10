const test = require('node:test');
const assert = require('node:assert');
const survey = require('../src/lib/survey-insights');

const data = {
  title: 'Product Feedback Survey', source: 'surveymonkey', file: 'x.xlsx', fielded_from: '2026-09-28', fielded_to: '2026-11-16',
  respondents: 302, excluded_low_quality: 2, qualified: 300, completed: 56,
  headline: { satisfied: 85.7, repurchase: 75, nps: 38, nps_n: 56, better_than_previous: 51.8, worse_than_previous: 8.9 },
  questions: [
    { q: 'Have you used a scented detergent?', type: 'single', answered: 300, options: [{ label: 'Yes', count: 73, share: 24.3 }, { label: 'No', count: 227, share: 75.7 }], screened_out: ['No'] },
    { q: 'Rate', type: 'matrix', answered: 56, rows: [{ row: 'Value for price', answered: 56, options: [], top2: 71.4, bottom2: 10.7 }, { row: 'Cleaning performance', answered: 54, options: [], top2: 83.3 }] },
    { q: 'Issues', type: 'matrix', answered: 56, rows: [{ row: 'Dishes did not come out fully clean', answered: 56, options: [], yes: 26.8 }] },
    { q: 'Which would you add to cart?', type: 'multi', answered: 56, options: [{ label: 'Sparkling Lemon', count: 20, share: 35.7 }] },
    { q: 'Anything else?', type: 'text', answered: 2, quotes: ['Love it, email me at jo@example.com', 'call 555 123 4567 89'] },
    { q: 'Recommend?', type: 'nps', answered: 56, nps: 38, dist: { 10: 21 } },
  ],
};

test('survey: normalize keeps aggregates, scrubs contact details, gives a stable id', () => {
  const s = survey.normalize(data, { product_name: 'Pure Clean' });
  assert.equal(s.completed, 56); assert.equal(s.headline.nps, 38);
  assert.deepEqual(s.questions[0].screened_out, ['No']);
  assert.ok(!JSON.stringify(s).includes('jo@example.com'));
  assert.ok(!JSON.stringify(s).includes('555 123'));
  assert.equal(s.id, survey.normalize(data).id);
  assert.throws(() => survey.normalize({ questions: [] }), /no questions/);
});

test('survey: prompt and summary rank weak aspects and problems, and state the screener', () => {
  const s = survey.normalize(data);
  const block = survey.promptBlock([s]);
  assert.match(block, /56 completed/);
  assert.match(block, /Screener: only people who did not answer "No"/);
  assert.ok(block.indexOf('Value for price 71%') < block.indexOf('Cleaning performance 83%'));
  assert.match(block, /Dishes did not come out fully clean 27%/);
  assert.match(block, /Sparkling Lemon 36%/);
  const [sum] = survey.summary([s]);
  assert.equal(sum.aspects_top2['Value for price'], 71.4);
  assert.equal(sum.problems_yes['Dishes did not come out fully clean'], 26.8);
  assert.equal(survey.summary([]), null);
});
