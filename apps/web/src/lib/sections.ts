'use client';

import { type SectionState, sectionStateOf } from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { PutMenuLabelsInput, PutWorkspaceSectionsInput, WorkspaceSectionsResult } from '@dealflow/types';
import { api } from './api';
import { type MessageKey, useT } from './i18n';
import { type ModuleDef, moduleHref, moduleKey, MODULES } from './navigation';
import { useSession } from './session';

/*
 * Menu sections handed down (ADR 0135): what the workspaces above chose for each sidebar section of this workspace,
 * and the organisation's own names for them. The API enforces the choices; these hooks keep the menu, search,
 * shortcuts and pages in step with them.
 */

/** A module's section key: its slug, "home" for the Dashboard. */
export const sectionKey = (m: Pick<ModuleDef, 'slug'>): string => m.slug || 'home';

/** The module whose page `pathname` is (the longest matching menu entry), or null for pages outside the menu. */
export function moduleForPath(pathname: string): ModuleDef | null {
  let best: ModuleDef | null = null;
  for (const m of MODULES) {
    const href = moduleHref(m);
    if (href === '/app') continue;
    if ((pathname === href || pathname.startsWith(`${href}/`)) && (!best || href.length > moduleHref(best).length)) best = m;
  }
  return best;
}

/** The state of each section for the signed-in person's workspace. Everything is shown until the session loads. */
export function useSectionStates(): (slug: string) => SectionState {
  const { data } = useSession();
  const sections = data?.workspace?.sections;
  const features = data?.tenant.features;
  return (slug) => (sections && features ? sectionStateOf(slug, features, sections) : 'show');
}

/** A section's name in the menu: the organisation's own name for it when the Super Workspace renamed it. */
export function useModuleLabel(): (m: Pick<ModuleDef, 'slug'>) => string {
  const t = useT();
  const { data } = useSession();
  const labels = data?.tenant.menuLabels ?? {};
  return (m) => labels[sectionKey(m)] ?? t(moduleKey(m) as MessageKey);
}

/** Changes the sections of one or more workspaces with one click; the workspace tree and this session reload. */
export function useSetSections() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PutWorkspaceSectionsInput) => api<WorkspaceSectionsResult>('/workspaces/sections', { method: 'PUT', json: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workspaces'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
}

/** Renames menu sections for the organisation. */
export function useSetMenuLabels() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PutMenuLabelsInput) => api<{ menuLabels: Record<string, string>; accessStamp: string }>('/workspaces/menu-labels', { method: 'PUT', json: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workspaces'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
}
