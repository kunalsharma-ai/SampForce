'use client';

import { CERTIFICATE_TEMPLATE_LABEL, CERTIFICATE_TEMPLATES, CERTIFICATE_TYPE_SUGGESTIONS, CERTIFICATE_WORDING, type CertificateCandidate, type CertificateEditInput, type CertificateRow, type CertificateTemplate, type LearningBrand } from '@dealflow/types';
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label, Skeleton } from '@dealflow/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Award, Copy, Download, ExternalLink, Gift, Palette, PenLine, Printer, Save, ShieldCheck, ShieldOff } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { certificatePdfUrl, LEARNING_KEY, learningApi, useCertificateCandidates, useCertificateTemplates, useLearningBrand, useManage, useMyLearning, useTeamCertificates } from '@/lib/learning';
import { dateText, EmptyState, ErrorLine, pct } from './bits';
import { CertificateArt, type CertificateArtData } from './certificate-art';
import { sampleOf, TemplateSelect } from './certificate-templates';

/** The person's certificates, and for managers the certificates of their people. */
export function CertificatesPage() {
  const t = useT();
  const params = useSearchParams();
  const mine = useMyLearning();
  const manage = useManage(!!mine.data?.canManage);
  const team = useTeamCertificates(!!mine.data?.canManage);
  const [open, setOpen] = useState<CertificateRow | null>(null);
  const [awarding, setAwarding] = useState(false);
  const all = [...(mine.data?.certificates ?? []), ...(team.data ?? [])];

  useEffect(() => {
    const id = params.get('open');
    if (id && !open) {
      const c = all.find((x) => x.id === id);
      if (c) setOpen(c);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open once when the lists arrive
  }, [params, mine.data, team.data]);

  if (mine.isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (mine.error) return <ErrorLine error={mine.error} />;
  const own = mine.data?.certificates ?? [];
  const others = (team.data ?? []).filter((c) => !own.some((o) => o.id === c.id));
  return (
    <div className="space-y-6" data-certificates>
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/app/learning" className="me-auto inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden /> {t('My learning')}</Link>
        {mine.data?.canManage && (
          <Button variant="outline" onClick={() => setAwarding(true)} data-give-certificate><Gift className="size-4" aria-hidden />{t('Give a certificate')}</Button>
        )}
        {manage.data?.canConfigure && (
          <Button asChild data-templates-link><Link href="/app/learning/certificates/templates"><Palette className="size-4" aria-hidden />{t('Certificate templates')}</Link></Button>
        )}
      </div>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('My certificates')}</h2>
        {own.length ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {own.map((c) => <CertificateTile key={c.id} c={c} onOpen={() => setOpen(c)} />)}
          </div>
        ) : (
          <EmptyState icon={Award} title={t('No certificates yet')} body={t('Pass a module that awards a certificate and it appears here, ready to download and share.')} />
        )}
      </section>
      {mine.data?.canManage && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t('My team’s certificates')}</h2>
          {team.isLoading ? (
            <Skeleton className="h-40" />
          ) : others.length ? (
            <div className="overflow-x-auto rounded-2xl border bg-surface">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="p-3 text-start">{t('Certificate')}</th>
                    <th className="p-3 text-start">{t('Person')}</th>
                    <th className="p-3 text-start">{t('Module')}</th>
                    <th className="p-3 text-end">{t('Score')}</th>
                    <th className="p-3 text-start">{t('Issued')}</th>
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {others.map((c) => (
                    <tr key={c.id}>
                      <td className="p-3 font-mono text-xs">{c.number}{c.revoked && <Badge tone="critical" className="ms-2">{t('Revoked')}</Badge>}</td>
                      <td className="p-3">{c.recipientName}</td>
                      <td className="p-3">{c.moduleTitle}</td>
                      <td className="p-3 text-end tabular-nums">{pct(c.score)}</td>
                      <td className="p-3">{dateText(c.issuedAt)}</td>
                      <td className="p-3 text-end"><Button size="sm" variant="outline" onClick={() => setOpen(c)}>{t('View')}</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('Nobody in your team has a certificate yet.')}</p>
          )}
        </section>
      )}
      {open && <CertificateDialog c={open} canRevoke={!!manage.data?.canConfigure} onClose={() => setOpen(null)} onChanged={setOpen} />}
      {awarding && <AwardDialog onClose={() => setAwarding(false)} onAwarded={(c) => { setAwarding(false); setOpen(c); }} />}
    </div>
  );
}

