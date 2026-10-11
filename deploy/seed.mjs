import mongoose from 'mongoose';
import { UserSchema } from '../apps/backend/dist/src/features/users/schemas/user.schema.js';
import { hashPassword } from '../apps/backend/dist/src/features/auth/security/password.js';
if (process.env.LENS_DEMO_SEED !== 'true') throw new Error('Explicit demo seed consent required');
const connection = await mongoose.createConnection(process.env.MONGODB_URI, { maxPoolSize: 2 }).asPromise();
try {
  if (connection.name !== 'githot_lens') throw new Error('Only the Lens development database is allowed');
  const users = connection.model('User', UserSchema);
  await users.createIndexes();
  const passwordHash = await hashPassword('LensDemo2026!');
  for (const [normalizedEmail, displayName] of [['demo@lens.example', 'Lens Explorer'], ['demo2@lens.example', 'Demo Reader']]) {
    await users.updateOne({ normalizedEmail }, { $setOnInsert: { normalizedEmail, displayName, passwordHash,
      status: 'active', roles: ['user'], emailVerified: false, authVersion: 0 } }, { upsert: true });
  }
  console.log('Demo dataset ready: 2 synthetic user profiles; existing accounts unchanged.');
} finally { await connection.close(); }
