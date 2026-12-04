'use client';

import { type CompanyRow, LINKEDIN_EXCLUDE_OPTIONS, LINKEDIN_ROLE_OPTIONS, LINKEDIN_TARGET_MAX, type LinkedinTargetsInput, keywordVariants, linkedinRoleSearches } from '@dealflow/types';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dealflow/ui';
import { Check, ExternalLink, Linkedin, Search, Target } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { type ComboOption, MultiCombobox } from '@/components/forms/combobox';
import { useT } from '@/lib/i18n';
import { useLinkedinTargets, useSaveLinkedinTargets } from '@/lib/linkedin-targets';

/** "https://www.linkedin.com/company/acme/about/" → its People tab; no page saved → a LinkedIn people search for the name. */
export function linkedinPeopleUrl(company: Pick<CompanyRow, 'name' | 'linkedinUrls'> & { linkedinUrl?: string | null }): { url: string; page: boolean } {
  const page = companyLinkedinPage(company);
  if (page) return { url: `${page}/people/`, page: true };
  return { url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(company.name)}`, page: false };
}

/** The company's saved LinkedIn page, as https://www.linkedin.com/company/<slug>. */
function companyLinkedinPage(company: Pick<CompanyRow, 'linkedinUrls'> & { linkedinUrl?: string | null }): string | null {
  const links = [company.linkedinUrl, ...(company.linkedinUrls ?? []).map((l) => l.value)].filter((v): v is string => !!v);
  for (const l of links) {
    const m = /linkedin\.com\/(company|school|showcase)\/([^/?#\s]+)/i.exec(l);
    if (m) return `https://www.linkedin.com/${m[1]!.toLowerCase()}/${m[2]}`;
  }
  return null;
}

const EMPTY: LinkedinTargetsInput = { keywords: [], excludes: [], options: [], autoAdd: false };

/**
 * "Add from LinkedIn" on a company's Employees / POCs (ADR 0120, 0121). The person chooses the kinds of people they
 * want (target roles); the SampForce browser extension then picks only those people from the LinkedIn page they
 * open and adds them to this company. SampForce itself never reads LinkedIn: the searches below open in the
 * person's own browser.
 */
