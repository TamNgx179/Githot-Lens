export type UserRole = 'user' | 'viewer' | 'operator' | 'owner';
export interface UserProfile { id: string; email: string; roles: UserRole[]; emailVerified: boolean; hasPassword?: boolean; canChangePassword?: boolean; displayName?: string; phone?: string; address?: string; avatar?: string; pushEnabled?: boolean; }
export interface LoginInput { email: string; password: string; }
export interface GoogleLoginInput { idToken: string; }
