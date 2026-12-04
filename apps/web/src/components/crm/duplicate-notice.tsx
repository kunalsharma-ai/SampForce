'use client';

import type { DuplicateMatch } from '@dealflow/types';
import { CircleAlert } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { api, ApiError } from '@/lib/api';
import { type MessageKey, useT } from '@/lib/i18n';

/**
 * The duplicate rule (ADR 0118): a company's name, website, email domain, emails, phones and LinkedIn page, and an
 * employee's emails, phones and LinkedIn profile, are saved once in the organisation. Forms check as people type and
 * show what already holds the details; the API refuses the save either way, with the same matches.
 */

const REASON: Record<DuplicateMatch['reasons'][number], MessageKey> = {
  name: 'same name',
  domain: 'same website or email domain',
  email: 'same email',
  phone: 'same phone',
  linkedin: 'same LinkedIn',
};

export type DuplicateEntity = 'company' | 'contact';

/** What a company or employee form sends to the duplicate check. Empty values are left out. */
export interface DuplicateQuery {
  name?: string | null;
  website?: string | null;
  linkedinUrl?: string | null;
  emails?: Array<string | null | undefined>;
  phones?: Array<string | null | undefined>;
  /** The record being edited, which never counts as its own duplicate. */
  excludeId?: string | null;
}

/** Saved records holding the details a form is filling in, checked a moment after typing stops. */
export function useDuplicateCheck(entity: DuplicateEntity, query: DuplicateQuery, enabled = true): DuplicateMatch[] {
  const [matches, setMatches] = React.useState<DuplicateMatch[]>([]);
  const clean = (xs?: Array<string | null | undefined>) => (xs ?? []).map((x) => x?.trim() ?? '').filter(Boolean);
  const body = {
    ...(entity === 'company' && query.name?.trim() && query.name.trim().length >= 2 ? { name: query.name.trim() } : {}),
    ...(entity === 'company' && query.website?.trim() ? { website: query.website.trim() } : {}),
    ...(query.linkedinUrl?.trim() ? { linkedinUrl: query.linkedinUrl.trim() } : {}),
    ...(clean(query.emails).length ? { emails: clean(query.emails) } : {}),
    ...(clean(query.phones).length ? { phones: clean(query.phones) } : {}),
    ...(query.excludeId ? { excludeId: query.excludeId } : {}),
  };
  const key = JSON.stringify(body);
  const empty = Object.keys(body).filter((k) => k !== 'excludeId').length === 0;
  React.useEffect(() => {
    if (!enabled || empty) {
      setMatches([]);
      return;
    }
    let live = true;
    const h = setTimeout(() => {
      api<DuplicateMatch[]>(entity === 'company' ? '/companies/check-duplicates' : '/contacts/check-duplicates', { method: 'POST', json: body })
        .then((m) => live && setMatches(m))
        .catch(() => live && setMatches([]));
    }, 400);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return matches;
}

/** The saved records a refused save named (DUPLICATE_COMPANY / DUPLICATE_EMPLOYEE), or none. */
export function duplicatesOf(err: unknown): DuplicateMatch[] {
  return err instanceof ApiError && (err.code === 'DUPLICATE_COMPANY' || err.code === 'DUPLICATE_EMPLOYEE') ? (err.duplicates ?? []) : [];
}

/** "This company is already in SampForce" with each saved record, its owner and what matched. Renders nothing when empty. */
export function DuplicateNotice({ entity, matches, className }: { entity: DuplicateEntity; matches: DuplicateMatch[]; className?: string }) {
  const t = useT();
  if (!matches.length) return null;
  return (
    <div role="alert" data-duplicate-notice={entity} className={`rounded-md border border-critical/40 bg-critical/5 p-3 text-sm ${className ?? ''}`}>
      <p className="flex items-center gap-2 font-medium">
        <CircleAlert aria-hidden className="size-4 shrink-0 text-critical" />
        {entity === 'company' ? t('This company is already in SampForce. It cannot be added again.') : t('These details already belong to another employee. They cannot be saved again.')}
      </p>
      <ul className="mt-1 space-y-1">
        {matches.map((m) => {
          const label = `${m.leadNumber ? `${m.leadNumber} ` : ''}${m.name}${m.company ? ` · ${m.company.name}` : ''}`;
          const href = m.entity === 'company' ? `/app/companies/${m.id}` : `/app/contacts/${m.id}`;
          return (
            <li key={m.id}>
              {m.visible ? (
                <Link href={href} className="text-primary hover:underline">
                  {label}
                </Link>
              ) : (
                <span>{label}</span>
              )}
              {m.owner && <span className="text-muted-foreground"> · {t('owned by {name}', { name: m.owner.name })}</span>}
              {m.reasons.length > 0 && <span className="text-muted-foreground"> ({m.reasons.map((r) => t(REASON[r])).join(', ')})</span>}
            </li>
          );
        })}
      </ul>
      {matches.some((m) => !m.visible) && <p className="mt-1 text-xs text-muted-foreground">{t('Ask the owner or your manager if you need to work on it.')}</p>}
    </div>
  );
}
