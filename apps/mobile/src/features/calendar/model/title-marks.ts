/**
 * Finds words of a proposed title whose Vietnamese marks were probably misread by OCR ("cổ vấn" for "cố vấn").
 * Works on the phone from a fixed list of common appointment phrases; it only suggests and never edits.
 */
const PHRASES = `
họp nhóm|họp lớp|họp khoa|họp phụ huynh|cuộc họp|học nhóm|học thêm|học phần|học phí|học bổng|học kỳ|gặp mặt|cố vấn|cố vấn học tập|phỏng vấn|tư vấn|tự vẫn
giảng viên|sinh viên|giáo viên|phụ huynh|chủ nhiệm|nhân sự|khách hàng|đối tác|hội đồng|câu lạc bộ|chi đoàn|phòng ban|phòng thí nghiệm
cuối kỳ|giữa kỳ|thi thử|lịch thi|ôn tập|ôn thi|bài tập|nộp bài|hạn nộp|hạn chót|kiểm tra|thực hành|thực tập|thí nghiệm|bảo vệ|phản biện|thuyết trình|trình bày
đồ án|đồ ăn|đề tài|đề cương|khóa luận|luận văn|tiểu luận|báo cáo|nghiên cứu|khoa học|khóa học|tốt nghiệp|khai giảng|bế giảng|tổng kết|sinh hoạt|đăng ký|phúc khảo
hội thảo|hội thao|hội nghị|đại hội|liên hoan|tất niên|sinh nhật|đám cưới|tiệc cưới|tình nguyện|hiến máu|đào tạo|tập huấn|thảo luận|trao đổi|hướng dẫn
dự án|kế hoạch|triển khai|nghiệm thu|bàn giao|kiểm thử|thiết kế|giao diện|lập trình|dữ liệu|cơ sở dữ liệu|cập nhật|hợp đồng|ký kết|báo giá|thanh toán|công chứng|công chúng|tuyển dụng
khám bệnh|khám răng|tái khám|khám sức khỏe|xét nghiệm|nha khoa|tiêm chủng|bảo hiểm|bảo dưỡng|bảo trì|sửa xe|giao hàng|nhận hàng|tiền nhà|tiền điện|vệ sinh
ăn trưa|ăn tối|cà phê|bóng đá|cầu lông|thể dục|về quê|sân bay|chuyến bay|khởi hành|nhận phòng|trả phòng`.trim().split(/[\n|]/);
const TONES = /[\u0300\u0301\u0303\u0309\u0323]/g;
/** One spelling per syllable, wherever the tone mark is placed ("hoà" and "hòa"). */
const syllable = (word: string) => { const parts = word.toLowerCase().normalize('NFD'); return parts.replace(TONES, '') + (parts.match(TONES) ?? []).join(''); };
const plain = (word: string) => word.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const key = (words: readonly string[], change: (word: string) => string) => words.map(change).join(' ');
const KNOWN = new Map<string, string[][]>();
for (const phrase of PHRASES) { const words = phrase.split(' '), at = key(words, plain); KNOWN.set(at, [...(KNOWN.get(at) ?? []), words]); }
const LONGEST = Math.max(...PHRASES.map(phrase => phrase.split(' ').length));
const sameCase = (model: string, word: string) => model.length > 1 && model === model.toUpperCase() ? word.toUpperCase() : model[0] !== model[0].toLowerCase() ? word[0].toUpperCase() + word.slice(1) : word;

export type TitleSuggestion = Readonly<{ title: string; changes: readonly Readonly<{ from: string; to: string }>[] }>;
/** Null when nothing looks wrong. A title typed without any marks is a choice, not a mistake. */
export function suggestTitleMarks(value: string): TitleSuggestion | null {
  const title = value.normalize('NFC');
  if (title.length > 500 || plain(title) === title.toLowerCase()) return null;
  const words = [...title.matchAll(/[\p{L}\p{M}]+/gu)].map(match => ({ text: match[0], at: match.index! })), changes: { from: string; to: string }[] = [];
  let result = '', copied = 0;
  for (let index = 0; index < words.length;) {
    let used = 1;
    for (let size = Math.min(LONGEST, words.length - index); size > 1; size--) {
      const group = words.slice(index, index + size), last = group[size - 1], source = title.slice(group[0].at, last.at + last.text.length);
      const forms = KNOWN.get(key(group.map(word => word.text), plain));
      // Words split by punctuation are not one phrase.
      if (!forms || !/^[\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+)*$/u.test(source)) continue;
      used = size;
      // Two real phrases that differ only in marks ("đồ án", "đồ ăn") cannot be told apart here.
      if (forms.length > 1 || key(group.map(word => word.text), syllable) === key(forms[0], syllable)) break;
      const wrong = group.map((word, at) => ({ ...word, to: sameCase(word.text, forms[0][at]) })).filter((word, at) => syllable(word.text) !== syllable(forms[0][at]));
      for (const word of wrong) { result += title.slice(copied, word.at) + word.to; copied = word.at + word.text.length; }
      changes.push({ from: source, to: group.map((word, at) => wrong.find(item => item.at === word.at)?.to ?? group[at].text).join(' ') });
      break;
    }
    index += used;
  }
  return changes.length ? { title: result + title.slice(copied), changes } : null;
}
