'use client';

import type { CompanyRow } from '@dealflow/types';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dealflow/ui';
import { ExternalLink, Linkedin } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { useT } from '@/lib/i18n';

/** "https://www.linkedin.com/company/acme/about/" → its People tab; no page saved → a LinkedIn people search for the name. */
export function linkedinPeopleUrl(company: Pick<CompanyRow, 'name' | 'linkedinUrls'> & { linkedinUrl?: string | null }): { url: string; page: boolean } {
  const links = [company.linkedinUrl, ...(company.linkedinUrls ?? []).map((l) => l.value)].filter((v): v is string => !!v);
  for (const l of links) {
    const m = /linkedin\.com\/(company|school|showcase)\/([^/?#\s]+)/i.exec(l);
    if (m) return { url: `https://www.linkedin.com/${m[1]!.toLowerCase()}/${m[2]}/people/`, page: true };
  }
  return { url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(company.name)}`, page: false };
}

/**
 * "Add from LinkedIn" on a company's Employees / POCs (ADR 0120). SampForce itself never reads LinkedIn: this opens the
 * company's People tab in a new browser tab, where the SampForce browser extension lists the people on the page and
 * adds the ones the person ticks to this company.
 */
export function AddFromLinkedinButton({ company }: { company: CompanyRow }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const target = linkedinPeopleUrl(company);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Linkedin aria-hidden /> {t('Add from LinkedIn')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg p-6">
          <DialogTitle className="text-lg font-semibold">{t('Add people from LinkedIn to {company}', { company: company.name })}</DialogTitle>
          <DialogDescription className="mb-3 text-sm text-muted-foreground">
            {t('Free and without AI. You choose each person; nobody is added unless you tick them.')}
          </DialogDescription>
          <ol className="mb-4 list-decimal space-y-2 ps-5 text-sm">
            <li>{target.page ? t('Open the company’s People tab on LinkedIn with the button below.') : t('Open a LinkedIn people search for this company with the button below. Save the company’s LinkedIn page here to open its People tab instead.')}</li>
            <li>{t('Click the SampForce icon in your browser’s toolbar. The panel lists the people on the page, with their name, designation and LinkedIn link.')}</li>
            <li>{t('Tick the people you want. Their email is built from this company’s email pattern; press Check emails to mark each one Verified, Unverified or Invalid.')}</li>
            <li>{t('Press Add to {company}. They appear here under Employees / POCs and in Contacts. Anyone already in SampForce is not added twice.', { company: company.name })}</li>
          </ol>
          <p className="mb-4 text-xs text-muted-foreground">
            {t('Not installed yet? Get the SampForce browser extension under')}{' '}
            <Link className="underline" href="/app/integrations?tab=developer">
              {t('Integrations, Browser extension')}
            </Link>
            .
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button asChild>
              <a href={target.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
                <ExternalLink aria-hidden /> {target.page ? t('Open People on LinkedIn') : t('Search LinkedIn')}
              </a>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
