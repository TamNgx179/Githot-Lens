import { translateAuth } from '../auth-copy';
describe('Auth localization', () => {
  it('translates visible auth labels and validation without changing email/data', () => {
    expect(translateAuth('Use at least 8 characters.', 'vi')).toBe(
      'Mật khẩu tối thiểu 8 ký tự.',
    );
    expect(translateAuth('Welcome back', 'en')).toBe('Welcome back');
    expect(translateAuth('person@example.com', 'vi')).toBe(
      'person@example.com',
    );
  });
});
