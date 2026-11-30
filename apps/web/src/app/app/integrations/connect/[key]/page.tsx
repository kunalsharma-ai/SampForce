'use client';

import { Badge, Button, Card, cn, Input, Label, Skeleton } from '@dealflow/ui';
import {
  INTEGRATION_CATEGORY_LABELS,
  type IntegrationCatalogueRow,
  type IntegrationField,
  type IntegrationTestResult,
  type OrgIntegrationDetail,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ExternalLink, Lock, ShieldCheck, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { CATEGORY_TILE, initials } from '@/lib/org-integrations';

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const t = useT();
  const steps = [t('Pick'), t('Enter details'), t('Test & save')];
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label={t('Steps')}>
      {steps.map((s, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const done = n < at;
        return (
          <li key={s} className="flex items-center gap-2" aria-current={n === at ? 'step' : undefined}>
            <span className={cn('flex size-6 items-center justify-center rounded-full text-xs font-semibold', done ? 'bg-success text-success-foreground' : n === at ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
              {done ? <Check aria-hidden className="size-3.5" /> : n}
            </span>
            <span className={n === at ? 'font-medium' : 'text-muted-foreground'}>{s}</span>
            {n < 3 && <span aria-hidden className="h-px w-6 bg-border" />}
          </li>
        );
      })}
    </ol>
  );
}

function FieldInput({ f, value, onChange, savedHint }: { f: IntegrationField; value: string; onChange: (v: string) => void; savedHint?: string }) {
  const t = useT();
  const id = `field-${f.key}`;
  const help = f.kind === 'secret' && savedHint ? t('Saved ({hint}). Leave empty to keep it.', { hint: savedHint }) : f.help ? t.maybe(f.help) : null;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5">
        {f.kind === 'secret' && <Lock aria-hidden className="size-3.5 text-muted-foreground" />}
        {t.maybe(f.label)}
        {!f.required && <span className="text-xs font-normal text-muted-foreground">{t('(optional)')}</span>}
      </Label>
      {f.kind === 'select' ? (
        <Select id={id} value={value || f.defaultValue || f.options?.[0] || ''} onChange={(e) => onChange(e.target.value)}>
          {(f.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      ) : (
        <Input
          id={id}
          type={f.kind === 'secret' ? 'password' : f.kind === 'url' ? 'url' : f.kind === 'email' ? 'email' : 'text'}
          autoComplete={f.kind === 'secret' ? 'new-password' : 'off'}
          spellCheck={false}
          value={value}
          placeholder={f.placeholder ?? (f.kind === 'secret' && savedHint ? savedHint : undefined)}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={help ? `${id}-help` : undefined}
        />
      )}
      {help && (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  );
}

/**
 * The three-step connect flow (ADR 0104): the entry is picked, the person enters only the fields that provider needs,
 * then SampForce tests them against the provider and saves only what passed. With ?id= it edits a saved connection or
 * switches on one SampForce prepared.
 */
export default function ConnectIntegrationPage() {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const { key } = useParams<{ key: string }>();
  const id = useSearchParams().get('id');
  const catalogue = useQuery({ queryKey: ['org-integrations', 'catalogue'], queryFn: () => api<IntegrationCatalogueRow[]>('/org-integrations/catalogue') });
  const existing = useQuery({ enabled: !!id, queryKey: ['org-integrations', id], queryFn: () => api<OrgIntegrationDetail>(`/org-integrations/${id}`) });
  const entry = catalogue.data?.find((e) => e.key === key);
  const [label, setLabel] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<IntegrationTestResult | null>(null);

  useEffect(() => {
    if (!entry) return;
    if (id && !existing.data) return;
    setLabel(existing.data?.label ?? entry.name);
    setValues(Object.fromEntries((entry.fields ?? []).filter((f) => f.kind !== 'secret').map((f) => [f.key, existing.data?.config[f.key] ?? f.defaultValue ?? ''])));
  }, [entry, id, existing.data]);

  const body = () => ({ values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')) });
  const check = useMutation({
    mutationFn: () => api<IntegrationTestResult>('/org-integrations/check', { method: 'POST', json: { key, ...(id ? { id } : {}), ...body() } }),
    onSuccess: setResult,
  });
  const save = useMutation({
    mutationFn: () =>
      id
        ? api<OrgIntegrationDetail>(`/org-integrations/${id}`, { method: 'PATCH', json: { label, ...body() } })
        : api<OrgIntegrationDetail>('/org-integrations', { method: 'POST', json: { key, label, ...body() } }),
    onSuccess: async (d) => {
      await qc.invalidateQueries({ queryKey: ['org-integrations'] });
      router.push(`/app/integrations/connections/${d.id}?saved=1`);
    },
  });

  if (catalogue.isPending || (id && existing.isPending)) return <Skeleton className="h-96" />;
  if (catalogue.error) return <ErrorText error={catalogue.error} />;
  if (!entry) return <p className="text-sm text-muted-foreground">{t('There is no such integration.')}</p>;
  const ready = entry.availability.state === 'available' && entry.status !== 'built_in' && entry.status !== 'coming_soon';
  const fields = entry.fields ?? [];
  const missing = fields.some((f) => f.required && f.kind !== 'secret' && !values[f.key]?.trim()) || fields.some((f) => f.required && f.kind === 'secret' && !values[f.key] && !existing.data?.secretHints[f.key]);
  const prepared = existing.data?.state === 'prepared';
  const testsSomething = entry.status === 'custom' ? entry.key === 'custom_graphql' || !!values.test_path?.trim() : !!entry.test;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link href={id ? `/app/integrations/connections/${id}` : '/app/integrations/catalogue'} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" /> {id ? t('Back to the connection') : t('Back to the catalogue')}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className={`flex size-12 items-center justify-center rounded-xl text-base font-semibold ${CATEGORY_TILE[entry.category]}`}>{initials(entry.name)}</span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{id ? (prepared ? t('Switch on {name}', { name: entry.name }) : t('Edit {name}', { name: entry.name })) : t('Connect {name}', { name: entry.name })}</h1>
          <p className="text-sm text-muted-foreground">{t.maybe(INTEGRATION_CATEGORY_LABELS[entry.category])}</p>
        </div>
      </div>
      <Steps at={result?.ok ? 3 : 2} />
      {prepared && existing.data?.preparedBy && (
        <Card className="border-warning/40 bg-warning/5 p-3 text-sm">{t('SampForce ({name}) prepared this connection. Add your keys and test to switch it on.', { name: existing.data.preparedBy })}</Card>
      )}
      {!ready ? (
        <Card className="p-4 text-sm text-muted-foreground">{t('This integration is not available to your organisation right now. Ask SampForce to add it.')}</Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
          <Card className="space-y-4 p-5">
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="conn-label">{t('Name for this connection')}</Label>
                <Input id="conn-label" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
              </div>
              {fields.map((f) => (
                <FieldInput key={f.key} f={f} value={values[f.key] ?? ''} savedHint={existing.data?.secretHints[f.key]} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
              ))}
              {entry.test?.sendsMessage && <p className="text-xs text-warning">{t('The test posts one short message so you can see it arrive.')}</p>}
              {result && (
                <div role="status" className={cn('flex items-start gap-2 rounded-lg border p-3 text-sm', result.ok ? 'border-success/40 bg-success/5' : 'border-critical/40 bg-critical/5')} data-test-result={result.ok ? 'ok' : 'failed'}>
                  {result.ok ? <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" />}
                  <div className="space-y-0.5">
                    <p className="font-medium">{result.ok ? t('It works') : t('It did not work')}</p>
                    <p>{t.maybe(result.message)}</p>
                    {result.account && <p className="text-muted-foreground">{t('Connected as {account}', { account: result.account })}</p>}
                  </div>
                </div>
              )}
              <ErrorText error={save.error ?? check.error} />
              <div className="flex flex-wrap gap-2">
                {testsSomething && (
                  <Button type="button" variant="outline" disabled={missing || check.isPending} onClick={() => check.mutate()}>
                    {check.isPending ? t('Testing…') : t('Test')}
                  </Button>
                )}
                <Button type="submit" disabled={missing || !label.trim() || save.isPending}>
                  {save.isPending ? t('Testing and saving…') : testsSomething ? t('Test & save') : t('Save')}
                </Button>
              </div>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock aria-hidden className="size-3.5" /> {t('Keys are stored encrypted and never shown again, not even to SampForce.')}
              </p>
            </form>
          </Card>
          <aside className="space-y-3">
            <Card className="space-y-3 p-4">
              <h2 className="text-sm font-semibold">{t('How to get the keys')}</h2>
              <ol className="list-decimal space-y-1.5 ps-5 text-sm text-muted-foreground">
                {(entry.setup ?? []).map((s) => (
                  <li key={s}>{t.maybe(s)}</li>
                ))}
              </ol>
              {entry.docsUrl && (
                <a href={entry.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                  {t('Open {name}', { name: entry.name })} <ExternalLink aria-hidden className="size-3.5" />
                </a>
              )}
            </Card>
            {entry.limitation && (
              <Card className="p-4">
                <Badge tone="neutral" className="mb-2">{t('Good to know')}</Badge>
                <p className="text-sm text-muted-foreground">{t.maybe(entry.limitation)}</p>
              </Card>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
