import { suggestTitleMarks } from '../model/title-marks';

it('suggests the common phrase for a misread mark and keeps case, spacing and the rest', () => {
  expect(suggestTitleMarks('Gặp cổ vấn')).toEqual({ title: 'Gặp cố vấn', changes: [{ from: 'cổ vấn', to: 'cố vấn' }] });
  expect(suggestTitleMarks('Hợp nhóm: nộp  bài (B2-305)')?.title).toBe('Họp nhóm: nộp  bài (B2-305)');
  expect(suggestTitleMarks('THI CUỐI KỶ môn Toán')?.title).toBe('THI CUỐI KỲ môn Toán');
  expect(suggestTitleMarks('Cỗ vấn học tạp, phóng vấn')?.changes).toHaveLength(2);
});
it.each(['Gặp cố vấn', 'Thi cuối kì', 'Đăng kí học phần', 'Khoá luận', 'hop nhom', 'Meeting', '', 'Họp nhóm 3', 'Tuần 2'])('leaves %j alone', title => expect(suggestTitleMarks(title)).toBeNull());
it('does not guess between two real phrases or across punctuation', () => {
  for (const title of ['Nộp đô án', 'Lớp khoá hoc mới', 'Đi hợp, nhóm 2']) expect(suggestTitleMarks(title)).toBeNull();
});
it('reads decomposed text and never fails on long input', () => {
  expect(suggestTitleMarks('Gặp cổ vấn'.normalize('NFD'))?.title).toBe('Gặp cố vấn');
  expect(suggestTitleMarks('cổ vấn '.repeat(100))).toBeNull();
});
