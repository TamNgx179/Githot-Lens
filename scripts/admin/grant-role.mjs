/**
 * Operator-only role change for the admin web (Phát). Registration/profile never grant admin roles
 * (BR-06); this runs on the server with MONGODB_URI, e.g. inside the backend container:
 *   docker compose exec backend node scripts/admin/grant-role.mjs --email ops@example.com --role operator --by "Phat" --reason "Week 4 demo" --confirm
 * Writes the role change and an `admin_audit` row in one transaction. Roles take effect on the next
 * request (SessionService re-reads roles); sessions are not revoked.
 */
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const ADMIN_ROLES = ['viewer', 'operator', 'owner'];

export function parseArgs(argv) {
  const options = { action: 'grant' };
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (key === '--confirm') { options.confirm = true; continue; }
    if (key === '--revoke') { options.action = 'revoke'; continue; }
    if (!['--email', '--role', '--by', '--reason'].includes(key)) throw new Error(`Tham số không hỗ trợ: ${key}`);
    const value = argv[++index];
    if (value === undefined || value.startsWith('--')) throw new Error(`Thiếu giá trị cho ${key}`);
    options[key.slice(2)] = value;
  }
  if (!options.email || !/^[^\s@]+@[^\s@]+$/.test(options.email)) throw new Error('Cần --email hợp lệ');
  if (!ADMIN_ROLES.includes(options.role)) throw new Error(`--role phải là ${ADMIN_ROLES.join('/')}`);
  if (!options.by || options.by.length > 80) throw new Error('Cần --by (người thực hiện, ≤80 ký tự)');
  if (!options.reason || options.reason.trim().length < 5 || options.reason.length > 300) throw new Error('Cần --reason 5–300 ký tự');
  options.email = options.email.trim().toLowerCase();
  return options;
}

/** Pure: the next role list. Admin roles are exclusive; `user` is always kept. */
export function nextRoles(current, action, role) {
  const base = (Array.isArray(current) ? current : []).filter(item => !ADMIN_ROLES.includes(item));
  if (!base.includes('user')) base.unshift('user');
  return action === 'grant' ? [...base, role] : base;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.confirm) { console.log(`Dry run: sẽ ${options.action === 'grant' ? 'cấp' : 'thu hồi'} vai trò ${options.role} cho ${options.email}. Thêm --confirm để thực hiện.`); return; }
  if (!process.env.MONGODB_URI) throw new Error('Cần MONGODB_URI');
  const { default: mongoose } = await import('mongoose');
  const connection = await mongoose.createConnection(process.env.MONGODB_URI, { maxPoolSize: 2 }).asPromise();
  try {
    const users = connection.db.collection('users'), audit = connection.db.collection('admin_audit');
    let result;
    await connection.transaction(async session => {
      const user = await users.findOne({ normalizedEmail: options.email, status: 'active' }, { session, projection: { roles: 1 } });
      if (!user) throw new Error('Không tìm thấy tài khoản active với email này');
      const roles = nextRoles(user.roles, options.action, options.role);
      await users.updateOne({ _id: user._id }, { $set: { roles } }, { session });
      await audit.insertOne({ _id: randomUUID(), at: new Date(), actorId: `cli:${options.by}`, action: 'role.update', target: String(user._id),
        before: { roles: (user.roles ?? []).join(',') }, after: { roles: roles.join(',') }, reason: options.reason.trim() }, { session });
      result = { userId: String(user._id), roles };
    });
    console.log(`OK: ${result.userId} → ${result.roles.join(', ')}`);
  } finally { await connection.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
