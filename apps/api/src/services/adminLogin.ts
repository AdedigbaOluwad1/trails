import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { platformOperators } from '../db/schema';
import { hashPassword, verifyPassword } from '../auth/password';
import { SESSION_TTL_MS, issueSession, sessionCredential } from '../auth/adminSession';
import { PLATFORM_SESSION_MS } from '../auth/platform';
import { mfaRequired } from '../auth/mfa';
import { mfaEnrolled } from './mfa';
import { findStaffByEmailAcrossWorkspaces } from '../db/repos/staff';
import { HttpError } from '../errors';

export interface AdminLoginEnv {
  AUTH_MODE?: string;
  REQUIRE_MFA?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
}

const DUMMY_HASH = `pbkdf2$100000$${'00'.repeat(16)}$${'00'.repeat(32)}`;

async function operatorByEmail(db: Db, email: string) {
  const rows = await db
    .select()
    .from(platformOperators)
    .where(eq(platformOperators.email, email))
    .limit(1);
  return rows[0];
}

export async function seedAdmin(db: Db, env: AdminLoginEnv, now: number) {
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!email || !env.ADMIN_PASSWORD) return;
  const existing = await operatorByEmail(db, email);
  if (existing?.passwordHash) return;
  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  if (existing) {
    await db
      .update(platformOperators)
      .set({ passwordHash })
      .where(eq(platformOperators.id, existing.id));
    return;
  }
  await db
    .insert(platformOperators)
    .values({
      id: `opr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
      email,
      name: 'Platform admin',
      status: 'active',
      passwordHash,
      createdAt: now,
    })
    .onConflictDoNothing();
}

export async function adminLogin(
  db: Db,
  env: AdminLoginEnv,
  credentials: { email: string; password: string },
  now: number,
) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new HttpError(
      503,
      'login_not_configured',
      'Admin sign-in is not set up. Set SESSION_SECRET (32 or more characters).',
    );
  }
  await seedAdmin(db, env, now);
  const email = credentials.email.trim().toLowerCase();
  const operator = await operatorByEmail(db, email);
  const member = operator ? undefined : await findStaffByEmailAcrossWorkspaces(db, email);
  const account = operator ?? member;
  const matches = await verifyPassword(credentials.password, account?.passwordHash ?? DUMMY_HASH);
  const active = operator ? operator.status === 'active' : member?.status !== 'suspended';
  if (!account || !active || !account.passwordHash || !matches) {
    throw new HttpError(401, 'invalid_credentials', 'Email or password is wrong.');
  }
  const needsMfa = mfaRequired(env) && (operator !== undefined || member?.role === 'admin');
  const mfa: 'none' | 'enroll' | 'verify' = !needsMfa
    ? 'none'
    : (await mfaEnrolled(db, email))
      ? 'verify'
      : 'enroll';
  const credential = sessionCredential(account.passwordHash, member?.mfaResetAt);
  const session = await issueSession(env.SESSION_SECRET, email, credential, now, {
    mfa: !needsMfa,
    ttlMs: operator ? PLATFORM_SESSION_MS : SESSION_TTL_MS,
  });
  return { ...session, name: account.name, email, mfa };
}
