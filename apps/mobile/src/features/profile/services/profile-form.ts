import type { UserProfile } from '../../auth/types/auth.types';
export type ProfileDraft = { displayName: string; phone: string; address: string; avatar: string };
export function profileDraft(profile: UserProfile): ProfileDraft {
  return { displayName: profile.displayName || '', phone: profile.phone || '', address: profile.address || '', avatar: profile.avatar || '' };
}
export function validateProfileDraft(draft: ProfileDraft) {
  if (draft.displayName.trim().length > 80) return 'name';
  if (draft.phone.length > 24 || !/^[+\d ()-]*$/.test(draft.phone)) return 'phone';
  if (draft.address.trim().length > 240) return 'address';
  if (draft.avatar.length > 174764 || (draft.avatar !== '' && !draft.avatar.startsWith('data:image/jpeg;base64,'))) return 'avatar';
  return null;
}
export function hasProfileChanges(a: ProfileDraft, b: ProfileDraft) {
  return (Object.keys(a) as (keyof ProfileDraft)[]).some(key => a[key] !== b[key]);
}
