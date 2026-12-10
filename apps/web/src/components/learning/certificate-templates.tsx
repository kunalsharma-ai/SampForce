'use client';

import {
  CERTIFICATE_AUDIENCE_LABEL,
  CERTIFICATE_AUDIENCES,
  CERTIFICATE_DESIGN_NOTE,
  CERTIFICATE_TEMPLATE_LABEL,
  CERTIFICATE_TEMPLATES,
  CERTIFICATE_TYPE_SUGGESTIONS,
  CERTIFICATE_WORDING,
  type CertificateAudience,
  type CertificateTemplate,
  type CertificateTemplateInput,
  type CertificateTemplateView,
  type LearningBrand,
  signatureImageUrl,
} from '@dealflow/types';
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label, Skeleton } from '@dealflow/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Eraser, FileText, Palette, PenLine, Plus, Save, Sparkles, Star, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { LEARNING_KEY, learningApi, templateSampleUrl, useCertificateTemplates, useLearningBrand } from '@/lib/learning';
import { EmptyState, ErrorLine } from './bits';
import { CertificateArt, type CertificateArtData } from './certificate-art';

/*
 * Certificate templates (ADR 0127): twelve designs, each made into templates with their own title, certificate type,
 * wording, issuer, signatory, drawn or uploaded signature, colours and audience (managers, executives or everyone).
 * Everything is drawn live with the organisation's logo, so what is shown is the certificate people receive.
 */

type Form = {
  name: string;
  design: CertificateTemplate;
  title: string;
  certificateType: string;
  presentedLine: string;
  bodyLine: string;
  issuerName: string;
  signatoryName: string;
  signatoryTitle: string;
  signatureId: string | null;
  ownColours: boolean;
  primaryColor: string;
  secondaryColor: string;
  awardTo: CertificateAudience;
  isDefault: boolean;
};

const blank = (design: CertificateTemplate, brand: LearningBrand | undefined): Form => ({
  name: '',
  design,
  ...CERTIFICATE_WORDING,
  issuerName: '',
  signatoryName: '',
  signatoryTitle: '',
  signatureId: null,
  ownColours: false,
  primaryColor: brand?.primary ?? '#2563eb',
  secondaryColor: brand?.secondary ?? '#7c3aed',
  awardTo: 'EVERYONE',
  isDefault: false,
});

const fromTemplate = (t: CertificateTemplateView, brand: LearningBrand | undefined): Form => ({
  name: t.name,
  design: t.design,
  title: t.title,
  certificateType: t.certificateType,
  presentedLine: t.presentedLine,
  bodyLine: t.bodyLine,
  issuerName: t.issuerName ?? '',
  signatoryName: t.signatoryName ?? '',
  signatoryTitle: t.signatoryTitle ?? '',
  signatureId: t.signatureId,
  ownColours: !!t.primaryColor,
  primaryColor: t.primaryColor ?? brand?.primary ?? '#2563eb',
  secondaryColor: t.secondaryColor ?? brand?.secondary ?? '#7c3aed',
  awardTo: t.awardTo,
  isDefault: t.isDefault,
});

/** A sample certificate showing a template's words, for previews. */
type SampleSource = Pick<Form, 'design' | 'title' | 'certificateType' | 'presentedLine' | 'bodyLine'> & {
  issuerName: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
  signatureId: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
};

export function sampleOf(
  t: SampleSource,
  organisation: string,
  who: { name: string; module: string },
): CertificateArtData {
  const now = new Date().toISOString();
  return {
    number: 'CERT-2026-00001',
    code: 'ABCD-EFGH-JKLM',
    recipientName: who.name,
    moduleTitle: who.module,
    category: null,
    score: 92,
    completedAt: now,
    issuedAt: now,
    issuerName: t.issuerName || organisation,
    signatoryName: t.signatoryName || null,
    signatoryTitle: t.signatoryTitle || null,
    revoked: false,
    template: t.design,
    title: t.title,
    certificateType: t.certificateType,
    presentedLine: t.presentedLine,
    bodyLine: t.bodyLine,
    signatureId: t.signatureId,
    primaryColor: t.primaryColor,
    secondaryColor: t.secondaryColor,
  };
}

