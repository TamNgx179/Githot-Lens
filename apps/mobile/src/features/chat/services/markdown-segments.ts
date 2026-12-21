import type { ChatSourceRef } from '../types/chat.types';
import { segmentAnswer } from './citation-display';

/**
 * Minimal, display-only Markdown for chat answers. It produces plain spans for native `Text`:
 * no HTML, links, images or script ever become anything but text (a link keeps its label, an
 * image keeps its alt text). Citations keep the E-34 rule from `segmentAnswer`: only validated
 * chunks become chips.
 */
export type MarkdownSpan =
  | { kind: 'text'; text: string; bold?: true; italic?: true; code?: true }
  | { kind: 'citation'; source: ChatSourceRef; label: string };

export interface MarkdownLine {
  kind: 'text' | 'heading' | 'bullet' | 'numbered' | 'code' | 'blank';
  /** Visible marker such as "• " or "2. ". */
  prefix?: string;
  /** Nesting level for list items (0 = top level). */
  indent?: number;
  spans: MarkdownSpan[];
}

type Style = { bold?: true; italic?: true; code?: true };

// Private-use sentinels carry citation indexes through the inline parser.
const OPEN = '\uE000';
const CLOSE = '\uE001';
const SENTINELS = /[\uE000\uE001]/g;
const PLACEHOLDER = /\uE000(\d+)\uE001/g;
const INLINE = /`([^`\n]+)`|\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*|__([^\s_](?:[^_]*?[^\s_])?)__|\*([^\s*](?:[^*\n]*?[^\s*])?)\*|!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g;

export function markdownAnswer(answer: string, citations: readonly ChatSourceRef[] | undefined, pageLabel: (page: number) => string): MarkdownLine[] {
  const chips: Extract<MarkdownSpan, { kind: 'citation' }>[] = [];
  const source = segmentAnswer(answer.replace(SENTINELS, ''), citations, pageLabel).map((segment) => {
    if (segment.kind === 'text') return segment.text;
    chips.push({ kind: 'citation', source: { ...segment.source }, label: segment.label });
    return `${OPEN}${chips.length - 1}${CLOSE}`;
  }).join('');

  const emit = (text: string, style: Style, into: MarkdownSpan[]) => {
    let last = 0;
    const pushText = (value: string) => {
      if (!value) return;
      const previous = into[into.length - 1];
      if (previous?.kind === 'text' && previous.bold === style.bold && previous.italic === style.italic && previous.code === style.code) previous.text += value;
      else into.push({ kind: 'text', text: value, ...style });
    };
    for (const match of text.matchAll(PLACEHOLDER)) {
      pushText(text.slice(last, match.index));
      last = match.index! + match[0].length;
      const chip = chips[Number(match[1])];
      if (chip) into.push({ ...chip, source: { ...chip.source } });
    }
    pushText(text.slice(last));
  };

  const inline = (text: string, style: Style, into: MarkdownSpan[] = []): MarkdownSpan[] => {
    let last = 0;
    for (const match of text.matchAll(new RegExp(INLINE.source, 'g'))) {
      emit(text.slice(last, match.index), style, into);
      last = match.index! + match[0].length;
      const [, code, bold, boldAlt, italic, label] = match;
      if (code !== undefined) emit(code, { ...style, code: true }, into);
      else if (bold !== undefined || boldAlt !== undefined) inline(bold ?? boldAlt!, { ...style, bold: true }, into);
      else if (italic !== undefined) inline(italic, { ...style, italic: true }, into);
      else inline(label ?? '', style, into);
    }
    emit(text.slice(last), style, into);
    return into;
  };

  const lines: MarkdownLine[] = [];
  let fenced = false;
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(raw)) { fenced = !fenced; continue; }
    if (fenced) { lines.push({ kind: 'code', spans: emitted(raw, { code: true }) }); continue; }
    if (!raw.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) {
      if (lines.length && lines[lines.length - 1].kind !== 'blank') lines.push({ kind: 'blank', spans: [] });
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(raw);
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(raw);
    const numbered = /^(\s*)(\d{1,3})[.)]\s+(.*)$/.exec(raw);
    const quote = /^\s*>\s?(.*)$/.exec(raw);
    if (heading) lines.push({ kind: 'heading', spans: inline(heading[1], { bold: true }) });
    else if (bullet) lines.push({ kind: 'bullet', prefix: '• ', indent: Math.min(3, Math.floor(bullet[1].length / 2)), spans: inline(bullet[2], {}) });
    else if (numbered) lines.push({ kind: 'numbered', prefix: `${numbered[2]}. `, indent: Math.min(3, Math.floor(numbered[1].length / 2)), spans: inline(numbered[3], {}) });
    else lines.push({ kind: 'text', spans: inline(quote ? quote[1] : raw, {}) });
  }
  while (lines.length && lines[lines.length - 1].kind === 'blank') lines.pop();
  return lines;

  function emitted(text: string, style: Style): MarkdownSpan[] {
    const into: MarkdownSpan[] = [];
    emit(text, style, into);
    return into;
  }
}
