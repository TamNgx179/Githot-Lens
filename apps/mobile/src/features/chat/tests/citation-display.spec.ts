import { segmentAnswer } from '../services/citation-display';

const label = (page: number) => `tr. ${page}`;

describe('citation display', () => {
  it('turns only validated citations into chips and removes other markers', () => {
    const segments = segmentAnswer('Tâm làm lịch [[v2:p1:c1]], Phát làm CI [[v9:p1:c1]].', [{ chunkId: 'v2:p1:c1', page: 1 }], label);
    expect(segments).toEqual([
      { kind: 'text', text: 'Tâm làm lịch ' },
      { kind: 'citation', source: { chunkId: 'v2:p1:c1', page: 1 }, label: 'tr. 1' },
      { kind: 'text', text: ', Phát làm CI .' },
    ]);
  });

  it('keeps plain answers intact and strips every marker when nothing was validated', () => {
    expect(segmentAnswer('Không có nguồn.', undefined, label)).toEqual([{ kind: 'text', text: 'Không có nguồn.' }]);
    expect(segmentAnswer('[[a]]x[[b]]', [], label)).toEqual([{ kind: 'text', text: 'x' }]);
    expect(segmentAnswer('', [], label)).toEqual([]);
  });

  it('does not treat malformed brackets as citations', () => {
    expect(segmentAnswer('[[has space]] [[ok]]', [{ chunkId: 'ok', page: 4 }], label)).toEqual([
      { kind: 'text', text: '[[has space]] ' },
      { kind: 'citation', source: { chunkId: 'ok', page: 4 }, label: 'tr. 4' },
    ]);
  });
});
