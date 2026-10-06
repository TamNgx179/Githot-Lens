import { hash, verify, argon2id } from 'argon2';
export const hashPassword = (password: string) => hash(password, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export async function verifyPassword(hashValue: string | undefined, password: string) {
  if (!hashValue) return false;
  try { return await verify(hashValue, password); } catch { return false; }
}
