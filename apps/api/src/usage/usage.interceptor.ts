import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { from, type Observable, mergeMap, catchError, throwError } from 'rxjs';
import type { AuthedRequest } from '../common/auth-context';
import { apiPath } from '../workspaces/hierarchy.guard';
import { usageRouteFor } from './usage-routes';
import { UsageService } from './usage.service';

/**
 * Usage limits (ADR 0140): a counted route is checked and counted before it runs, against the organisation's limits
 * and the caller's workspace's. Over a limit it is refused (429 USAGE_LIMIT_REACHED) and does nothing. When the action
 * then fails, what was counted is given back; when it did less than asked (a bulk check), the count follows it.
 */
@Injectable()
export class UsageInterceptor implements NestInterceptor {
  constructor(private readonly usage: UsageService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<AuthedRequest & { body?: unknown }>();
    const route = req.auth ? usageRouteFor(req.method, apiPath(req)) : null;
    if (!route || !req.auth) return next.handle();
    const auth = req.auth;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const units = route.units ? route.units(body) : 1;
    const scope = { tenantId: auth.tenantId, workspaceNodeId: auth.workspaceNodeId ?? null };
    return from(this.usage.consume(scope, route.meter, units)).pipe(
      mergeMap((counted) =>
        next.handle().pipe(
          mergeMap(async (result) => {
            const actual = counted && route.actual ? route.actual(result) : null;
            if (counted && actual !== null) await this.usage.settle(auth.tenantId, route.meter, counted, actual);
            return result;
          }),
          catchError((err: unknown) => (counted ? from(this.usage.release(auth.tenantId, route.meter, counted)).pipe(mergeMap(() => throwError(() => err))) : throwError(() => err))),
        ),
      ),
    );
  }
}
