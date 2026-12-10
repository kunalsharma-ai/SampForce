'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@dealflow/ui';
import type { InsightCompanyDetail } from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';
import { num, pctText, StatusBadge, useDateTime } from './parts';

const localDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** "Email Communication & Engagement History" on the company page: the last 12 months of tracked email to its people. */
export function CompanyEmailHistory({ companyId }: { companyId: string }) {
  const t = useT();
  const dt = useDateTime();
  const allowed = useCan('contacts:read');
  const now = new Date();
  const qs = new URLSearchParams({ from: localDay(new Date(now.getTime() - 364 * 86_400_000)), to: localDay(now), tz: String(-now.getTimezoneOffset()), interval: 'month' }).toString();
  const data = useQuery({
    queryKey: ['email-insights', 'company-history', companyId],
    queryFn: () => api<InsightCompanyDetail>(`/email-insights/companies/${encodeURIComponent(companyId)}?${qs}`),
    enabled: allowed,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    staleTime: 60_000,
  });
  if (!allowed) return null;
  const link = `/app/email-insights?tab=companies&company=${encodeURIComponent(companyId)}&from=${qs.match(/from=([^&]+)/)?.[1] ?? ''}&to=${localDay(now)}`;
  return (
    <Card data-testid="company-email-history">
      <CardHeader className="flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>{t('Email Communication & Engagement History')}</CardTitle>
          <CardDescription>{t('Every tracked email to this company in the last 12 months, and what happened to it.')}</CardDescription>
        </div>
        {data.data && (
          <Link href={link} className="shrink-0 text-sm text-primary hover:underline">
            {t('Open in Email Insights')}
          </Link>
        )}
      </CardHeader>
      <CardContent>
        {data.isPending ? (
          <Skeleton className="h-32" />
        ) : !data.data ? (
          <p className="text-sm text-muted-foreground">{t('No emails to this company yet.')}</p>
        ) : (
          <History d={data.data} dt={dt} />
        )}
      </CardContent>
    </Card>
  );
}

function History({ d, dt }: { d: InsightCompanyDetail; dt: ReturnType<typeof useDateTime> }) {
  const t = useT();
  const x = d.company.totals;
  const r = d.company.rates;
  const figures: [string, string, string?][] = [
    [t('Emails sent'), num(x.sent)],
    [t('Delivered (confirmed)'), num(x.delivered), pctText(r.deliveredConfirmed)],
    [t('Opened'), num(x.opened), pctText(r.open)],
    [t('Clicked'), num(x.clicked), pctText(r.click)],
    [t('Replied'), num(x.replied), pctText(r.reply)],
    [t('Bounced or rejected'), num(x.hardBounced + x.softBounced + x.rejected), pctText(r.bounce + r.rejected)],
    [t('Unsubscribed'), num(x.unsubscribed)],
    [t('Last email'), dt.short(d.company.lastSentAt)],
  ];
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {figures.map(([label, value, sub]) => (
          <div key={label} className="rounded-md bg-muted/50 p-2">
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">
              {value} {sub && <span className="text-xs font-normal text-muted-foreground">{sub}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {d.people.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                {[t('Employee'), t('Emails'), t('Opened'), t('Clicked'), t('Replied'), t('Last sent'), t('Status')].map((h, i) => (
                  <th key={h} scope="col" className={`py-2 pe-3 font-medium ${i > 0 && i < 5 ? 'text-end' : 'text-start'}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.people.slice(0, 15).map((p) => (
                <tr key={p.address} className="border-b border-border last:border-0">
                  <th scope="row" className="py-2 pe-3 text-start font-normal">
                    <Link href={`/app/email-insights?person=${encodeURIComponent(p.address)}`} className="text-primary hover:underline">
                      {p.name ?? p.address}
                    </Link>
                    {p.designation && <span className="block text-xs text-muted-foreground">{p.designation}</span>}
                  </th>
                  <td className="py-2 pe-3 text-end tabular-nums">{num(p.emails)}</td>
                  <td className="py-2 pe-3 text-end tabular-nums">{num(p.opened)}</td>
                  <td className="py-2 pe-3 text-end tabular-nums">{num(p.clicked)}</td>
                  <td className="py-2 pe-3 text-end tabular-nums">{num(p.replied)}</td>
                  <td className="whitespace-nowrap py-2 pe-3 text-xs text-muted-foreground">{dt.short(p.lastSentAt)}</td>
                  <td className="py-2">
                    <StatusBadge status={p.latestStatus} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
