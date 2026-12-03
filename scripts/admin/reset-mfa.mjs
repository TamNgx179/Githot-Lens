/**
 * Server-side reset of an admin's TOTP factor (lost phone, suspected compromise, JWT secret rotation).
 * The web never replaces an enabled factor, so this is the only way back in. Run where MONGODB_URI is set:
 *   docker compose exec backend node scripts/admin/reset-mfa.mjs --email ops@example.com --by "Phat" --reason "Mất điện thoại" --confirm
 * In one transaction: deletes `admin_mfa` for the user, clears `adminMfaAt` on all their sessions
 * (every open admin tab must verify again after re-enrolling) and writes an `mfa.reset` audit row.
 * Verify the requester's identity out of band before running it.
 */
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (key === '--confirm') { options.confirm = true; continue; }
    if (!['--email', '--by', '--reason'].includes(key)) throw new Error(`Tham số không hỗ trợ: ${key}`);
    const value = argv[++index];
    if (value === undefined || value.startsWith('--')) throw new Error(`Thiếu giá trị cho ${key}`);
    options[key.slice(2)] = value;
  }
  if (!options.email || !/^[^\s@]+@[^\s@]+$/.test(options.email)) throw new Error('Cần --email hợp lệ');
  if (!options.by || options.by.length > 80) throw new Error('Cần --by (người thực hiện, ≤80 ký tự)');
  if (!options.reason || options.reason.trim().length < 5 || options.reason.length > 300) throw new Error('Cần --reason 5–300 ký tự');
  options.email = options.email.trim().toLowerCase();
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.confirm) { console.log(`Dry run: sẽ xóa MFA của ${options.email} và buộc mọi phiên quản trị xác thực lại. Thêm --confirm để thực hiện.`); return; }
  if (!process.env.MONGODB_URI) throw new Error('Cần MONGODB_URI');
  const { default: mongoose } = await import('mongoose');
  const connection = await mongoose.createConnection(process.env.MONGODB_URI, { maxPoolSize: 2 }).asPromise();
  try {
    const db = connection.db;
    let result;
    await connection.transaction(async session => {
      const user = await db.collection('users').findOne({ normalizedEmail: options.email }, { session, projection: { _id: 1 } });
      if (!user) throw new Error('Không tìm thấy tài khoản với email này');
      const userId = String(user._id);
      const removed = await db.collection('admin_mfa').findOneAndDelete({ _id: userId }, { session });
      const sessions = await db.collection('authsessions').updateMany({ userId, adminMfaAt: { $exists: true } }, { $unset: { adminMfaAt: '' } }, { session });
      await db.collection('admin_audit').insertOne({ _id: randomUUID(), at: new Date(), actorId: `cli:${options.by}`, action: 'mfa.reset', target: userId,
        before: { mfa: removed?.state ?? 'none' }, after: { mfa: 'none', sessionsCleared: sessions.modifiedCount }, reason: options.reason.trim() }, { session });
      result = { userId, before: removed?.state ?? 'none', sessions: sessions.modifiedCount };
    });
    console.log(`OK: ${result.userId} MFA ${result.before} → none; ${result.sessions} phiên phải xác thực lại sau khi đăng ký mới.`);
  } finally { await connection.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
