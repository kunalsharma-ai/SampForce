import { Injectable } from '@nestjs/common';
import { EMPTY_LINKEDIN_TARGETS, LINKEDIN_EXCLUDE_OPTIONS, LINKEDIN_ROLE_OPTIONS, type LinkedinTargets, type LinkedinTargetsInput } from '@dealflow/types';
import type { TenantTx } from '@dealflow/database';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';

/**
 * Each person's target roles for LinkedIn (ADR 0121): the keywords a person's designation or headline must contain,
 * the ones that leave a person out, their own dropdown options and whether matches are added straight away. Private
 * to the person, in the workspace they use. Read and saved from the web app and from the browser extension.
 */
@Injectable()
export class LinkedinTargetsService {
  constructor(private readonly prisma: PrismaService) {}

  async read(tx: TenantTx, auth: AuthContext): Promise<LinkedinTargets> {
    const row = await tx.linkedinTargets.findUnique({ where: { tenantId_userId: { tenantId: auth.tenantId, userId: auth.userId } } });
    if (!row) return { ...EMPTY_LINKEDIN_TARGETS };
    return { keywords: row.keywords, excludes: row.excludes, options: row.options, autoAdd: row.autoAdd, updatedAt: row.updatedAt.toISOString() };
  }

  get(auth: AuthContext): Promise<LinkedinTargets> {
    return this.prisma.run(auth, (tx) => this.read(tx, auth));
  }

  save(auth: AuthContext, input: LinkedinTargetsInput): Promise<LinkedinTargets> {
    // Every chosen keyword that is not a ready-made one stays in the person's own options.
    const lower = new Set<string>([...LINKEDIN_ROLE_OPTIONS, ...LINKEDIN_EXCLUDE_OPTIONS].map((o) => o.toLowerCase()));
    const options = [...input.options, ...input.keywords, ...input.excludes].filter((o) => {
      const k = o.toLowerCase();
      if (lower.has(k)) return false;
      lower.add(k);
      return true;
    });
    const data = { keywords: input.keywords, excludes: input.excludes, options: options.slice(0, 60), autoAdd: input.autoAdd };
    return this.prisma.run(auth, async (tx) => {
      await tx.linkedinTargets.upsert({
        where: { tenantId_userId: { tenantId: auth.tenantId, userId: auth.userId } },
        create: { tenantId: auth.tenantId, userId: auth.userId, ...data },
        update: data,
      });
      return this.read(tx, auth);
    });
  }
}