const viewSample = (t: CertificateTemplateView, organisation: string, who: { name: string; module: string }) => sampleOf(t, organisation, who);

/** Draw with a mouse, finger or pen, or upload a photo or scan; either is saved as see-through ink. */
function SignatureField({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [mode, setMode] = useState<'view' | 'draw'>(value ? 'view' : 'draw');
  const [inked, setInked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c || mode !== 'draw') return;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    setInked(false);
  }, [mode]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvas.current!.getContext('2d')!;
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvas.current!.getContext('2d')!;
    const p = point(e);
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#13235b';
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setInked(true);
  };
  const up = () => {
    drawing.current = false;
  };
  const clear = () => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    setInked(false);
  };
  const save = async (dataUrl: string, source: 'DRAWN' | 'UPLOADED') => {
    setBusy(true);
    setError(null);
    try {
      const sig = await learningApi.uploadSignature(dataUrl, source);
      onChange(sig.id);
      setMode('view');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const upload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => void save(String(reader.result), 'UPLOADED');
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-2" data-signature-field>
      {mode === 'view' && value ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small image from our own API */}
          <img src={signatureImageUrl(value)} alt={t('Signature')} className="h-14 max-w-[16rem] object-contain" data-signature-preview />
          <div className="ms-auto flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setMode('draw')}><PenLine className="size-4" aria-hidden />{t('Change signature')}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} data-remove-signature><Trash2 className="size-4" aria-hidden />{t('Remove')}</Button>
          </div>
        </div>
      ) : (
        <>
          <canvas
            ref={canvas}
            width={900}
            height={260}
            className="h-32 w-full cursor-crosshair touch-none rounded-xl border border-dashed bg-white"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerLeave={up}
            aria-label={t('Draw your signature here')}
            data-signature-pad
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={!inked || busy} onClick={() => save(canvas.current!.toDataURL('image/png'), 'DRAWN')} data-use-signature>
              <PenLine className="size-4" aria-hidden />{t('Use this signature')}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={clear} disabled={!inked}><Eraser className="size-4" aria-hidden />{t('Clear')}</Button>
            <label className="inline-flex h-control-sm cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium hover:bg-muted">
              <Upload className="size-4" aria-hidden />{t('Upload a signature image')}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => upload(e.target.files?.[0])} data-signature-upload />
            </label>
            {value && <Button type="button" size="sm" variant="ghost" onClick={() => setMode('view')}>{t('Cancel')}</Button>}
          </div>
          <p className="text-xs text-muted-foreground">{t('Sign in the box with a mouse, finger or pen, or upload a photo of your signature on white paper. The paper is removed so only the ink shows.')}</p>
        </>
      )}
      <ErrorLine error={error} />
    </div>
  );
}

