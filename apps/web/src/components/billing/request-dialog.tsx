'use client';

import { type BillingDashboard, type BillingRequestCreateInput, type BillingRequestKind, type FeatureKey, type LimitPeriod } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label } from '@dealflow/ui';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText } from '@/components/revenue/tabs';
import { formatMoney, formatNumber, useCreateBillingRequest } from '@/lib/billing-dashboard';
import { type Translator, useT } from '@/lib/i18n';
import { periodWord } from './parts';

export interface RequestPreset {
  kind: BillingRequestKind;
  planCode?: string;
  feature?: FeatureKey;
  meter?: string;
  period?: LimitPeriod;
}

const KINDS: BillingRequestKind[] = ['UPGRADE_PLAN', 'EXTEND_LIMIT', 'ADD_FEATURE', 'ADD_WORKSPACES', 'RENEWAL', 'OTHER'];

export function kindLabel(t: Translator, k: BillingRequestKind): string {
  return {
    UPGRADE_PLAN: t('Upgrade plan'),
    EXTEND_LIMIT: t('Extend limits'),
    ADD_FEATURE: t('Request features'),
    ADD_WORKSPACES: t('More workspaces'),
    RENEWAL: t('Renew subscription'),
    OTHER: t('Something else'),
  }[k];
}

type LimitRow = { meter: string; period: LimitPeriod; requested: string };

