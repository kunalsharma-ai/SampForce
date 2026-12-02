import type { TenantTx } from '@dealflow/database';

/**
 * A sequence email to this address bounced (ADR 0110): the Email Verifier shows it as Bounced, like the contacts
 * and leads that hold it, until someone checks it again.
 */
export async function recordBounce(tx: TenantTx, tenantId: string, raw: string): Promise<void> {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at <= 0) return;
  const data = { status: 'bounced', reason: 'bounced', checkedAt: new Date(), queuedAt: null, nextRunAt: null };
  const existing = await tx.emailCheck.findFirst({ where: { tenantId, email }, select: { id: true } });
  if (existing) await tx.emailCheck.update({ where: { id: existing.id }, data });
  else await tx.emailCheck.create({ data: { tenantId, email, domain: email.slice(at + 1), ...data } });
}
