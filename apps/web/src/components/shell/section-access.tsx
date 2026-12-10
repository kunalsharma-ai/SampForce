'use client';

import { Card, CardDescription, CardHeader, CardTitle } from '@dealflow/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, Eye } from 'lucide-react';
import { useEffect } from 'react';
import { useT } from '@/lib/i18n';
import type { ModuleDef } from '@/lib/navigation';
import { sectionKey, useModuleLabel } from '@/lib/sections';

/** Shown instead of a page whose section the workspace above removed (ADR 0135); the API refuses its data anyway. */
export function SectionNotGiven({ module }: { module: ModuleDef }) {
  const t = useT();
  const label = useModuleLabel();
  return (
    <Card className="mx-auto mt-8 max-w-lg" data-section-not-given={sectionKey(module)}>
      <CardHeader>
        <div className="mb-2 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
          <Ban className="size-5" aria-hidden />
        </div>
        <CardTitle>{t('{section} is not available in your workspace', { section: label(module) })}</CardTitle>
        <CardDescription>{t('The workspace above yours has not given this section to your workspace. Ask its administrator if you need it.')}</CardDescription>
      </CardHeader>
    </Card>
  );
}

/** Above a page whose section the workspace above locked (ADR 0135): it can be read, nothing in it changed. */
export function ViewOnlyBanner({ module }: { module: ModuleDef }) {
  const t = useT();
  const label = useModuleLabel();
  return (
    <div
      role="note"
      className="mb-4 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
      data-section-view-only={sectionKey(module)}
    >
      <Eye className="size-4 shrink-0" aria-hidden />
      {t('{section} is view only in your workspace. You can read and export it, but not add, change or delete anything.', { section: label(module) })}
    </div>
  );
}

/**
 * Without the notification bell's live connection (a workspace not given Notifications), a change of what the person
 * may use is picked up by asking again every half minute and when the tab comes back into view.
 */
export function useAccessFallback(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void qc.invalidateQueries({ queryKey: ['me'] });
    }, 30_000);
    return () => clearInterval(id);
  }, [enabled, qc]);
}
