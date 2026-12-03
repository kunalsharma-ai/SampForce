import type { Request } from 'express';
import type { HitRequest } from './email-tracker.service';

/** What a tracking request says about who made it; used for classification only and never stored (ADR 0014). */
export function hitOf(req: Request): HitRequest {
  const purpose = req.get('purpose') ?? req.get('sec-purpose') ?? req.get('x-purpose') ?? req.get('x-moz') ?? null;
  return { userAgent: req.get('user-agent') ?? null, method: req.method, purpose };
}