function CertificateTile({ c, onOpen }: { c: CertificateRow; onOpen: () => void }) {
  const t = useT();
  return (
    <button onClick={onOpen} className="lrn-card text-start" style={{ ['--lrn-accent' as string]: c.accentColor }} data-certificate={c.number}>
      <div className="lrn-cert pointer-events-none overflow-hidden border-b"><CertificateView c={c} /></div>
      <div className="space-y-1 p-4">
        <p className="line-clamp-2 font-semibold">{c.moduleTitle}</p>
        <p className="text-xs text-muted-foreground">{c.number} · {dateText(c.issuedAt)}</p>
        <div className="flex items-center justify-between pt-1">
          <span className="text-sm font-bold" style={{ color: c.accentColor }}>{pct(c.score)}</span>
          {c.revoked ? <Badge tone="critical">{t('Revoked')}</Badge> : <Badge tone="success">{t('Valid')}</Badge>}
        </div>
      </div>
    </button>
  );
}

/** The certificate as it looks on paper, in the organisation's branding: the same design as the PDF. */
export function CertificateView({ c, brand, verifyUrl }: { c: CertificateArtData; brand?: LearningBrand; verifyUrl?: string | null }) {
  const loaded = useLearningBrand(!brand);
  const b = brand ?? loaded.data;
  if (!b) return loaded.error ? <ErrorLine error={loaded.error} /> : <Skeleton className="aspect-[1.414] w-full rounded-xl" />;
  return (
    <div className="lrn-cert lrn-print" data-template={c.template}>
      <CertificateArt c={c} brand={b} verifyUrl={verifyUrl} />
    </div>
  );
}

function CertificateDialog({ c, canRevoke, onClose, onChanged }: { c: CertificateRow; canRevoke: boolean; onClose: () => void; onChanged: (c: CertificateRow) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [verifyUrl, setVerifyUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    learningApi.certificate(c.id).then((x) => setVerifyUrl(x.verifyUrl), () => setVerifyUrl(null));
  }, [c.id]);
  const copy = async () => {
    if (!verifyUrl) return;
    try {
      await navigator.clipboard.writeText(verifyUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const revoke = async () => {
    setError(null);
    try {
      const out = await learningApi.revokeCertificate(c.id, !c.revoked);
      onChanged(out);
      void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'certificates'] });
      void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'me'] });
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4%] max-h-[92dvh] max-w-3xl overflow-y-auto p-5 sm:p-6">
        <DialogTitle className="text-lg font-semibold">{c.moduleTitle}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('Certificate {number} for {name}', { number: c.number, name: c.recipientName })}</DialogDescription>
        {editing ? (
          <EditCertificate
            c={c}
            onCancel={() => setEditing(false)}
            onSaved={(out) => {
              setEditing(false);
              onChanged(out);
              void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'certificates'] });
              void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'me'] });
            }}
          />
        ) : (
          <div className="my-4"><CertificateView c={c} verifyUrl={verifyUrl} /></div>
        )}
        {!editing && <div className="flex flex-wrap gap-2">
          <Button asChild><a href={certificatePdfUrl(c.id, true)} data-download-certificate><Download className="size-4" aria-hidden />{t('Download PDF')}</a></Button>
          <Button asChild variant="outline"><a href={certificatePdfUrl(c.id)} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden />{t('Open PDF')}</a></Button>
          <Button variant="outline" onClick={() => window.print()}><Printer className="size-4" aria-hidden />{t('Print')}</Button>
          {verifyUrl && <Button variant="outline" onClick={copy}><Copy className="size-4" aria-hidden />{copied ? t('Link copied') : t('Copy verification link')}</Button>}
          {canRevoke && <Button variant="outline" onClick={() => setEditing(true)} data-edit-certificate><PenLine className="size-4" aria-hidden />{t('Edit certificate')}</Button>}
          {canRevoke && (
            <Button variant={c.revoked ? 'outline' : 'destructive'} onClick={revoke} className="ms-auto">
              {c.revoked ? <ShieldCheck className="size-4" aria-hidden /> : <ShieldOff className="size-4" aria-hidden />}
              {c.revoked ? t('Restore certificate') : t('Revoke certificate')}
            </Button>
          )}
        </div>}
        {verifyUrl && <p className="mt-2 break-all text-xs text-muted-foreground">{t('Anyone can check it at {url}', { url: verifyUrl })}</p>}
        <ErrorLine error={error} />
      </DialogContent>
    </Dialog>
  );
}

