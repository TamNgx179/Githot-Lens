import assert from 'node:assert/strict';
import test from 'node:test';
import { decode, readTitle, summarize, wordsFound } from '../ocr-pages.mjs';

const page = { id: 'page-01', layout: 'plain', heading: 'LỊCH', note: 'Ghi chú', events: [{ title: 'Gặp cố vấn', date: '05/01/2027', time: '09:00', place: 'B2' }] };
const row = (text, change = {}) => ({ page: 'page-01', budget: 'standard', round: 0, elapsedMs: 10, bitmapBytes: 4, width: 1, height: 1, text, ...change });
const suggest = title => title.includes('cổ vấn') ? { title: title.replace('cổ vấn', 'cố vấn') } : null;

test('decodes code units and finds a title with different marks only', () => {
  assert.equal(decode('C~1ed5 v~1ea5n'), 'Cổ vấn');
  assert.equal(readTitle('Gặp cố vấn', 'x\n1. Gặp cổ vấn lúc 9h'), 'Gặp cổ vấn');
  assert.equal(readTitle('Gặp cố vấn', 'Gap c0 van'), null);
  assert.equal(wordsFound(['a', 'a', 'b'], ['a', 'c']), 1);
});
test('counts a misread title, its suggestion and timing without the first round', () => {
  const [result] = summarize([row('LỊCH\nGặp cổ vấn\n05/01/2027 09:00 B2\nGhi chú', { elapsedMs: 999 }), row('', { round: 1 })], [page], suggest);
  assert.deepEqual([result.medianMs, result.titlesRight, result.titlesMarksOnly, result.titlesFixed, result.wrongSuggestions], [10, 0, 1, 1, 0]);
  assert.equal(result.words - result.wordsRight, 1); assert.equal(result.words, result.wordsRightUnmarked);
});
test('refuses an incomplete report', () => assert.throws(() => summarize([row('')], [page, { ...page, id: 'page-02' }], suggest), /Incomplete/));
