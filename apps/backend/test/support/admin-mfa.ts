import type { mongo } from 'mongoose';

/**
 * Test-only shortcut for suites that exercise admin features rather than the second factor: marks
 * the user's TOTP as enrolled and every current session as verified just now. The real enrollment,
 * verification, step-up, replay and lockout flow is covered end to end in admin-mfa.spec.ts.
 */
export async function markAdminMfaVerified(db: mongo.Db, userId: string, at = new Date()) {
  await db.collection<{ _id: string }>('admin_mfa').updateOne({ _id: userId },
    { $set: { state: 'enabled', secret: 'v1.test.test.test', lastStep: 0, failures: 0, createdAt: at, enabledAt: at } }, { upsert: true });
  await db.collection('authsessions').updateMany({ userId }, { $set: { adminMfaAt: at } });
}