export function AddFromLinkedinButton({ company }: { company: CompanyRow }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const target = linkedinPeopleUrl(company);
  const saved = useLinkedinTargets(open);
  const save = useSaveLinkedinTargets();
  const [form, setForm] = React.useState<LinkedinTargetsInput>(EMPTY);
  const [done, setDone] = React.useState(false);

  React.useEffect(() => {
    if (saved.data) setForm({ keywords: saved.data.keywords, excludes: saved.data.excludes, options: saved.data.options, autoAdd: saved.data.autoAdd });
  }, [saved.data]);

  const own = saved.data?.options ?? [];
  const opts = (ready: readonly string[]): ComboOption[] => [...new Set([...ready, ...own])].map((v) => ({ value: v, label: v, keywords: keywordVariants(v).join(' ') }));
  const dirty = !!saved.data && JSON.stringify([form.keywords, form.excludes, form.autoAdd]) !== JSON.stringify([saved.data.keywords, saved.data.excludes, saved.data.autoAdd]);
  // Searches follow what is saved, so the extension and LinkedIn agree.
  const searches = linkedinRoleSearches({ name: company.name, linkedinUrl: companyLinkedinPage(company) }, saved.data ?? EMPTY);
  const hasRoles = (saved.data?.keywords.length ?? 0) > 0;

  const submit = () => {
    setDone(false);
    save.mutate(form, { onSuccess: () => setDone(true) });
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Linkedin aria-hidden /> {t('Add from LinkedIn')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[4dvh] flex max-h-[92dvh] w-[min(42rem,calc(100vw-1.5rem))] max-w-none flex-col overflow-hidden p-0">
          <div className="border-b border-border px-5 pb-3 pt-5 pe-12">
            <DialogTitle className="text-lg font-semibold">{t('Add people from LinkedIn to {company}', { company: company.name })}</DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">
              {t('Free and without AI. Choose the kinds of people you want; everyone else on LinkedIn is skipped.')}
            </DialogDescription>
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            <section aria-labelledby="li-roles-h" className="space-y-3">
              <h3 id="li-roles-h" className="flex items-center gap-2 text-sm font-semibold">
                <Target className="size-4 text-primary" aria-hidden /> {t('1. Target roles')}
              </h3>
              <p className="text-xs text-muted-foreground">{t('Only people whose designation or LinkedIn headline contains one of these words are picked, for example Director, Founder, Healthcare or Business Development. Your list is saved for every company and in the browser extension.')}</p>
              <div className="space-y-1">
                <label htmlFor="li-want" className="text-sm font-medium">
                  {t('People I want')}
                </label>
                <MultiCombobox id="li-want" aria-label={t('People I want')} options={opts(LINKEDIN_ROLE_OPTIONS)} value={form.keywords} onChange={(v) => setForm((f) => ({ ...f, keywords: v }))} creatable max={LINKEDIN_TARGET_MAX} maxLength={60} itemLabel={t('keyword')} placeholder={t('Choose or type a role or keyword')} disabled={saved.isLoading} />
              </div>
              <div className="space-y-1">
                <label htmlFor="li-skip" className="text-sm font-medium">
                  {t('Never add')}
                </label>
                <MultiCombobox id="li-skip" aria-label={t('Never add')} options={opts(LINKEDIN_EXCLUDE_OPTIONS)} value={form.excludes} onChange={(v) => setForm((f) => ({ ...f, excludes: v }))} creatable max={LINKEDIN_TARGET_MAX} maxLength={60} itemLabel={t('keyword')} placeholder={t('For example Accounts, Finance, IT')} disabled={saved.isLoading} />
                <p className="text-xs text-muted-foreground">{t('These win over the wanted words: a Director of Finance is skipped when Finance is here.')}</p>
              </div>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={form.autoAdd} onChange={(e) => setForm((f) => ({ ...f, autoAdd: e.target.checked }))} />
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-medium">{t('Add matching people automatically')}</span>
                  <span className="block text-xs text-muted-foreground">{t('When you open a LinkedIn page of a company that is in SampForce, the extension adds the matching people straight away, with emails built from the company’s pattern. Otherwise they are ticked for you to add with one click.')}</span>
                </span>
              </label>
              <div className="flex flex-wrap items-center justify-end gap-3">
                {done && !dirty && (
                  <span role="status" className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-300">
                    <Check className="size-4" aria-hidden /> {t('Target roles saved.')}
                  </span>
                )}
                {save.isError && <span role="alert" className="text-sm text-destructive">{save.error instanceof Error ? save.error.message : t('Could not save. Try again.')}</span>}
                <Button size="sm" onClick={submit} disabled={!dirty || save.isPending}>
                  {save.isPending ? t('Saving…') : t('Save target roles')}
                </Button>
              </div>
            </section>

            <section aria-labelledby="li-search-h" className="space-y-3">
              <h3 id="li-search-h" className="flex items-center gap-2 text-sm font-semibold">
                <Search className="size-4 text-primary" aria-hidden /> {t('2. Open LinkedIn for these people')}
              </h3>
              {hasRoles ? (
                <>
                  <p className="text-xs text-muted-foreground">{searches.peopleTab.length ? t('Each button searches the company’s People tab for one role. The last one searches all of LinkedIn for every role at once.') : t('Save the company’s LinkedIn page to search its People tab role by role. This searches all of LinkedIn for every role at once.')}</p>
                  <ul className="flex flex-wrap gap-2" aria-label={t('LinkedIn searches for your target roles')}>
                    {searches.peopleTab.map((s) => (
                      <li key={s.keyword}>
                        <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border px-3 text-xs font-medium hover:bg-muted">
                          {s.keyword} <ExternalLink className="size-3" aria-hidden />
                        </a>
                      </li>
                    ))}
                    {searches.all && (
                      <li>
                        <a href={searches.all} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 rounded-full border border-primary/50 bg-primary/10 px-3 text-xs font-semibold hover:bg-primary/15">
                          {t('All roles in one search')} <ExternalLink className="size-3" aria-hidden />
                        </a>
                      </li>
                    )}
                  </ul>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{t('Choose and save your target roles first. Without them, everyone on the page is listed for you to tick.')}</p>
              )}
              <ol className="list-decimal space-y-1.5 ps-5 text-sm">
                <li>{t('On the LinkedIn page, click the SampForce icon in your browser’s toolbar. Only the people matching your target roles are listed and ticked; the rest are skipped.')}</li>
                <li>{t('Press Add to {company}. They appear here under Employees / POCs and in Contacts, with an email built from the company’s pattern and checked by the Email Verifier. Anyone already in SampForce is not added twice.', { company: company.name })}</li>
                <li>{t('LinkedIn loads people a few at a time: scroll or go to the next page, then press Read the page again in the panel.')}</li>
              </ol>
              <p className="text-xs text-muted-foreground">
                {t('LinkedIn does not allow tools to read it in the background, so SampForce only reads the pages you open yourself.')} {t('Not installed yet? Get the SampForce browser extension under')}{' '}
                <Link className="underline" href="/app/integrations?tab=developer">
                  {t('Integrations, Browser extension')}
                </Link>
                .
              </p>
            </section>
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('Done')}
            </Button>
            <Button asChild>
              <a href={target.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden /> {target.page ? t('Open People on LinkedIn') : t('Search LinkedIn')}
              </a>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
