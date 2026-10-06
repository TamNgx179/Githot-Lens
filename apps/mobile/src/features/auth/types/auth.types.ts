export type UserRole = 'user' | 'viewer' | 'operator' | 'owner';
export interface UserProfile { id: string; email: string; roles: UserRole[]; emailVerified: boolean; }
export interface LoginInput { email: string; password: string; }
export interface GoogleLoginInput { idToken: string; }
