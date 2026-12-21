import { markdownAnswer, type MarkdownLine } from '../services/markdown-segments';

const label = (page: number) => `p. ${page}`;
const plain = (lines: MarkdownLine[]) => lines.map((line) => (line.prefix ?? '') + line.spans.map((span) => span.kind === 'text' ? span.text : `[${span.label}]`).join(''));

describe('markdown answer', () => {
  it('renders **bold** without showing the asterisks (screenshot regression)', () => {
    const lines = markdownAnswer('Bạn muốn chuẩn bị bản nháp cho **lịch trên thiết bị**. Vui lòng cho biết:', [], label);
    expect(plain(lines)).toEqual(['Bạn muốn chuẩn bị bản nháp cho lịch trên thiết bị. Vui lòng cho biết:']);
    expect(lines[0].spans).toEqual([
      { kind: 'text', text: 'Bạn muốn chuẩn bị bản nháp cho ' },
      { kind: 'text', text: 'lịch trên thiết bị', bold: true },
      { kind: 'text', text: '. Vui lòng cho biết:' },
    ]);
  });

  it('turns list markers and headings into readable lines', () => {
    const lines = markdownAnswer('## Cần có\n- Tên sự kiện\n* Ngày\n1. Giờ bắt đầu\n\n\n\nXong', [], label);
    expect(lines.map((line) => line.kind)).toEqual(['heading', 'bullet', 'bullet', 'numbered', 'blank', 'text']);
    expect(plain(lines)).toEqual(['Cần có', '• Tên sự kiện', '• Ngày', '1. Giờ bắt đầu', '', 'Xong']);
    expect(lines[0].spans.every((span) => span.kind === 'text' && span.bold)).toBe(true);
  });

  it('keeps validated citations inside formatted text and drops invented ones', () => {
    const lines = markdownAnswer('**Hạn nộp [[v1:p2:c1]]** là thứ Sáu [[v9:p1:c1]].', [{ chunkId: 'v1:p2:c1', page: 2 }], label);
    expect(lines[0].spans).toEqual([
      { kind: 'text', text: 'Hạn nộp ', bold: true },
      { kind: 'citation', source: { chunkId: 'v1:p2:c1', page: 2 }, label: 'p. 2' },
      { kind: 'text', text: ' là thứ Sáu .' },
    ]);
  });

  it('never yields HTML, images, links or script as anything but plain text', () => {
    const lines = markdownAnswer('<script>alert(1)</script> ![x](https://evil.test/a.png) [open](javascript:alert(1)) <img src=x>', [], label);
    expect(plain(lines)).toEqual(['<script>alert(1)</script> x open <img src=x>']);
    expect(lines[0].spans.every((span) => span.kind === 'text' && Object.keys(span).every((key) => ['kind', 'text'].includes(key)))).toBe(true);
  });

  it('cannot forge a citation through private-use placeholder characters', () => {
    const lines = markdownAnswer('a\uE0000\uE001b', [{ chunkId: 'c', page: 1 }], label);
    expect(plain(lines)).toEqual(['a0b']);
  });

  it('leaves unmatched markers, inline code and fences readable', () => {
    expect(plain(markdownAnswer('2 * 3 = 6 and **open', [], label))).toEqual(['2 * 3 = 6 and **open']);
    const code = markdownAnswer('Run `npm test`\n```\n**not bold**\n```', [], label);
    expect(code[0].spans[1]).toEqual({ kind: 'text', text: 'npm test', code: true });
    expect(code.map((line) => line.kind)).toEqual(['text', 'code']);
    expect(plain(code)[1]).toBe('**not bold**');
  });

  it('returns nothing for an empty answer', () => {
    expect(markdownAnswer('', [], label)).toEqual([]);
    expect(markdownAnswer('\n\n', [], label)).toEqual([]);
  });
});
