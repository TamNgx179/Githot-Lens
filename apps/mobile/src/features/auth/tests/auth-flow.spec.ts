import { readAuthAction, readOAuthReturn, validateFields, validateAuthFields, authFieldErrors, authMessage, showAuthenticatedHome } from '../services/auth-flow';
import { AuthFailure } from '../services/session-manager';
const token = 'a'.repeat(43), state = 'b'.repeat(43);
describe('Auth UI contracts', () => {
  it('reports every missing registration field, not only the first error', () => {
    expect(validateAuthFields('register', '', '', '')).toEqual({ email: 'Enter your email address.', password: 'Use at least 8 characters.', confirm: 'Confirm your password.' });
    expect(validateAuthFields('register', 'bad', '12345678', 'different')).toEqual({ email: 'Enter a valid email address.', confirm: 'Your passwords do not match.' });
    expect(validateAuthFields('login', 'a@b.com', 'secret', '')).toEqual({});
    expect(validateAuthFields('forgot', 'a@b.com', '', '')).toEqual({});
  });
  it('maps credential failures to fields but leaves network/provider failures global', () => {
    expect(Object.keys(authFieldErrors(new AuthFailure(401, 'LOGIN_INVALID')))).toEqual(['email', 'password']);
    expect(authFieldErrors(new AuthFailure(409, 'ACCOUNT_EXISTS'))).toHaveProperty('email');
    expect(authFieldErrors(new AuthFailure(401, 'PASSWORD_INVALID'))).toHaveProperty('current');
    expect(authFieldErrors(new Error('network'))).toEqual({});
    expect(authFieldErrors(new AuthFailure(400, 'GOOGLE_UNAVAILABLE'))).toEqual({});
  });
  it('chỉ vào Home sau khi phiên đã đăng nhập hoàn tất', () => {
    expect(showAuthenticatedHome('signed-in', { id: 'user' })).toBe(true);
    expect(showAuthenticatedHome('signed-in', { id: 'user' }, true)).toBe(false);
    expect(showAuthenticatedHome('signed-in', null)).toBe(false);
    for (const status of ['restoring', 'offline', 'storage-error', 'signed-out']) expect(showAuthenticatedHome(status, { id: 'user' })).toBe(false);
  });
  it.each(['register', 'reset', 'change'])('%s chấp nhận 8 ký tự, chặn 7 và vẫn kiểm xác nhận', mode => {
    expect(validateFields(mode, 'a@b.com', '12345678', '12345678')).toBeNull();
    expect(validateFields(mode, 'a@b.com', '1234567', '1234567')).toBe('Use at least 8 characters.');
    expect(validateFields(mode, 'a@b.com', '12345678', 'different')).toBe('Your passwords do not match.');
    expect(validateFields(mode, 'a@b.com', 'a'.repeat(129), 'a'.repeat(129))).toBe('Password is too long.');
  });
  it('email action chỉ chấp nhận đúng scheme/path và token trong fragment', () => {
    expect(readAuthAction(`githotlens://auth/action#purpose=reset-password&token=${token}`)).toEqual({ purpose: 'reset-password', token });
    for (const url of [`https://auth/action#purpose=reset-password&token=${token}`, `githotlens://evil/action#purpose=reset-password&token=${token}`, `githotlens://auth/action?purpose=reset-password&token=${token}`, 'githotlens://auth/action#purpose=delete&token=x']) expect(readAuthAction(url)).toBeNull();
  });
  it('OAuth return xác thực state trước bàn giao; reject cancel/replay/foreign route', () => {
    expect(readOAuthReturn(`githotlens://auth/google?state=${state}&code=${token}`, state)).toBe(token);
    expect(() => readOAuthReturn(`githotlens://auth/google?state=wrong&code=${token}`, state)).toThrow('OAUTH_STATE_INVALID');
    expect(() => readOAuthReturn(`githotlens://auth/google?state=${state}&error=OAUTH_CANCELLED`, state)).toThrow('OAUTH_CANCELLED');
    expect(() => readOAuthReturn(`githotlens://auth/google?state=${state}&code=short`, state)).toThrow('OAUTH_EXCHANGE_INVALID');
    expect(() => readOAuthReturn(`https://auth/google?state=${state}&code=${token}`, state)).toThrow();
  });
  it('form bắt email/password/confirmation hợp lệ, không cản verify token hoặc reset', () => {
    expect(validateFields('register', 'bad', token, token)).toBeTruthy();
    expect(validateFields('login', 'a@b.com', '', '')).toBeTruthy();
    expect(validateFields('register', 'a@b.com', 'short', 'short')).toBeTruthy();
    expect(validateFields('reset', '', token, 'different')).toBeTruthy();
    expect(validateFields('reset', '', token, token)).toBeNull();
  });
  it('lỗi có thông báo tiếng Anh an toàn, không hiển thị chi tiết server', () => {
    expect(authMessage(new AuthFailure(400, 'OAUTH_CANCELLED'))).toContain('cancelled');
    expect(authMessage(new AuthFailure(500, 'SECRET_DETAIL'))).not.toContain('SECRET_DETAIL');
    expect(authMessage(new Error('API_NOT_CONFIGURED'))).toContain('preview');
  });
  it('validation và fallback giữ copy tiếng Anh', () => {
    expect(validateFields('register', 'invalid', '', '')).toBe('Enter a valid email address.');
    expect(validateFields('login', 'a@b.com', '', '')).toBe('Enter your password.');
    expect(validateFields('reset', '', 'short', 'short')).toBe('Use at least 8 characters.');
    expect(validateFields('change', '', token, 'different')).toBe('Your passwords do not match.');
    expect(authMessage(new AuthFailure(429, 'UNKNOWN'))).toBe('Too many requests. Please try again later.');
    expect(authMessage(new Error('private server detail'))).not.toContain('private server detail');
  });
});