/** Asks Sampledge for more: the request goes to the billing team in the Console, which answers with a quotation. */
export function RequestDialog({ d, preset, onClose, onCreated }: { d: BillingDashboard; preset: RequestPreset | null; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const create = useCreateBillingRequest();
  const [kind, setKind] = useState<BillingRequestKind>('UPGRADE_PLAN');
  const [planCode, setPlanCode] = useState('');
  const [interval, setInterval] = useState<'MONTH' | 'YEAR'>('MONTH');
  const [features, setFeatures] = useState<FeatureKey[]>([]);
  const [limits, setLimits] = useState<LimitRow[]>([]);
  const [managers, setManagers] = useState('0');
  const [executives, setExecutives] = useState('0');
  const [message, setMessage] = useState('');
  const limited = d.meters.filter((m) => m.periods.some((p) => p.limit !== null));
  const others = d.plans.filter((p) => !p.current);
  const missing = d.features.filter((f) => f.access === 'not_in_plan' || f.access === 'withheld');

  useEffect(() => {
    if (!preset) return;
    create.reset();
    setKind(preset.kind);
    setPlanCode(preset.planCode ?? others.find((p) => p.suggested)?.code ?? others[0]?.code ?? '');
    setFeatures(preset.feature ? [preset.feature] : []);
    const m = limited.find((x) => x.key === preset.meter) ?? limited[0];
    const p = m?.periods.find((x) => x.period === preset.period && x.limit !== null) ?? m?.periods.find((x) => x.limit !== null);
    setLimits(m && p ? [{ meter: m.key, period: p.period, requested: String(Math.max((p.limit ?? 0) * 2, 1)) }] : []);
    setManagers('0');
    setExecutives('0');
    setMessage('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  const payload = (): BillingRequestCreateInput => {
    const base = { kind, message: message.trim() };
    if (kind === 'UPGRADE_PLAN') return { ...base, planCode, interval };
    if (kind === 'ADD_FEATURE') return { ...base, features };
    if (kind === 'EXTEND_LIMIT') return { ...base, limits: limits.filter((l) => Number(l.requested) > 0).map((l) => ({ meter: l.meter, period: l.period, requested: Math.round(Number(l.requested)) })) };
    if (kind === 'ADD_WORKSPACES') return { ...base, extraManagerWorkspaces: Math.max(0, Math.round(Number(managers) || 0)), extraExecutiveWorkspaces: Math.max(0, Math.round(Number(executives) || 0)) };
    return base;
  };
  const target = others.find((p) => p.code === planCode);

  return (
    <Dialog open={!!preset} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[5%] flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden p-0">
        <div className="shrink-0 space-y-1 border-b border-border px-5 py-4 pe-12">
          <DialogTitle className="text-lg font-semibold">{t('Ask Sampledge for more')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Your request goes to the Sampledge billing team. They reply with a quotation; nothing changes or is charged until you accept it and the payment is verified.')}</DialogDescription>
        </div>
        {create.isSuccess ? (
          <div className="space-y-3 p-6 text-center">
            <CheckCircle2 className="mx-auto size-10 text-success" aria-hidden />
            <p className="text-lg font-semibold">{t('Request {number} sent', { number: create.data.number })}</p>
            <p className="text-sm text-muted-foreground">{t('Follow its progress under Requests to Sampledge. You get a notification at every step.')}</p>
            <div className="flex justify-center gap-2">
              <Button variant="outline" onClick={onClose}>
                {t('Close')}
              </Button>
              <Button onClick={() => onCreated(create.data.id)}>{t('Open the request')}</Button>
            </div>
          </div>
        ) : (
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(payload());
            }}
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <fieldset>
                <legend className="mb-2 text-sm font-medium">{t('What do you need?')}</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {KINDS.map((k) => (
                    <label key={k} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm', kind === k ? 'border-primary bg-primary/5 font-medium' : 'border-border hover:bg-muted/50')}>
                      <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="accent-[hsl(var(--primary))]" />
                      {kindLabel(t, k)}
                    </label>
                  ))}
                </div>
              </fieldset>

              {kind === 'UPGRADE_PLAN' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="br-plan">{t('Plan')}</Label>
                    <Select id="br-plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
                      {others.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                          {p.suggested ? ` (${t('suggested')})` : ''}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="br-interval">{t('Billing cycle')}</Label>
                    <Select id="br-interval" value={interval} onChange={(e) => setInterval(e.target.value as 'MONTH' | 'YEAR')}>
                      <option value="MONTH">{t('Monthly')}</option>
                      <option value="YEAR">{t('Annually')}</option>
                    </Select>
                  </div>
                  {target && (
                    <p className="text-sm text-muted-foreground sm:col-span-2">
                      {target.priceCents === null ? t('Priced for you by Sampledge.') : t('List price {price} {cycle}.', { price: formatMoney(target.priceCents, target.currency), cycle: target.billingFrequency === 'YEAR' ? t('a year') : t('a month') })}{' '}
                      {target.adds.length ? t('Adds {count} features you do not have now.', { count: target.adds.length }) : ''}
                    </p>
                  )}
                </div>
              )}

              {kind === 'EXTEND_LIMIT' && (
                <div className="space-y-2">
                  {limits.map((l, i) => {
                    const m = limited.find((x) => x.key === l.meter);
                    const cur = m?.periods.find((p) => p.period === l.period);
                    return (
                      <div key={i} className="grid items-end gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_9rem_8rem_auto]">
                        <div className="space-y-1">
                          <Label htmlFor={`br-meter-${i}`}>{t('Limit')}</Label>
                          <Select
                            id={`br-meter-${i}`}
                            value={l.meter}
                            onChange={(e) => {
                              const nm = limited.find((x) => x.key === e.target.value)!;
                              const np = nm.periods.find((p) => p.limit !== null)!;
                              setLimits(limits.map((x, j) => (j === i ? { meter: nm.key, period: np.period, requested: String(Math.max((np.limit ?? 0) * 2, 1)) } : x)));
                            }}
                          >
                            {limited.map((x) => (
                              <option key={x.key} value={x.key}>
                                {t.maybe(x.label)}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`br-period-${i}`}>{t('Period')}</Label>
                          <Select id={`br-period-${i}`} value={l.period} onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, period: e.target.value as LimitPeriod } : x)))}>
                            {(m?.periods ?? []).filter((p) => p.limit !== null).map((p) => (
                              <option key={p.period} value={p.period}>
                                {periodWord(t, p.period)}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`br-req-${i}`}>{t('New limit')}</Label>
                          <Input id={`br-req-${i}`} type="number" min={1} value={l.requested} onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, requested: e.target.value } : x)))} />
                        </div>
                        <Button type="button" variant="ghost" size="icon" aria-label={t('Remove this limit')} onClick={() => setLimits(limits.filter((_, j) => j !== i))}>
                          <Trash2 aria-hidden />
                        </Button>
                        {cur?.limit !== null && cur && <p className="text-xs text-muted-foreground sm:col-span-4">{t('Now {limit} {period}, {used} used.', { limit: formatNumber(cur.limit!), period: periodWord(t, cur.period), used: formatNumber(cur.used) })}</p>}
                      </div>
                    );
                  })}
                  {limited.length > 0 ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => { const m = limited[0]!; const p = m.periods.find((x) => x.limit !== null)!; setLimits([...limits, { meter: m.key, period: p.period, requested: String(Math.max((p.limit ?? 0) * 2, 1)) }]); }}>
                      <Plus aria-hidden /> {t('Add another limit')}
                    </Button>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t('Nothing in your plan is limited.')}</p>
                  )}
                </div>
              )}

              {kind === 'ADD_FEATURE' && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('Features you want')}</legend>
                  {missing.length === 0 && <p className="text-sm text-muted-foreground">{t('Your plan already has every feature.')}</p>}
                  <div className="grid max-h-72 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {missing.map((f) => (
                      <label key={f.key} className="flex items-start gap-2 rounded-md border border-border p-2 text-sm hover:bg-muted/40">
                        <input type="checkbox" className="mt-0.5" checked={features.includes(f.key)} onChange={(e) => setFeatures(e.target.checked ? [...features, f.key] : features.filter((x) => x !== f.key))} />
                        <span>
                          <span className="font-medium">{t.maybe(f.label)}</span>
                          {f.inPlans.length > 0 && <span className="block text-xs text-muted-foreground">{t('Included in: {plans}.', { plans: f.inPlans.join(', ') })}</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {kind === 'ADD_WORKSPACES' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="br-managers">{t('More Manager Workspaces')}</Label>
                    <Input id="br-managers" type="number" min={0} value={managers} onChange={(e) => setManagers(e.target.value)} />
                    <p className="text-xs text-muted-foreground">{t('Now {created} of {allowed}.', { created: d.workspaces.manager.created, allowed: d.workspaces.manager.allowed ?? '∞' })}</p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="br-executives">{t('More Executive Workspaces')}</Label>
                    <Input id="br-executives" type="number" min={0} value={executives} onChange={(e) => setExecutives(e.target.value)} />
                    <p className="text-xs text-muted-foreground">{t('Now {created} of {allowed}.', { created: d.workspaces.executive.created, allowed: d.workspaces.executive.allowed ?? '∞' })}</p>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor="br-message">{kind === 'OTHER' ? t('What do you need?') : t('Anything Sampledge should know (optional)')}</Label>
                <textarea id="br-message" value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={2000} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              </div>
              <ErrorText error={create.error} />
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-3">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('Cancel')}
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {t('Send to Sampledge')}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