/** Making or changing a template, with the certificate drawn live beside the form. */
function TemplateEditor({ start, id, brand, onClose }: { start: Form; id: string | null; brand: LearningBrand; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const input: CertificateTemplateInput = {
      name: f.name.trim(),
      design: f.design,
      title: f.title.trim(),
      certificateType: f.certificateType.trim(),
      presentedLine: f.presentedLine.trim(),
      bodyLine: f.bodyLine.trim(),
      issuerName: f.issuerName.trim(),
      signatoryName: f.signatoryName.trim(),
      signatoryTitle: f.signatoryTitle.trim(),
      signatureId: f.signatureId,
      primaryColor: f.ownColours ? f.primaryColor : null,
      secondaryColor: f.ownColours ? f.secondaryColor : null,
      awardTo: f.awardTo,
      isDefault: f.isDefault,
    };
    try {
      if (id) await learningApi.updateTemplate(id, input);
      else await learningApi.createTemplate(input);
      await qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'certificate-templates'] });
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const sample = sampleOf({ ...f, primaryColor: f.ownColours ? f.primaryColor : null, secondaryColor: f.ownColours ? f.secondaryColor : null }, brand.name, { name: t('Alex Morgan'), module: t('Sales communication essentials') });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[3%] max-h-[94dvh] max-w-6xl overflow-y-auto p-5 sm:p-6">
        <DialogTitle className="text-lg font-semibold">{id ? t('Edit certificate template') : t('New certificate template')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('Choose a design, write what the certificate says and sign it. The preview is the certificate people receive.')}</DialogDescription>
        <form onSubmit={save} className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]" data-template-editor>
          <div className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="ct-name">{t('Template name')}</Label><Input id="ct-name" value={f.name} onChange={(e) => set('name', e.target.value)} required minLength={2} maxLength={80} placeholder={t('For example: Managers, sales excellence')} /></div>
            <div className="space-y-1.5">
              <Label>{t('Design')}</Label>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('Design')}>
                {CERTIFICATE_TEMPLATES.map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={f.design === d} onClick={() => set('design', d)} className={`overflow-hidden rounded-lg border text-start transition ${f.design === d ? 'ring-2 ring-primary' : 'hover:border-primary/50'}`} data-design-option={d}>
                    <div className="lrn-cert rounded-none shadow-none"><CertificateArt c={{ ...sample, template: d }} brand={brand} verifyUrl="https://example.test" /></div>
                    <span className="block px-1.5 py-1 text-[11px] font-medium">{t.maybe(CERTIFICATE_TEMPLATE_LABEL[d])}</span>
                  </button>
                ))}
              </div>
            </div>
            <fieldset className="space-y-3 rounded-xl border p-3">
              <legend className="px-1 text-sm font-semibold">{t('What it says')}</legend>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor="ct-title">{t('Title')}</Label><Input id="ct-title" value={f.title} onChange={(e) => set('title', e.target.value)} required minLength={2} maxLength={40} /></div>
                <div className="space-y-1.5">
                  <Label htmlFor="ct-type">{t('Certificate type')}</Label>
                  <Input id="ct-type" list="ct-types" value={f.certificateType} onChange={(e) => set('certificateType', e.target.value)} maxLength={60} />
                  <datalist id="ct-types">{CERTIFICATE_TYPE_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist>
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {CERTIFICATE_TYPE_SUGGESTIONS.slice(0, 7).map((x) => (
                  <button key={x} type="button" onClick={() => set('certificateType', x)} className={`rounded-full border px-2 py-0.5 text-xs ${f.certificateType === x ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`} data-type-chip={x}>{x}</button>
                ))}
              </div>
              <div className="space-y-1.5"><Label htmlFor="ct-presented">{t('Line above the name')}</Label><Input id="ct-presented" value={f.presentedLine} onChange={(e) => set('presentedLine', e.target.value)} maxLength={120} /></div>
              <div className="space-y-1.5"><Label htmlFor="ct-body">{t('Subject line (above the course name)')}</Label><Input id="ct-body" value={f.bodyLine} onChange={(e) => set('bodyLine', e.target.value)} maxLength={160} /></div>
            </fieldset>
            <fieldset className="space-y-3 rounded-xl border p-3">
              <legend className="px-1 text-sm font-semibold">{t('Issued and signed by')}</legend>
              <div className="space-y-1.5"><Label htmlFor="ct-issuer">{t('Issued by')}</Label><Input id="ct-issuer" value={f.issuerName} onChange={(e) => set('issuerName', e.target.value)} maxLength={120} placeholder={brand.name} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor="ct-sig">{t('Signed by')}</Label><Input id="ct-sig" value={f.signatoryName} onChange={(e) => set('signatoryName', e.target.value)} maxLength={120} placeholder={t('Your name')} /></div>
                <div className="space-y-1.5"><Label htmlFor="ct-sigt">{t('Their title')}</Label><Input id="ct-sigt" value={f.signatoryTitle} onChange={(e) => set('signatoryTitle', e.target.value)} maxLength={120} placeholder={t('For example: Founder & CEO')} /></div>
              </div>
              <div className="space-y-1.5"><Label>{t('Signature')}</Label><SignatureField value={f.signatureId} onChange={(v) => set('signatureId', v)} /></div>
            </fieldset>
            <fieldset className="space-y-3 rounded-xl border p-3">
              <legend className="px-1 text-sm font-semibold">{t('Colours and who gets it')}</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={f.ownColours} onChange={(e) => set('ownColours', e.target.checked)} className="mt-0.5 size-4" data-own-colours />
                <span>{t('Use its own colours')}<span className="block text-xs text-muted-foreground">{t('Off: your brand colours from My Organization.')}</span></span>
              </label>
              {f.ownColours && (
                <div className="flex gap-3">
                  <label className="flex items-center gap-2 text-sm"><input type="color" value={f.primaryColor} onChange={(e) => set('primaryColor', e.target.value)} className="h-9 w-12 rounded border" aria-label={t('Main colour')} />{t('Main colour')}</label>
                  <label className="flex items-center gap-2 text-sm"><input type="color" value={f.secondaryColor} onChange={(e) => set('secondaryColor', e.target.value)} className="h-9 w-12 rounded border" aria-label={t('Second colour')} />{t('Second colour')}</label>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="ct-aud">{t('For')}</Label>
                <select id="ct-aud" value={f.awardTo} onChange={(e) => set('awardTo', e.target.value as CertificateAudience)} className="h-10 w-full rounded-md border bg-surface px-2 text-sm">
                  {CERTIFICATE_AUDIENCES.map((a) => <option key={a} value={a}>{t.maybe(CERTIFICATE_AUDIENCE_LABEL[a])}</option>)}
                </select>
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={f.isDefault} onChange={(e) => set('isDefault', e.target.checked)} className="mt-0.5 size-4" data-template-default />
                <span>{t('Give it automatically')}<span className="block text-xs text-muted-foreground">{t('The default for these people: used when a course does not name its own template.')}</span></span>
              </label>
            </fieldset>
          </div>
          <div className="space-y-3 lg:sticky lg:top-0 lg:self-start">
            <div className="lrn-cert overflow-hidden rounded-xl shadow-lg" data-template-preview>
              <CertificateArt c={sample} brand={brand} verifyUrl="https://example.test" />
            </div>
            <p className="text-xs text-muted-foreground">{t('Your logo and brand come from My Organization. The QR code opens the verification page.')}</p>
            <ErrorLine error={error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>{t('Cancel')}</Button>
              <Button type="submit" disabled={busy} data-save-template><Save className="size-4" aria-hidden />{t('Save template')}</Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The template page: the organisation's templates, and the twelve designs to start a new one from. */
export function CertificateTemplatesPage() {
  const t = useT();
  const qc = useQueryClient();
  const q = useCertificateTemplates();
  const brandQ = useLearningBrand();
  const [editing, setEditing] = useState<{ start: Form; id: string | null } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const brand = brandQ.data;
  const who = { name: t('Alex Morgan'), module: t('Sales communication essentials') };

  if (q.isLoading || brandQ.isLoading) return <Skeleton className="h-96 rounded-2xl" />;
  if (q.error || !q.data || !brand) return <ErrorLine error={q.error ?? brandQ.error ?? new Error()} />;
  const v = q.data;

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'certificate-templates'] });
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="space-y-8" data-certificate-templates>
      <Link href="/app/learning/certificates" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden /> {t('Certificates')}</Link>
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t('Your certificate templates')}</h2>
            <p className="text-sm text-muted-foreground">{t('Each course gives the template it names, else the default for the person: managers, executives or everyone.')}</p>
          </div>
          {v.canEdit && <Button onClick={() => setEditing({ start: blank('CLASSIC', brand), id: null })} data-new-template><Plus className="size-4" aria-hidden />{t('New template')}</Button>}
        </div>
        <ErrorLine error={error} />
        {v.templates.length ? (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {v.templates.map((tpl) => (
              <article key={tpl.id} className="lrn-tile space-y-3" data-template-card={tpl.name}>
                <div className="lrn-cert overflow-hidden rounded-lg shadow"><CertificateArt c={viewSample(tpl, v.organisationName, who)} brand={brand} verifyUrl="https://example.test" /></div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="me-auto font-semibold">{tpl.name}</h3>
                  {tpl.isDefault && <Badge tone="success" data-default-badge><Star className="size-3" aria-hidden />{t('Default')}</Badge>}
                  <Badge tone="primary">{t.maybe(CERTIFICATE_AUDIENCE_LABEL[tpl.awardTo])}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t.maybe(CERTIFICATE_TEMPLATE_LABEL[tpl.design])} · {tpl.title} {tpl.certificateType} · {t('{n} courses', { n: tpl.modules })} · {t('{n} issued', { n: tpl.issued })}
                </p>
                <div className="flex flex-wrap gap-2">
                  {v.canEdit && <Button size="sm" variant="outline" onClick={() => setEditing({ start: fromTemplate(tpl, brand), id: tpl.id })} data-edit-template><PenLine className="size-4" aria-hidden />{t('Edit')}</Button>}
                  {v.canEdit && (
                    <Button size="sm" variant="outline" onClick={() => setEditing({ start: { ...fromTemplate(tpl, brand), name: `${tpl.name} (2)`, isDefault: false }, id: null })}>
                      <Copy className="size-4" aria-hidden />{t('Duplicate')}
                    </Button>
                  )}
                  {v.canEdit && !tpl.isDefault && <Button size="sm" variant="outline" onClick={() => act(() => learningApi.updateTemplate(tpl.id, { isDefault: true }))} data-make-default><Star className="size-4" aria-hidden />{t('Make default')}</Button>}
                  <Button size="sm" variant="ghost" asChild><a href={templateSampleUrl(tpl.id)} target="_blank" rel="noreferrer"><FileText className="size-4" aria-hidden />{t('Sample PDF')}</a></Button>
                  {v.canEdit && <Button size="sm" variant="ghost" className="ms-auto text-critical" onClick={() => act(() => learningApi.removeTemplate(tpl.id))} data-delete-template><Trash2 className="size-4" aria-hidden />{t('Delete')}</Button>}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState icon={Palette} title={t('No templates yet')} body={t('Start from one of the designs below.')} />
        )}
      </section>

      {v.canEdit && (
        <section className="space-y-4" data-design-gallery>
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Sparkles className="size-5 text-amber-500" aria-hidden />{t('Designs')}</h2>
            <p className="text-sm text-muted-foreground">{t('Twelve designs, drawn in your brand. Pick one to make a template from it.')}</p>
          </div>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {CERTIFICATE_TEMPLATES.map((d) => (
              <button key={d} type="button" onClick={() => setEditing({ start: { ...blank(d, brand), name: t.maybe(CERTIFICATE_TEMPLATE_LABEL[d]) }, id: null })} className="lrn-tile group space-y-2 text-start transition hover:-translate-y-0.5 hover:shadow-lg" data-gallery-design={d}>
                <div className="lrn-cert overflow-hidden rounded-lg shadow"><CertificateArt c={sampleOf({ ...blank(d, brand), primaryColor: null, secondaryColor: null }, brand.name, who)} brand={brand} verifyUrl="https://example.test" /></div>
                <p className="font-semibold">{t.maybe(CERTIFICATE_TEMPLATE_LABEL[d])}</p>
                <p className="text-xs text-muted-foreground">{t.maybe(CERTIFICATE_DESIGN_NOTE[d])}</p>
                <span className="inline-flex items-center gap-1 text-sm font-medium text-primary group-hover:underline"><Plus className="size-4" aria-hidden />{t('Use this design')}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {editing && <TemplateEditor key={editing.id ?? 'new'} start={editing.start} id={editing.id} brand={brand} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** A choice of template: the course's own, or the default for the person. */
export function TemplateSelect({ value, onChange, id, emptyLabel }: { value: string | null; onChange: (id: string | null) => void; id?: string; emptyLabel?: string }) {
  const t = useT();
  const q = useCertificateTemplates();
  return (
    <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className="h-10 w-full rounded-md border bg-surface px-2 text-sm" data-template-select>
      <option value="">{emptyLabel ?? t('The default for the person (manager or executive)')}</option>
      {(q.data?.templates ?? []).map((x) => (
        <option key={x.id} value={x.id}>{x.name} · {t.maybe(CERTIFICATE_TEMPLATE_LABEL[x.design])}</option>
      ))}
    </select>
  );
}
