'use client';

import { Badge, Button, Card, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import {
  ATTENTION_STATES,
  type ConnectionPanel,
  type ConnectionsOverview,
  type ConnectionSummary,
  type IntegrationCatalogueRow,
  ORG_INTEGRATION_STATE_LABELS,
  type OrgIntegrationState,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  AppWindow,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Code2,
  CreditCard,
  ExternalLink,
  Globe,
  Lock,
  Mail,
  Phone,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type KeyboardEvent, type ReactNode, useMemo, useState } from 'react';
import { ErrorText } from '@/components/revenue/tabs';
import { ApiError, api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { addable, BUILT_IN_PANELS, CATEGORY_TILE, connectHref, customAllowed, FEATURED_INTEGRATIONS, initials, STATE_TONE } from '@/lib/org-integrations';
import { useCan } from '@/lib/session';
import { ApiKeysAndZapier } from './api-keys';
import { BrowserExtension } from './browser-extension';
import { ConnectionDetailView } from './connection-detail';
import { MailboxConnections, WebhooksManager } from './integrations-board';
import { OwnAiCard, OwnEmailCard } from './own-servers';
import { WorkspaceAppCard } from './workspace-apps';

// ───── groups: a few plain buckets instead of twenty catalogue categories ─────

type GroupKey = 'email' | 'phone' | 'leads' | 'sampledge' | 'ai' | 'money' | 'developer' | 'other';

const GROUPS: { key: GroupKey; label: string; icon: typeof Mail }[] = [
  { key: 'email', label: 'Email', icon: Mail },
  { key: 'phone', label: 'Phone & messages', icon: Phone },
  { key: 'leads', label: 'Leads & website', icon: Globe },
  { key: 'sampledge', label: 'Sampledge apps', icon: Boxes },
  { key: 'ai', label: 'AI', icon: Sparkles },
  { key: 'money', label: 'Payments & documents', icon: CreditCard },
  { key: 'developer', label: 'Developer access', icon: Code2 },
  { key: 'other', label: 'Other apps', icon: AppWindow },
];

const EMAIL_KEYS = new Set(['smtp', 'microsoft_365', 'google_workspace', 'google_mailbox', 'microsoft_mailbox']);

export function groupOf(c: { key: string; category: string; source?: string }): GroupKey {
  if (c.source === 'api_key' || c.source === 'webhook') return 'developer';
  if (c.source === 'mailbox' || EMAIL_KEYS.has(c.key) || c.category === 'calendar') return 'email';
  if (c.category === 'telephony' || c.category === 'communication') return 'phone';
  if (c.category === 'leads' || c.key === 'website_enquiries') return 'leads';
  if (c.category === 'sampledge') return 'sampledge';
  if (c.category === 'ai') return 'ai';
  if (c.category === 'payments' || c.category === 'finance' || c.category === 'documents') return 'money';
  if (c.category === 'developer') return 'developer';
  return 'other';
}

type Filter = 'all' | 'working' | 'untested' | 'attention';
const inFilter = (s: OrgIntegrationState, f: Filter) =>
  f === 'all' || (f === 'working' ? s === 'connected' : f === 'attention' ? ATTENTION_STATES.includes(s) : s === 'untested' || s === 'connecting');

/** The colour of a state's dot and line: green works, amber is not tested, red needs someone, grey is off. */
const DOT: Record<OrgIntegrationState, string> = {
  connected: 'text-success',
  untested: 'text-warning',
  connecting: 'text-primary',
  prepared: 'text-warning',
  reauth: 'text-warning',
  error: 'text-critical',
  disconnected: 'text-muted-foreground',
};

function StateIcon({ state, className }: { state: OrgIntegrationState; className?: string }) {
  const Icon = state === 'connected' ? CheckCircle2 : state === 'error' ? XCircle : ATTENTION_STATES.includes(state) ? AlertTriangle : CircleDashed;
  return <Icon aria-hidden className={cn('size-4 shrink-0', DOT[state], className)} />;
}

function Tile({ name, category, size = 'md' }: { name: string; category: ConnectionSummary['category']; size?: 'sm' | 'md' }) {
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-xl font-semibold', size === 'sm' ? 'size-9 text-xs' : 'size-11 text-sm', CATEGORY_TILE[category])}>
      {initials(name)}
    </span>
  );
}

// ───── panel: everything opens beside the list, in the address as ?open= so Back closes it ─────

type Open = { kind: ConnectionPanel | 'add'; id?: string } | null;

export function parseOpen(v: string | null): Open {
  if (!v) return null;
  if (v.startsWith('org:')) return v.length > 4 ? { kind: 'org', id: v.slice(4) } : null;
  return v === 'add' || (BUILT_IN_PANEL_KINDS as readonly string[]).includes(v) ? { kind: v as ConnectionPanel | 'add' } : null;
}
const BUILT_IN_PANEL_KINDS = ['smtp', 'ai', 'whatsapp', 'twilio', 'payments', 'docusign', 'sampbidx', 'api_keys', 'webhooks', 'mailbox', 'extension'] as const;

const PANEL_TITLES: Record<Exclude<ConnectionPanel, 'org'> | 'add', string> = {
  add: 'Add a connection',
  smtp: 'Email server (SMTP)',
  ai: 'Your own AI keys',
  whatsapp: 'WhatsApp Business',
  twilio: 'SMS (Twilio)',
  payments: 'Card payments',
  docusign: 'DocuSign',
  sampbidx: 'SampBidx',
  api_keys: 'API keys and Zapier',
  webhooks: 'Outgoing webhooks',
  mailbox: 'My mailbox & calendar',
  extension: 'Browser extension',
};

function PanelBody({ open, onPick }: { open: NonNullable<Open>; onPick: (v: string) => void }) {
  switch (open.kind) {
    case 'add':
      return <AddConnection onPick={onPick} />;
    case 'org':
      return <ConnectionDetailView id={open.id!} embedded />;
    case 'smtp':
      return <OwnEmailCard />;
    case 'ai':
      return <OwnAiCard />;
    case 'whatsapp':
    case 'twilio':
    case 'payments':
    case 'docusign':
    case 'sampbidx':
      return <WorkspaceAppCard appKey={open.kind} />;
    case 'api_keys':
      return <ApiKeysAndZapier />;
    case 'webhooks':
      return <WebhooksManager />;
    case 'mailbox':
      return <MailboxConnections />;
    case 'extension':
      return <BrowserExtension />;
  }
}

function ManagePanel({ open, onClose, onPick }: { open: Open; onClose: () => void; onPick: (v: string) => void }) {
  const t = useT();
  const title = !open ? '' : open.kind === 'org' ? t('Connection') : t.maybe(PANEL_TITLES[open.kind]);
  return (
    <Dialog open={!!open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent side="right" className="w-full max-w-2xl overflow-y-auto p-0 sm:max-w-2xl" data-connection-panel={open ? (open.kind === 'org' ? `org:${open.id}` : open.kind) : undefined}>
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-popover/95 px-5 py-3 backdrop-blur">
          <Settings2 aria-hidden className="size-4 text-primary" />
          <DialogTitle className="text-base font-semibold">{title}</DialogTitle>
        </div>
        <DialogDescription className="sr-only">{t('Make changes here. Close the panel to go back to your connections.')}</DialogDescription>
        <div className="space-y-4 p-5">{open && <PanelBody open={open} onPick={onPick} />}</div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Only what SampForce gave the organisation (ADR 0142): SampBidx, SampConnect, the SampConnect calendar and Email
 * (SMTP) for everyone, plus anything the Console added for it. No long list of other tools.
 */
function AddConnection({ onPick }: { onPick: (v: string) => void }) {
  const t = useT();
  const rows = useQuery({ queryKey: ['org-integrations', 'catalogue'], queryFn: () => api<IntegrationCatalogueRow[]>('/org-integrations/catalogue') });
  const [q, setQ] = useState('');
  const featured = (k: string) => {
    const i = (FEATURED_INTEGRATIONS as readonly string[]).indexOf(k);
    return i < 0 ? 99 : i;
  };
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (rows.data ?? [])
      .filter(addable)
      .filter((e) => !needle || `${e.name} ${e.description}`.toLowerCase().includes(needle))
      .sort((a, b) => featured(a.key) - featured(b.key) || a.name.localeCompare(b.name));
    return GROUPS.map((g) => ({ ...g, items: list.filter((e) => groupOf(e) === g.key) })).filter((g) => g.items.length);
  }, [rows.data, q]);

  if (rows.isPending) return <Skeleton className="h-96" />;
  if (rows.error) return <ErrorText error={rows.error} />;
  const total = (rows.data ?? []).filter(addable).length;
  const custom = customAllowed(rows.data);
  return (
    <div className="space-y-5" data-add-connection>
      <p className="text-sm text-muted-foreground">{t('These are the integrations SampForce has given your organisation. Pick one: enter the details, test, done.')}</p>
      {total > 8 && (
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search integrations')} aria-label={t('Search integrations')} className="ps-9" autoFocus />
        </div>
      )}
      {groups.length === 0 && <p className="text-sm text-muted-foreground">{total ? t('Nothing matches. Try another word.') : t('SampForce has not given your organisation any integrations yet.')}</p>}
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`add-${g.key}`} className="space-y-2">
          <h3 id={`add-${g.key}`} className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <g.icon aria-hidden className="size-3.5" /> {t.maybe(g.label)}
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2" aria-label={t.maybe(g.label)}>
            {g.items.map((e) => {
              const panel = e.status === 'built_in' ? BUILT_IN_PANELS[e.key] : undefined;
              const inner = (
                <>
                  <Tile name={e.name} category={e.category} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{e.name}</span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{t.maybe(e.description)}</span>
                  </span>
                  {e.connections > 0 && <Badge tone="success">{t('{count} connected', { count: e.connections })}</Badge>}
                  <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </>
              );
              const cls = 'flex w-full items-center gap-3 rounded-xl border border-border bg-surface p-3 text-start transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
              return (
                <li key={e.key} data-integration={e.key}>
                  {panel ? (
                    <button type="button" className={cls} onClick={() => onPick(panel)} aria-label={t('Connect {name}', { name: e.name })}>
                      {inner}
                    </button>
                  ) : (
                    <Link href={connectHref(e)} className={cls} aria-label={t('Connect {name}', { name: e.name })}>
                      {inner}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4" data-ask-sampforce>
        <p className="text-sm text-muted-foreground">{t('Need another tool? SampForce adds it for your organisation, then it appears here. Ask your SampForce contact.')}</p>
        {custom && (
          <Button asChild variant="outline" size="sm">
            <Link href="/app/integrations/connect/custom_rest">
              <Code2 aria-hidden className="size-4" /> {t('Add custom integration')}
            </Link>
          </Button>
        )}
      </Card>
    </div>
  );
}

// ───── the map: SampForce in the middle, each group around it, each connection on its group ─────

function ConnectionMap({ rows, onOpen }: { rows: ConnectionSummary[]; onOpen: (c: ConnectionSummary) => void }) {
  const t = useT();
  const groups = GROUPS.map((g) => ({ ...g, items: rows.filter((c) => groupOf(c) === g.key) })).filter((g) => g.items.length);
  const n = groups.length;
  const W = 1000;
  // One or two groups sit beside SampForce in a short band; more go round it.
  const H = n <= 2 ? 300 : 440;
  const cx = W / 2;
  const cy = H / 2;
  const MAX = 5;
  const rx = n <= 2 ? 180 : 215;
  const nodes = groups.map((g, i) => {
    const a = n <= 2 ? i * Math.PI : -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const gx = cx + Math.cos(a) * rx;
    const gy = cy + Math.sin(a) * 118;
    const shown = g.items.slice(0, MAX);
    const spread = 0.42;
    const leaves = shown.map((c, j) => {
      const la = a + (j - (shown.length - 1) / 2) * spread;
      return { c, x: gx + Math.cos(la) * 120, y: gy + Math.sin(la) * 70, right: Math.cos(la) >= -0.15 };
    });
    const worst = g.items.some((c) => ATTENTION_STATES.includes(c.state)) ? 'error' : g.items.some((c) => c.state === 'connected') ? 'connected' : 'untested';
    return { ...g, a, gx, gy, leaves, more: g.items.length - shown.length, worst: worst as OrgIntegrationState };
  });
  const key = (e: KeyboardEvent, c: ConnectionSummary) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(c);
    }
  };
  const short = (s: string) => (s.length > 22 ? `${s.slice(0, 21)}…` : s);
  return (
    <figure className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-primary/5 via-surface to-accent/5" data-connection-map>
      <figcaption className="absolute start-4 top-3 text-xs font-medium text-muted-foreground">{t('How everything connects to SampForce')}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="group" aria-label={t('Connection map')}>
        <defs>
          <radialGradient id="sf-hub" cx="50%" cy="40%" r="60%">
            <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.95" />
            <stop offset="100%" stopColor="hsl(var(--accent))" stopOpacity="0.95" />
          </radialGradient>
        </defs>
        {nodes.map((g) => (
          <g key={`l-${g.key}`}>
            <line x1={cx} y1={cy} x2={g.gx} y2={g.gy} stroke="currentColor" strokeWidth={2.5} className={cn(DOT[g.worst], 'opacity-50')} />
            {g.leaves.map(({ c, x, y }) => (
              <line key={c.id} x1={g.gx} y1={g.gy} x2={x} y2={y} stroke="currentColor" strokeWidth={1.5} strokeDasharray={c.state === 'connected' ? undefined : '4 4'} className={cn(DOT[c.state], 'opacity-60')} />
            ))}
          </g>
        ))}
        <circle cx={cx} cy={cy} r={54} fill="url(#sf-hub)" className="drop-shadow" />
        <text x={cx} y={cy - 4} textAnchor="middle" className="fill-white text-[15px] font-semibold">
          SampForce
        </text>
        <text x={cx} y={cy + 16} textAnchor="middle" className="fill-white/85 text-[12px]">
          {t('{count} connected', { count: rows.length })}
        </text>
        {nodes.map((g) => (
          <g key={`g-${g.key}`}>
            <circle cx={g.gx} cy={g.gy} r={26} className="fill-surface stroke-border" strokeWidth={1.5} />
            <g.icon x={g.gx - 9} y={g.gy - 9} width={18} height={18} className="text-primary" aria-hidden />
            <text x={g.gx} y={g.gy + 42} textAnchor="middle" className="fill-foreground text-[12px] font-semibold">
              {t.maybe(g.label)}
            </text>
            {g.leaves.map(({ c, x, y, right }) => (
              <g
                key={c.id}
                role="button"
                tabIndex={0}
                aria-label={`${c.name}: ${c.label}, ${t.maybe(ORG_INTEGRATION_STATE_LABELS[c.state])}`}
                className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-ring [&:hover>circle]:stroke-primary"
                onClick={() => onOpen(c)}
                onKeyDown={(e) => key(e, c)}
                data-map-node={c.id}
              >
                <circle cx={x} cy={y} r={9} fill="currentColor" stroke="hsl(var(--surface))" strokeWidth={3} className={DOT[c.state]} />
                <text x={right ? x + 14 : x - 14} y={y + 4} textAnchor={right ? 'start' : 'end'} className="fill-foreground text-[12px]">
                  {short(c.name === c.label || c.source === 'catalogue' ? c.label : c.name)}
                </text>
              </g>
            ))}
            {g.more > 0 && (
              <text x={g.gx} y={g.gy + 56} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                {t('+{count} more', { count: g.more })}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border/60 px-4 py-2 text-xs text-muted-foreground" aria-hidden>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-success" /> {t('Working')}</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-warning" /> {t('Not tested yet')}</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-critical" /> {t('Needs attention')}</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-muted-foreground" /> {t('Switched off')}</span>
      </div>
    </figure>
  );
}

// ───── one connection in the list: what it is, whether it works, and what was entered ─────

function ConnectionItem({ c, expanded, onToggle, onManage }: { c: ConnectionSummary; expanded: boolean; onToggle: () => void; onManage: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [result, setResult] = useState<{ ok: boolean; message: string | null } | null>(null);
  const test = useMutation({
    mutationFn: () => api<{ ok?: boolean; message?: string | null }>(c.testPath!, { method: 'POST', json: {} }),
    onSuccess: async (r) => {
      setResult({ ok: r.ok !== false, message: r.message ?? null });
      await qc.invalidateQueries({ queryKey: ['org-integrations'] });
    },
  });
  const detailsId = `conn-${c.id.replace(/[^a-z0-9]/gi, '-')}`;
  const secondary = [c.label !== c.name ? c.name : null, c.owner ? t('{name}’s mailbox', { name: c.owner }) : null].filter(Boolean).join(' · ');
  return (
    <li data-connection-row={c.id} data-connection={c.key} data-connection-state={c.state} className={cn('transition-colors', expanded && 'bg-muted/30')}>
      <button type="button" onClick={onToggle} aria-expanded={expanded} aria-controls={detailsId} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <Tile name={c.name} category={c.category} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{c.label}</span>
          {secondary && <span className="block truncate text-xs text-muted-foreground">{secondary}</span>}
        </span>
        <span className="hidden text-xs text-muted-foreground md:block">{c.lastCheckedAt ? t('Checked {when}', { when: relativeTime(c.lastCheckedAt) }) : t('Not checked yet')}</span>
        <Badge tone={STATE_TONE[c.state]} className="shrink-0">
          <StateIcon state={c.state} className="size-3.5 text-current" /> {t.maybe(ORG_INTEGRATION_STATE_LABELS[c.state])}
        </Badge>
        <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
      </button>
      {expanded && (
        <div id={detailsId} className="space-y-3 px-4 pb-4 ps-16">
          {c.lastError && (ATTENTION_STATES.includes(c.state) || c.state === 'disconnected') && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-critical/40 bg-critical/5 p-2.5 text-sm">
              <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" /> {t.maybe(c.lastError)}
            </p>
          )}
          {c.note && <p className="rounded-lg border border-warning/40 bg-warning/5 p-2.5 text-sm">{t.maybe(c.note)}</p>}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2" aria-label={t('What was entered')}>
            {c.details.map((d) => (
              <div key={`${d.label}-${d.value}`} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{t.maybe(d.label)}</dt>
                <dd className={cn('flex items-center gap-1.5 break-all', d.secret && 'font-mono text-xs')}>
                  {d.secret && <Lock aria-hidden className="size-3 shrink-0 text-muted-foreground" />}
                  {d.secret && d.value === 'Saved' ? t('Saved (hidden)') : d.value}
                </dd>
              </div>
            ))}
            {c.connectedAt && (
              <div>
                <dt className="text-xs text-muted-foreground">{t('Added')}</dt>
                <dd>{c.connectedBy ? t('{when} by {name}', { when: relativeTime(c.connectedAt), name: c.connectedBy }) : relativeTime(c.connectedAt)}</dd>
              </div>
            )}
          </dl>
          {result && (
            <p role="status" className={cn('flex items-start gap-2 rounded-lg border p-2.5 text-sm', result.ok ? 'border-success/40 bg-success/5' : 'border-critical/40 bg-critical/5')} data-test-result={result.ok ? 'ok' : 'failed'}>
              {result.ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" />}
              {result.ok ? t('It works') : t('It did not work')}
              {result.message ? `: ${t.maybe(result.message)}` : ''}
            </p>
          )}
          <ErrorText error={test.error} />
          <div className="flex flex-wrap gap-2">
            {c.testPath && c.state !== 'disconnected' && (
              <Button size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                <RefreshCw aria-hidden className={cn('size-3.5', test.isPending && 'animate-spin')} /> {test.isPending ? t('Testing…') : t('Test now')}
              </Button>
            )}
            {c.panel ? (
              <Button size="sm" onClick={onManage} aria-label={t('Manage {name}', { name: c.label })}>
                <Settings2 aria-hidden className="size-3.5" /> {t('Manage')}
              </Button>
            ) : c.href ? (
              <Button asChild size="sm">
                <Link href={c.href}>
                  <ExternalLink aria-hidden className="size-3.5" /> {c.source === 'dialer' ? t('Open in Calls') : c.key === 'communication_settings' ? t('Open Communication Settings') : t('Open mail settings')}
                </Link>
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </li>
  );
}

function Stat({ label, value, icon, tone, active, onClick }: { label: string; value: number; icon: ReactNode; tone: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn('flex items-center gap-3 rounded-xl border bg-surface/80 p-3 text-start transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', active ? 'border-primary ring-1 ring-primary' : 'border-border')}
    >
      <span className={cn('flex size-9 items-center justify-center rounded-lg', tone)}>{icon}</span>
      <span>
        <span className="block text-2xl font-semibold leading-none tabular">{value}</span>
        <span className="text-xs text-muted-foreground">{label}</span>
      </span>
    </button>
  );
}

/**
 * Your connections (ADR 0110): one list of everything the organisation has connected, wherever it was set up, with
 * what was entered (secrets hidden), whether it works and when it was last checked. Managing or adding opens a panel
 * on this page; nothing jumps to another tab. Super Workspace only; other workspaces see a short note.
 */
export function IntegrationsHub() {
  const t = useT();
  const canManage = useCan('integrations:manage');
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const qc = useQueryClient();
  const q = useQuery({ enabled: canManage, retry: false, queryKey: ['org-integrations', 'overview'], queryFn: () => api<ConnectionsOverview>('/org-integrations/overview') });
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const open = parseOpen(params.get('open'));
  const setOpen = (v: string | null) => router.replace(v ? `${path}?open=${encodeURIComponent(v)}` : path, { scroll: false });
  const manage = (c: ConnectionSummary) => {
    if (c.panel) setOpen(c.panel.kind === 'org' ? `org:${c.panel.id}` : c.panel.kind);
    else if (c.href) router.push(c.href);
  };

  if (!canManage || (q.error instanceof ApiError && q.error.status === 403)) {
    return (
      <Card className="flex items-start gap-3 p-4" data-hub-note>
        <PlugZap aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
        <p className="text-sm text-muted-foreground">{t('Your organisation’s Super Workspace connects and manages integrations. Ask its admin if you need one.')}</p>
      </Card>
    );
  }
  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.error) return <ErrorText error={q.error} />;

  const { connections, totals } = q.data;
  const shown = connections.filter((c) => inFilter(c.state, filter));
  const groups = GROUPS.map((g) => ({ ...g, items: shown.filter((c) => groupOf(c) === g.key) })).filter((g) => g.items.length);
  const toggleFilter = (f: Filter) => setFilter((cur) => (cur === f ? 'all' : f));

  return (
    <div className="space-y-6" data-integrations-hub>
      <div className="space-y-4 rounded-2xl border border-border bg-gradient-to-br from-primary/10 via-surface to-accent/10 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-xl space-y-1">
            <h2 className="text-lg font-semibold">{t('Your connections')}</h2>
            <p className="text-sm text-muted-foreground">{t('Everything your organisation has connected to SampForce, in one place. Open any connection to see what was entered, test it or change it. Keys and passwords stay hidden.')}</p>
          </div>
          <Button onClick={() => setOpen('add')}>
            <Plus aria-hidden className="size-4" /> {t('Add a connection')}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="group" aria-label={t('Show')}>
          <Stat label={t('Connections')} value={totals.all} icon={<Plug aria-hidden className="size-4" />} tone="bg-primary/15 text-primary" active={filter === 'all'} onClick={() => setFilter('all')} />
          <Stat label={t('Working')} value={totals.working} icon={<CheckCircle2 aria-hidden className="size-4" />} tone="bg-success/15 text-success" active={filter === 'working'} onClick={() => toggleFilter('working')} />
          <Stat label={t('Not tested yet')} value={totals.untested} icon={<CircleDashed aria-hidden className="size-4" />} tone="bg-warning/15 text-warning" active={filter === 'untested'} onClick={() => toggleFilter('untested')} />
          <Stat label={t('Needs attention')} value={totals.attention} icon={<AlertTriangle aria-hidden className="size-4" />} tone="bg-critical/15 text-critical" active={filter === 'attention'} onClick={() => toggleFilter('attention')} />
        </div>
      </div>

      {connections.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-10 text-center" data-empty>
          <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <PlugZap aria-hidden className="size-7" />
          </span>
          <h3 className="text-base font-semibold">{t('Nothing connected yet')}</h3>
          <p className="max-w-md text-sm text-muted-foreground">{t('Start with SampBidx, SampConnect or your email accounts. Each takes a minute: enter the details, test, done.')}</p>
          <Button onClick={() => setOpen('add')}>
            <Plus aria-hidden className="size-4" /> {t('Add a connection')}
          </Button>
        </Card>
      ) : (
        <>
          <div className="hidden sm:block">
            <ConnectionMap rows={connections} onOpen={(c) => (c.panel || c.href ? manage(c) : setExpanded(c.id))} />
          </div>
          {groups.length === 0 ? (
            <Card className="p-5 text-sm text-muted-foreground">{t('No connection matches this filter.')}</Card>
          ) : (
            <div className="space-y-4" aria-label={t('Your connections')} role="region">
              {groups.map((g) => (
                <Card key={g.key} className="overflow-hidden" data-group={g.key}>
                  <h3 className="flex items-center gap-2 border-b border-border bg-muted/30 px-4 py-2.5 text-sm font-semibold">
                    <g.icon aria-hidden className="size-4 text-primary" /> {t.maybe(g.label)} <Badge>{g.items.length}</Badge>
                  </h3>
                  <ul className="divide-y divide-border" aria-label={t.maybe(g.label)}>
                    {g.items.map((c) => (
                      <ConnectionItem key={c.id} c={c} expanded={expanded === c.id} onToggle={() => setExpanded((cur) => (cur === c.id ? null : c.id))} onManage={() => manage(c)} />
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
          )}
        </>
      )}
      <ManagePanel
        open={open}
        onClose={() => {
          // Whatever was changed in the panel (each screen saves on its own) shows in the list straight away.
          void qc.invalidateQueries({ queryKey: ['org-integrations', 'overview'] });
          setOpen(null);
        }}
        onPick={(v) => setOpen(v)}
      />
    </div>
  );
}
