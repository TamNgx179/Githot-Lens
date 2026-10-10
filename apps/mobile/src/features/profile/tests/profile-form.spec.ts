import { hasProfileChanges, profileDraft, validateProfileDraft } from '../services/profile-form';
import type { UserProfile } from '../../auth/types/auth.types';
const user: UserProfile = { id: 'user', email: 'user@example.com', roles: ['user'], emailVerified: false };
describe('Profile form contract', () => {
  it('keeps absent optional fields removable without changing identity', () => {
    const draft = profileDraft(user);
    expect(draft).toEqual({ displayName: '', phone: '', address: '', avatar: '' });
    expect(validateProfileDraft(draft)).toBeNull();
    expect('email' in draft).toBe(false);
  });
  it('allows an international phone and rejects malformed phone characters', () => {
    const draft = { ...profileDraft(user), phone: '+84 (90) 123-456' };
    expect(validateProfileDraft(draft)).toBeNull();
    expect(validateProfileDraft({ ...draft, phone: 'abc' })).toBe('phone');
  });
  it('matches the backend field limits and thumbnail restrictions', () => {
    const draft = profileDraft(user);
    expect(validateProfileDraft({ ...draft, displayName: 'x'.repeat(81) })).toBe('name');
    expect(validateProfileDraft({ ...draft, phone: '1'.repeat(25) })).toBe('phone');
    expect(validateProfileDraft({ ...draft, address: 'x'.repeat(241) })).toBe('address');
    expect(validateProfileDraft({ ...draft, avatar: 'https://remote/image' })).toBe('avatar');
  });
  it('detects dirty data including removed avatars', () => {
    const draft = profileDraft({ ...user, avatar: 'data:image/jpeg;base64,AA==' });
    expect(hasProfileChanges(draft, draft)).toBe(false);
    expect(hasProfileChanges(draft, { ...draft, avatar: '' })).toBe(true);
  });
});
