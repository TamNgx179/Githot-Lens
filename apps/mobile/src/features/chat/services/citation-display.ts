import type { ChatSourceRef } from '../types/chat.types';

const MARKER = /\[\[([A-Za-z0-9:_-]{1,80})\]\]/g;

export type AnswerSegment =
  | { kind: 'text'; text: string }
  | { kind: 'citation'; source: ChatSourceRef; label: string };

/**
 * Splits an answer into plain text and citation chips. Only markers whose chunk is in the turn's
 * validated citations become chips; any other marker (invented or from another version) is
 * removed so the UI never shows a source that was not retrieved (E-34).
 */
export function segmentAnswer(answer: string, citations: readonly ChatSourceRef[] | undefined, pageLabel: (page: number) => string): AnswerSegment[] {
  const allowed = new Map((citations ?? []).map((source) => [source.chunkId, source]));
  const segments: AnswerSegment[] = [];
  let last = 0;
  const push = (text: string) => {
    if (!text) return;
    const previous = segments[segments.length - 1];
    if (previous?.kind === 'text') previous.text += text;
    else segments.push({ kind: 'text', text });
  };
  for (const match of answer.matchAll(MARKER)) {
    push(answer.slice(last, match.index));
    last = match.index! + match[0].length;
    const source = allowed.get(match[1]);
    if (source) segments.push({ kind: 'citation', source: { ...source }, label: pageLabel(source.page) });
  }
  push(answer.slice(last));
  return segments;
}
