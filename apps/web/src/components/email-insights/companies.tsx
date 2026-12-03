'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn, Skeleton } from '@dealflow/ui';
import type { EmailInsightsCompaniesQuery, InsightCompanyDetail, InsightCompanyRow, InsightPersonRow } from '@dealflow/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Building2, ChevronLeft, ChevronRight, ExternalLink, Globe } from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Notes } from './overview';
import { COLORS, Kpi, num, pctText, share, SplitBar, StatusBadge, useDateTime, useDeliveryParts, useInsightParams, useOpenParts } from './parts';

type CompanyPage = { items: InsightCompanyRow[]; total: number; page: number; pageSize: number; truncated: boolean };

const REFRESH = 30_000;

export function InsightsCompanies() {
  const t = useT();
  const { get, set, query } = useInsightParams();
  const company = get('company');
  const sort = (get('sort') || 'emails_desc') as EmailInsightsCompaniesQuery['sort'];
  const page = Number(get('page') || 1);
  const list = useQuery({
    queryKey: ['email-insights', 'companies', query({ sort, page }, ['company'])],
    queryFn: () => api<CompanyPage>(`/email-insights/companies?${query({ sort, page, pageSize: 50 }, ['company'])}`),
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH,
    enabled: !company,
  });
  if (company) return <CompanyDetail companyKey={company} />;

  const sorts: { key: EmailInsightsCompaniesQuery['sort']; label: string }[] = [
    { key: 'emails_desc', label: t('Most emails') },
    { key: 'open_rate_desc', label: t('Highest open rate') },
    { key: 'open_rate_asc', label: t('Lowest open rate') },
    { key: 'reply_rate_desc', label: t('Highest reply rate') },
    { key: 'bounce_rate_desc', label: t('Highest bounce rate') },
    { key: 'last_sent_desc', label: t('Emailed most recently') },
    { key: 'name_asc', label: t('Name') },
  ];

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle>{t('Companies')}</CardTitle>
          <CardDescription>{t('Every company you emailed, with how its employees responded. Open one to see each employee.')}</CardDescription>
        </div>
        <select aria-label={t('Sort companies')} className="h-9 rounded-md border border-input bg-surface px-2 text-sm" value={sort} onChange={(e) => set({ sort: e.target.value })}>
          {sorts.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </CardHeader>
      <CardContent>
        {!list.data ? (
          <Skeleton className="h-64" />
        ) : list.data.items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t('No emails match these filters.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm" data-testid="insight-companies">
              <caption className="sr-only">{t('Companies')}</caption>
              <thead className="text-start text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="py-2 pe-3 text-start font-medium">{t('Company')}</th>
                  <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Emails')}</th>
                  <th scope="col" className="py-2 pe-3 text-end font-medium">{t('People')}</th>
                  <th scope="col" className="w-[28%] py-2 pe-3 text-start font-medium">{t('Opened / not opened / bounced')}</th>
                  <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Open rate')}</th>
                  <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Clicked')}</th>
                  <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Replied')}</th>
                  <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Bounced')}</th>
                  <th scope="col" className="py-2 text-end font-medium">{t('Last sent')}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((c) => (
                  <CompanyRow key={c.key} c={c} onOpen={() => set({ company: c.key })} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && list.data.total > list.data.pageSize && (
          <div className="mt-3 flex items-center justify-end gap-2 text-sm">
            <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })} aria-label={t('Previous page')}>
              <ChevronLeft aria-hidden />
            </Button>
            <span className="tabular-nums">{t('Page {page} of {pages}', { page, pages: Math.ceil(list.data.total / list.data.pageSize) })}</span>
            <Button size="sm" variant="ghost" disabled={page * list.data.pageSize >= list.data.total} onClick={() => set({ page: String(page + 1) })} aria-label={t('Next page')}>
              <ChevronRight aria-hidden />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CompanyRow({ c, onOpen }: { c: InsightCompanyRow; onOpen: () => void }) {
  const t = useT();
  const dt = useDateTime();
  const x = c.totals;
  const bounced = x.softBounced + x.hardBounced + x.rejected;
  const notOpened = Math.max(0, x.sent - x.opened - bounced);
  return (
    <tr className="border-b border-border last:border-0 hover:bg-muted/40">
      <th scope="row" className="py-2.5 pe-3 text-start font-normal">
        <button type="button" onClick={onOpen} className="flex items-center gap-2 text-start font-medium text-primary hover:underline">
          {c.inCrm ? <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="truncate">{c.name}</span>
        </button>
        {!c.inCrm && <span className="ms-6 text-xs text-muted-foreground">{t('Not in your CRM')}</span>}
      </th>
      <td className="py-2.5 pe-3 text-end tabular-nums">{num(x.total)}</td>
      <td className="py-2.5 pe-3 text-end tabular-nums">{num(x.people)}</td>
      <td className="py-2.5 pe-3">
        <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={t('{opened} opened, {notOpened} not opened, {bounced} bounced', { opened: x.opened, notOpened, bounced })}>
          <div style={{ width: `${share(x.opened, x.total)}%`, background: COLORS.opened }} />
          <div style={{ width: `${share(notOpened, x.total)}%`, background: COLORS.notOpened }} />
          <div style={{ width: `${share(bounced, x.total)}%`, background: COLORS.bounced }} />
        </div>
      </td>
      <td className="py-2.5 pe-3 text-end tabular-nums">{pctText(c.rates.open)}</td>
      <td className="py-2.5 pe-3 text-end tabular-nums">{num(x.clicked)}</td>
      <td className="py-2.5 pe-3 text-end tabular-nums">{num(x.replied)}</td>
      <td className={cn('py-2.5 pe-3 text-end tabular-nums', bounced > 0 && 'text-critical')}>{num(bounced)}</td>
      <td className="py-2.5 text-end text-xs text-muted-foreground">{dt.short(c.lastSentAt)}</td>
    </tr>
  );
}

function CompanyDetail({ companyKey }: { companyKey: string }) {
  const t = useT();
  const { set, query } = useInsightParams();
  const dt = useDateTime();
  const detail = useQuery({
    queryKey: ['email-insights', 'company', companyKey, query({}, ['company'])],
    queryFn: () => api<InsightCompanyDetail>(`/email-insights/companies/${encodeURIComponent(companyKey)}?${query({ interval: 'day' }, ['company'])}`),
    refetchInterval: REFRESH,
  });
  const deliveryParts = useDeliveryParts();
  const openParts = useOpenParts();
  const back = (
    <Button variant="ghost" size="sm" onClick={() => set({ company: null })}>
      <ArrowLeft aria-hidden /> {t('All companies')}
    </Button>
  );
  if (detail.isError) {
    return (
      <div className="space-y-3">
        {back}
        <p className="text-sm text-muted-foreground">{t('No emails to this company yet.')}</p>
      </div>
    );
  }
  if (!detail.data) return <Skeleton className="h-96" />;
  const { company: c, people, notes } = detail.data;
  const x = c.totals;
  return (
    <div className="space-y-5" data-testid="insight-company">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {back}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => set({ tab: 'emails' })}>
            {t('Every email to {company}', { company: c.name })}
          </Button>
          {c.companyId && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/app/companies/${c.companyId}`}>
                <ExternalLink aria-hidden /> {t('Company record')}
              </Link>
            </Button>
          )}
        </div>
      </div>
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Building2 className="size-5 text-muted-foreground" aria-hidden />
          {c.name}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t('{emails} to {people}; last sent {when}.', { emails: t.plural('count.insightEmails', x.total), people: t.plural('count.insightEmployees', x.people), when: dt.short(c.lastSentAt) })}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label={t('Emails sent')} value={num(x.sent)} sub={t.plural('count.insightEmployees', x.people)} />
        <Kpi label={t('Employees who opened')} value={num(x.peopleOpened)} sub={t.plural('count.insightNotOpened', Math.max(0, x.people - x.peopleOpened - x.peopleBounced))} />
        <Kpi label={t('Opened')} value={pctText(c.rates.open)} sub={t.plural('count.insightEmails', x.opened)} />
        <Kpi label={t('Clicked')} value={pctText(c.rates.click)} sub={t.plural('count.insightEmails', x.clicked)} />
        <Kpi label={t('Replied')} value={pctText(c.rates.reply)} sub={t.plural('count.insightEmployees', x.peopleReplied)} tone="good" />
        <Kpi label={t('Bounced or rejected')} value={num(x.softBounced + x.hardBounced + x.rejected)} sub={t.plural('count.insightEmployees', x.peopleBounced)} tone={x.peopleBounced ? 'bad' : 'default'} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('Delivery')}</CardTitle>
          </CardHeader>
          <CardContent>
            <SplitBar parts={deliveryParts(x)} total={x.total} label={t('Delivery')} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('Opens')}</CardTitle>
          </CardHeader>
          <CardContent>
            <SplitBar parts={openParts(x)} total={x.delivered + x.acceptedNoEvidence} label={t('Opens')} />
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t('Employees')}</CardTitle>
          <CardDescription>{t('Each employee you emailed at {company}. Open one for every email and event, with dates and times.', { company: c.name })}</CardDescription>
        </CardHeader>
        <CardContent>
          <PeopleTable people={people} />
        </CardContent>
      </Card>
      {notes.length > 0 && <Notes notes={notes} />}
    </div>
  );
}

function PeopleTable({ people }: { people: InsightPersonRow[] }) {
  const t = useT();
  const dt = useDateTime();
  const { set } = useInsightParams();
  if (!people.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t('No emails match these filters.')}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-sm" data-testid="insight-people">
        <caption className="sr-only">{t('Employees')}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pe-3 text-start font-medium">{t('Employee')}</th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">{t('Designation')}</th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Emails')}</th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Opened')}</th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Total opens')}</th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Clicked')}</th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">{t('Replied')}</th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">{t('Last opened')}</th>
            <th scope="col" className="py-2 text-start font-medium">{t('Latest status')}</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.address} className="border-b border-border last:border-0 hover:bg-muted/40">
              <th scope="row" className="py-2.5 pe-3 text-start font-normal">
                <button type="button" className="text-start hover:underline" onClick={() => set({ person: p.address })}>
                  <span className="block font-medium text-primary">{p.name ?? p.address}</span>
                  {p.name && <span className="block text-xs text-muted-foreground">{p.address}</span>}
                </button>
              </th>
              <td className="py-2.5 pe-3 text-muted-foreground">{p.designation ?? '—'}</td>
              <td className="py-2.5 pe-3 text-end tabular-nums">{num(p.emails)}</td>
              <td className="py-2.5 pe-3 text-end tabular-nums">{num(p.opened)}</td>
              <td className="py-2.5 pe-3 text-end tabular-nums">{num(p.totalOpens)}</td>
              <td className="py-2.5 pe-3 text-end tabular-nums">{num(p.clicked)}</td>
              <td className="py-2.5 pe-3 text-end tabular-nums">{num(p.replied)}</td>
              <td className="py-2.5 pe-3 text-xs text-muted-foreground">{dt.short(p.lastOpenedAt)}</td>
              <td className="py-2.5">
                <StatusBadge status={p.latestStatus} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
