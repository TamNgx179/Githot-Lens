import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Scores the ten-page OCR measurement (`-e pages true` of the documents instrumentation).
 * Accuracy comes from the first round of each page; time is the median of the later rounds.
 */
// TypeScript is read directly, so running the report needs Node 22.18 or later (or --experimental-strip-types).
const SUGGEST = new URL('../../apps/mobile/src/features/calendar/model/title-marks.ts', import.meta.url);
const PAGES = new URL('../../apps/mobile/modules/documents/android/src/androidTest/assets/ocr-pages.json', import.meta.url);
const words = text => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\d]+/gu) ?? [];
const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const median = values => values.length ? [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] : null;
export const decode = text => text.replace(/~([0-9a-f]{4})/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
/** Words of `expected` found in `actual`, counting repeats, whatever the reading order of columns is. */
export function wordsFound(expected, actual) {
  const left = new Map(); let found = 0;
  for (const word of actual) left.set(word, (left.get(word) ?? 0) + 1);
  for (const word of expected) if (left.get(word)) { left.set(word, left.get(word) - 1); found++; }
  return found;
}
/** How a title came out: the recognized words in its place, or null when even the unmarked letters differ. */
export function readTitle(title, text) {
  const target = words(title), key = plain(target.join(' '));
  let best = null;
  for (const line of text.split('\n')) {
    const all = [...line.matchAll(/[\p{L}\p{M}\d]+/gu)];
    for (let at = 0; at + target.length <= all.length; at++) {
      const part = all.slice(at, at + target.length), read = line.slice(part[0].index, part.at(-1).index + part.at(-1)[0].length);
      if (words(read).join(' ') === target.join(' ')) return read;
      if (plain(words(read).join(' ')) === key) best ??= read;
    }
  }
  return best;
}
const pageText = page => [page.heading, page.note, ...page.events.flatMap(event => [event.title, event.date, event.time, event.place])].join('\n');
export function summarize(rows, pages, suggestTitleMarks) {
  const budgets = [...new Set(rows.map(row => row.budget))];
  return budgets.map(budget => {
    const own = rows.filter(row => row.budget === budget), first = own.filter(row => row.round === 0), later = own.filter(row => row.round > 0);
    if (first.length !== pages.length || new Set(first.map(row => row.page)).size !== pages.length) throw new Error('Incomplete OCR page report');
    const result = { budget, pages: first.length, medianMs: Math.round(median(later.map(row => row.elapsedMs))), medianBytes: median(first.map(row => row.bitmapBytes)), size: `${first[0].width}x${first[0].height}`,
      words: 0, wordsRight: 0, wordsRightUnmarked: 0, titles: 0, titlesRight: 0, titlesMarksOnly: 0, titlesFixed: 0, wrongSuggestions: 0, misread: [], byPage: {} };
    for (const page of pages) {
      const text = decode(first.find(row => row.page === page.id).text), expected = words(pageText(page)), actual = words(text), right = wordsFound(expected, actual);
      result.words += expected.length; result.wordsRight += right; result.wordsRightUnmarked += wordsFound(expected.map(plain), actual.map(plain));
      result.byPage[page.layout] = `${right}/${expected.length}`;
      for (const { title } of page.events) {
        const read = readTitle(title, text), right = read !== null && words(read).join(' ') === words(title).join(' '), suggestion = read === null ? null : suggestTitleMarks(read);
        // A suggestion is wrong when any word it changes does not become the printed word.
        const target = words(title), before = read === null ? [] : words(read), after = suggestion ? words(suggestion.title) : before;
        if (after.some((word, at) => word !== before[at] && word !== target[at])) result.wrongSuggestions++;
        result.titles++;
        if (right) { result.titlesRight++; continue; }
        const fixed = suggestion !== null && words(suggestion.title).join(' ') === words(title).join(' ');
        if (read !== null) result.titlesMarksOnly++;
        if (fixed) result.titlesFixed++;
        result.misread.push({ title, read, suggestion: suggestion?.title ?? null });
      }
    }
    return result;
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node scripts/dev/ocr-pages.mjs instrumentation.txt output.json');
  const line = (await readFile(input, 'utf8')).split(/\r?\n/).find(value => value.startsWith('INSTRUMENTATION_RESULT: lensReport='));
  const report = JSON.parse(line.slice(line.indexOf('=') + 1)), { pages } = JSON.parse(await readFile(PAGES, 'utf8'));
  const summary = summarize(report.pageRows, pages, (await import(SUGGEST.href)).suggestTitleMarks);
  await writeFile(output, JSON.stringify({ deviceModel: report.deviceModel, sdkInt: report.sdkInt, emulator: report.emulator, summary }, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 1));
}
