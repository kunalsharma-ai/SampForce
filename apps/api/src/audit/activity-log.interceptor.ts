import { type CallHandler, type ExecutionContext, Injectable, Logger, type NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, mergeMap, type Observable, of } from 'rxjs';
import type { Prisma } from '@dealflow/database';
import { auditContext } from '../common/audit-context';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { describeRoute, entityOfRoute, isQuietRoute, keepsValues, recordedFields } from './activity-route';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const NO_ACTIVITY_LOG = 'dealflow:noActivityLog';
/**
 * Marks a write route that changes nothing worth a line in the organisation's time log: a POST that only reads
 * (search, preview, a check of an address), or a heartbeat (typing, presence, a notification seen). Everything else
 * a signed-in person does is recorded (ADR 0133).
 */
export const NoActivityLog = () => SetMetadata(NO_ACTIVITY_LOG, true);

type Req = {
  method: string;
  auth?: AuthContext;
  operator?: unknown;
  id?: string | number;
  ip?: string;
  params?: Record<string, string>;
  body?: unknown;
  route?: { path?: string };
  get?: (h: string) => string | undefined;
};

/**
 * The organisation's time log covers every change (ADR 0133). Services record their own, richer entries
 * (AuditService.record); when a signed-in person's write succeeds without one, this writes one for it: who, which
 * record, which route, which fields, and the server time to the millisecond. New modules are covered from their first
 * route, with nothing to add. The entry never publishes domain events, so it cannot start a workflow by itself.
 */
@Injectable()
export class ActivityLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger('ActivityLog');

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Req>();
    const auth = req.auth;
    if (!auth?.tenantId || !auth.userId || req.operator || READS.has(req.method)) return next.handle();
    if (this.reflector.getAllAndOverride<boolean>(NO_ACTIVITY_LOG, [ctx.getHandler(), ctx.getClass()])) return next.handle();
    if (isQuietRoute(req.route?.path ?? '')) return next.handle();
    const audit = auditContext();
    if (!audit) return next.handle();
    const before = audit.tenantWrites;
    const at = new Date();
    return next.handle().pipe(
      mergeMap((result) => {
        if (audit.tenantWrites > before) return of(result);
        return from(this.write(req, auth, result, at).then(() => result));
      }),
    );
  }

  private async write(req: Req, auth: AuthContext, result: unknown, at: Date): Promise<void> {
    const path = req.route?.path ?? '';
    try {
      const described = describeRoute(req.method, path);
      const entity = entityOfRoute(req.method, path, req.params ?? {}, result, req.body);
      // Someone's own words (a chat message's text) are not a record's name.
      const named = keepsValues(path) ? ([result, req.body].map(nameOf).find(Boolean) ?? null) : null;
      const metadata = {
        auto: true,
        route: `${req.method} ${described.route}`,
        ...(named ? { name: named } : {}),
        ...(entity.sub ? { sub: entity.sub } : {}),
        ...recordedFields(req.method, req.body, keepsValues(path)),
        ...(auth.via ? { via: auth.via } : {}),
      };
      await this.prisma.run(auth, (tx) =>
        tx.auditLog.create({
          data: {
            tenantId: auth.tenantId,
            actorUserId: auth.userId,
            actorType: 'USER',
            action: described.action,
            outcome: 'DONE',
            entityType: entity.type,
            entityId: entity.id,
            metadata: metadata as Prisma.InputJsonValue,
            ipAddress: req.ip ?? null,
            userAgent: req.get?.('user-agent')?.slice(0, 512) ?? null,
            requestId: req.id !== undefined ? String(req.id) : null,
            // When the request arrived, so the entry sits where the change happened, not where the reply left.
            createdAt: at,
          },
        }),
      );
    } catch (err) {
      // The change itself has been made; a missing line must not turn it into an error for the person.
      this.logger.warn(`Could not record ${req.method} ${path}: ${(err as Error).message}`);
    }
  }
}

/** A short name for the record from a reply or a request body, so the log can say which one. */
function nameOf(v: unknown): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  for (const k of ['name', 'title', 'subject', 'fullName', 'label', 'email']) {
    const x = o[k];
    if (typeof x === 'string' && x.trim()) return x.trim().slice(0, 160);
  }
  if (typeof o.firstName === 'string') return [o.firstName, o.lastName].filter((x) => typeof x === 'string' && x).join(' ').slice(0, 160);
  return null;
}
