import { createHash, randomInt } from 'node:crypto';
import type { Prisma } from '@dealflow/database';

/**
 * Console server keys (ADR 0153). Whoever can run deploy/scripts/console-key.sh on the server can already read the
 * database, so a key from it is proof enough to create the first Super Admin or to reset a password when no email can
 * be sent. A key is 16 characters (80 random bits), works once, for 30 minutes, and a new key cancels older unused
 * ones. Only its SHA-256 is stored.
 */
export const SERVER_KEY_MINUTES = 30;
/** No 0/O or 1/I/L, so a key read off a terminal is typed back without mix-ups. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** The hash every invited operator has until they choose a password (operator-admin.service). Any `!` hash never matches. */
const NO_PASSWORD = /^!/;

/** Structural, so both the CLI's PrismaClient and the API's extended PrismaService fit. */
type KeyRow = { usedAt: Date | null; expiresAt: Date };
type Db = {
  consoleServerKey: {
    deleteMany(args: { where: Prisma.ConsoleServerKeyWhereInput }): Promise<unknown>;
    create(args: { data: Prisma.ConsoleServerKeyCreateInput }): Promise<unknown>;
    findUnique(args: { where: { keyHash: string } }): Promise<KeyRow | null>;
    updateMany(args: { where: Prisma.ConsoleServerKeyWhereInput; data: Prisma.ConsoleServerKeyUpdateManyMutationInput }): Promise<{ count: number }>;
  };
  platformAuditLog: { create(args: { data: Prisma.PlatformAuditLogUncheckedCreateInput }): Promise<unknown> };
};
type OperatorsDb = { platformOperator: { findMany(args: { where: Prisma.PlatformOperatorWhereInput; select: { passwordHash: true } }): Promise<{ passwordHash: string }[]> } };

/** Unused: null, or (a document written by a plain PrismaClient, such as the CLI's) no usedAt at all. */
const UNUSED: Prisma.ConsoleServerKeyWhereInput = { OR: [{ usedAt: null }, { usedAt: { isSet: false } }] };

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Upper case, dashes and spaces removed: how keys are compared. */
export const normaliseServerKey = (key: string) => key.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Makes a new key (older unused keys stop working) and writes the audit entry. Returns the key as XXXX-XXXX-XXXX-XXXX. */
export async function issueServerKey(db: Db, via: 'cli' | 'test' = 'cli'): Promise<{ key: string; expiresAt: Date }> {
  const raw = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  const expiresAt = new Date(Date.now() + SERVER_KEY_MINUTES * 60_000);
  await db.consoleServerKey.deleteMany({ where: UNUSED });
  await db.consoleServerKey.create({ data: { keyHash: sha256(raw), expiresAt, usedAt: null, usedFor: null } });
  await db.platformAuditLog.create({ data: { operatorId: null, action: 'console.server_key_issued', metadata: { via, expiresAt: expiresAt.toISOString() } } });
  return { key: raw.match(/.{4}/g)!.join('-'), expiresAt };
}

/** True when the key exists, is unused and has not expired. Does not use it up. */
export async function serverKeyLive(db: Db, key: string): Promise<boolean> {
  const row = await db.consoleServerKey.findUnique({ where: { keyHash: sha256(normaliseServerKey(key)) } });
  return !!row && !row.usedAt && row.expiresAt > new Date();
}

/** Uses the key up. False when it was wrong, expired or already used (also when two requests race for it). */
export async function useServerKey(db: Db, key: string, usedFor: 'setup' | 'reset'): Promise<boolean> {
  const used = await db.consoleServerKey.updateMany({
    where: { keyHash: sha256(normaliseServerKey(key)), expiresAt: { gt: new Date() }, ...UNUSED },
    data: { usedAt: new Date(), usedFor },
  });
  return used.count === 1;
}

/** PlatformSetting holding when the Console was first seen without a Super Admin (ISO time). */
export const SETUP_OPENED_SETTING = 'console_setup_opened_at';
type SettingsDb = {
  platformSetting: {
    findUnique(args: { where: { key: string } }): Promise<{ value: string } | null>;
    upsert(args: { where: { key: string }; create: { key: string; value: string }; update: Record<string, never> }): Promise<{ value: string }>;
  };
};

/**
 * Open setup (ADR 0153): like a WordPress install, the first Super Admin can be created in the browser without a key,
 * for `hours` after the Console was first seen without one (the first start of this version, or the first visit).
 * The time is kept in the database, so a restart does not reopen it. Returns when open setup ends, or null when it
 * is off (hours = 0).
 */
export async function openSetupEndsAt(db: SettingsDb, hours: number): Promise<Date | null> {
  if (hours <= 0) return null;
  const row =
    (await db.platformSetting.findUnique({ where: { key: SETUP_OPENED_SETTING } })) ??
    (await db.platformSetting.upsert({ where: { key: SETUP_OPENED_SETTING }, create: { key: SETUP_OPENED_SETTING, value: new Date().toISOString() }, update: {} }));
  const opened = new Date(row.value);
  return Number.isNaN(opened.getTime()) ? null : new Date(opened.getTime() + hours * 3_600_000);
}

/**
 * First-time setup is open while no active Super Admin (legacy role ADMIN) has a password. An invited Super Admin who
 * never chose one does not count: otherwise a lost invitation would lock the Console for good.
 */
export async function consoleSetupOpen(db: OperatorsDb): Promise<boolean> {
  const admins = await db.platformOperator.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { passwordHash: true } });
  return !admins.some((a) => !NO_PASSWORD.test(a.passwordHash));
}
