const test = require('node:test');
const assert = require('node:assert');
const { summaries, months } = require('../src/routes/qbo-balance-trend')._internal;

test('balance trend: reads month columns and every total row', () => {
  const report = {
    Columns: { Column: [{ ColTitle: '' }, { ColTitle: 'Jan 2026', MetaData: [{ Name: 'StartDate', Value: '2026-01-01' }, { Name: 'EndDate', Value: '2026-01-31' }] }, { ColTitle: 'Feb 2026', MetaData: [{ Name: 'EndDate', Value: '2026-02-28' }] }] },
    Rows: { Row: [
      { Header: { ColData: [{ value: 'ASSETS' }] }, Rows: { Row: [{ Header: { ColData: [{ value: 'Current Assets' }] }, Rows: { Row: [] }, Summary: { ColData: [{ value: 'Total Current Assets' }, { value: '100.50' }, { value: '1,200' }] } }] }, Summary: { ColData: [{ value: 'TOTAL ASSETS' }, { value: '150' }, { value: '1,300.25' }] } },
      { Header: { ColData: [{ value: 'LIABILITIES AND EQUITY' }] }, Rows: { Row: [{ Summary: { ColData: [{ value: 'Total Liabilities' }, { value: '' }, { value: '400' }] } }] } },
    ] },
  };
  assert.deepEqual(months(report).map((m) => m.key), ['2026-01', '2026-02']);
  const s = summaries(report);
  assert.deepEqual(s['total assets'], [150, 1300.25]);
  assert.deepEqual(s['total current assets'], [100.5, 1200]);
  assert.deepEqual(s['total liabilities'], [0, 400]);
});