/** Changing an issued certificate: another template, or its words, design, signatory or the name on it (ADR 0127). */
function EditCertificate({ c, onCancel, onSaved }: { c: CertificateRow; onCancel: () => void; onSaved: (c: CertificateRow) => void }) {
  const t = useT();
  const templates = useCertificateTemplates();
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [f, setF] = useState({
    design: c.template,
    title: c.title ?? CERTIFICATE_WORDING.title,
    certificateType: c.certificateType ?? CERTIFICATE_WORDING.certificateType,
    presentedLine: c.presentedLine ?? CERTIFICATE_WORDING.presentedLine,
    bodyLine: c.bodyLine ?? CERTIFICATE_WORDING.bodyLine,
    recipientName: c.recipientName,
    issuerName: c.issuerName,
    signatoryName: c.signatoryName ?? '',
    signatoryTitle: c.signatoryTitle ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const tpl = templates.data?.templates.find((x) => x.id === templateId);
  // Choosing a template fills the form with its words; they can still be changed before saving.
  const pick = (id: string | null) => {
    setTemplateId(id);
    const x = templates.data?.templates.find((y) => y.id === id);
    if (x) setF((cur) => ({ ...cur, design: x.design, title: x.title, certificateType: x.certificateType, presentedLine: x.presentedLine, bodyLine: x.bodyLine, issuerName: x.issuerName || templates.data!.organisationName, signatoryName: x.signatoryName ?? '', signatoryTitle: x.signatoryTitle ?? '' }));
  };
  const preview: CertificateArtData = {
    ...c,
    ...f,
    template: f.design,
    signatoryName: f.signatoryName || null,
    signatoryTitle: f.signatoryTitle || null,
    signatureId: tpl ? tpl.signatureId : c.signatureId,
    primaryColor: tpl ? tpl.primaryColor : c.primaryColor,
    secondaryColor: tpl ? tpl.secondaryColor : c.secondaryColor,
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const input: CertificateEditInput = { ...(templateId ? { templateId } : {}), ...f, design: f.design as CertificateTemplate };
    try {
      onSaved(await learningApi.editCertificate(c.id, input));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="my-4 space-y-4" data-edit-certificate-form>
      <div className="lrn-cert overflow-hidden rounded-xl shadow"><CertificateView c={preview} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="ec-tpl">{t('Start from a template')}</Label><TemplateSelect id="ec-tpl" value={templateId} onChange={pick} emptyLabel={t('Keep this certificate’s design')} /></div>
        <div className="space-y-1.5">
          <Label htmlFor="ec-design">{t('Design')}</Label>
          <select id="ec-design" value={f.design} onChange={(e) => set('design', e.target.value as CertificateTemplate)} className="h-10 w-full rounded-md border bg-surface px-2 text-sm">
            {CERTIFICATE_TEMPLATES.map((d) => <option key={d} value={d}>{t.maybe(CERTIFICATE_TEMPLATE_LABEL[d])}</option>)}
          </select>
        </div>
        <div className="space-y-1.5"><Label htmlFor="ec-name">{t('Name on the certificate')}</Label><Input id="ec-name" value={f.recipientName} onChange={(e) => set('recipientName', e.target.value)} required minLength={2} maxLength={120} /></div>
        <div className="space-y-1.5"><Label htmlFor="ec-title">{t('Title')}</Label><Input id="ec-title" value={f.title} onChange={(e) => set('title', e.target.value)} required minLength={2} maxLength={40} /></div>
        <div className="space-y-1.5">
          <Label htmlFor="ec-type">{t('Certificate type')}</Label>
          <Input id="ec-type" list="ec-types" value={f.certificateType} onChange={(e) => set('certificateType', e.target.value)} maxLength={60} />
          <datalist id="ec-types">{CERTIFICATE_TYPE_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist>
        </div>
        <div className="space-y-1.5"><Label htmlFor="ec-presented">{t('Line above the name')}</Label><Input id="ec-presented" value={f.presentedLine} onChange={(e) => set('presentedLine', e.target.value)} maxLength={120} /></div>
        <div className="space-y-1.5"><Label htmlFor="ec-body">{t('Subject line (above the course name)')}</Label><Input id="ec-body" value={f.bodyLine} onChange={(e) => set('bodyLine', e.target.value)} maxLength={160} /></div>
        <div className="space-y-1.5"><Label htmlFor="ec-issuer">{t('Issued by')}</Label><Input id="ec-issuer" value={f.issuerName} onChange={(e) => set('issuerName', e.target.value)} required minLength={2} maxLength={120} /></div>
        <div className="space-y-1.5"><Label htmlFor="ec-sig">{t('Signed by')}</Label><Input id="ec-sig" value={f.signatoryName} onChange={(e) => set('signatoryName', e.target.value)} maxLength={120} /></div>
        <div className="space-y-1.5"><Label htmlFor="ec-sigt">{t('Their title')}</Label><Input id="ec-sigt" value={f.signatoryTitle} onChange={(e) => set('signatoryTitle', e.target.value)} maxLength={120} /></div>
      </div>
      <p className="text-xs text-muted-foreground">{t('The certificate number and verification code stay the same. The change is kept in the audit log.')}</p>
      <ErrorLine error={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>{t('Cancel')}</Button>
        <Button type="submit" disabled={busy} data-save-certificate><Save className="size-4" aria-hidden />{t('Save certificate')}</Button>
      </div>
    </form>
  );
}

/** Giving a certificate by hand to a manager or executive who passed a course (ADR 0127). */
function AwardDialog({ onClose, onAwarded }: { onClose: () => void; onAwarded: (c: CertificateRow) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const candidates = useCertificateCandidates();
  const templates = useCertificateTemplates();
  const brand = useLearningBrand();
  const [chosen, setChosen] = useState<CertificateCandidate | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const needle = search.trim().toLowerCase();
  const rows = (candidates.data ?? []).filter((x) => !needle || `${x.name} ${x.moduleTitle} ${x.workspace}`.toLowerCase().includes(needle));
  const tpl = templates.data?.templates.find((x) => x.id === templateId) ?? templates.data?.templates.find((x) => x.isDefault && x.awardTo === (chosen?.level === 'MANAGER' ? 'MANAGERS' : chosen?.level === 'EXECUTIVE' ? 'EXECUTIVES' : 'EVERYONE')) ?? templates.data?.templates.find((x) => x.isDefault && x.awardTo === 'EVERYONE');
  const give = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const out = await learningApi.awardCertificate(chosen.assignmentId, templateId);
      void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'certificates'] });
      void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'me'] });
      onAwarded(out);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4%] max-h-[92dvh] max-w-4xl overflow-y-auto p-5 sm:p-6" data-award-dialog>
        <DialogTitle className="text-lg font-semibold">{t('Give a certificate')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('Managers and executives who passed a course and have no certificate for it yet. Choose a person and a template.')}</DialogDescription>
        <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className="space-y-2">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search people or courses')} aria-label={t('Search people or courses')} />
            {candidates.isLoading ? (
              <Skeleton className="h-40" />
            ) : rows.length ? (
              <ul className="max-h-80 space-y-1.5 overflow-y-auto">
                {rows.map((x) => (
                  <li key={x.assignmentId}>
                    <button type="button" onClick={() => setChosen(x)} className={`w-full rounded-lg border p-2.5 text-start text-sm ${chosen?.assignmentId === x.assignmentId ? 'border-primary bg-primary/5' : 'hover:bg-muted'}`} data-candidate={x.name}>
                      <span className="flex items-center gap-2"><span className="font-medium">{x.name}</span><Badge tone={x.level === 'MANAGER' ? 'accent' : 'neutral'}>{x.level === 'MANAGER' ? t('Manager') : x.level === 'EXECUTIVE' ? t('Executive') : t('Super Workspace')}</Badge><span className="ms-auto tabular-nums text-xs">{pct(x.score)}</span></span>
                      <span className="block text-xs text-muted-foreground">{x.moduleTitle} · {dateText(x.completedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t('Everyone who passed a course already has a certificate for it.')}</p>
            )}
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="aw-tpl">{t('Template')}</Label><TemplateSelect id="aw-tpl" value={templateId} onChange={setTemplateId} /></div>
            {brand.data && (
              <div className="lrn-cert overflow-hidden rounded-xl shadow">
                <CertificateArt
                  c={{ ...sampleOf(tpl ?? { design: 'CLASSIC', ...CERTIFICATE_WORDING, issuerName: '', signatoryName: '', signatoryTitle: '', signatureId: null, primaryColor: null, secondaryColor: null }, templates.data?.organisationName ?? brand.data.name, { name: chosen?.name ?? t('Alex Morgan'), module: chosen?.moduleTitle ?? t('Sales communication essentials') }), score: chosen?.score ?? 92 }}
                  brand={brand.data}
                  verifyUrl="https://example.test"
                />
              </div>
            )}
            <ErrorLine error={error} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>{t('Cancel')}</Button>
              <Button onClick={give} disabled={!chosen || busy} data-award><Award className="size-4" aria-hidden />{t('Give certificate')}</Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
