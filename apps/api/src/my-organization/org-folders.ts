import type { TenantTx } from '@dealflow/database';
import {
  ORG_DOCUMENT_CATEGORIES,
  ORG_DOCUMENT_CATEGORY_LABELS,
  ORG_FOLDER_ICONS,
  type OrgDocumentVisibility,
  type OrgFolder,
  type OrgFolderIcon,
} from '@dealflow/types';

/*
 * The document library's folders (ADR 0152): the built-in categories of ADR 0100 with the organisation's settings for
 * them, and the organisation's own folders, as one tree. Loaded once per request (a few hundred small rows at most)
 * and used for labels, paths, who may see what and which folders clients see.
 */

export interface FolderNode {
  key: string;
  id: string | null;
  label: string;
  description: string | null;
  icon: OrgFolderIcon | null;
  parentKey: string | null;
  builtin: boolean;
  byCountry: boolean;
  countries: string[];
  visibility: OrgDocumentVisibility;
  clientVisible: boolean;
  hidden: boolean;
  sortOrder: number;
}

const RANK: Record<OrgDocumentVisibility, number> = { ALL: 0, MANAGERS: 1, SUPER: 2 };
const BUILTIN = new Set<string>(ORG_DOCUMENT_CATEGORIES);
export const isBuiltinKey = (key: string) => BUILTIN.has(key);
/** Custom folders without an order of their own come after the built-in ones, by name. */
const CUSTOM_DEFAULT_ORDER = 1000;

const vis = (v: string | null | undefined): OrgDocumentVisibility => (v === 'MANAGERS' || v === 'SUPER' ? v : 'ALL');
const icon = (v: string | null | undefined): OrgFolderIcon | null => ((ORG_FOLDER_ICONS as readonly string[]).includes(v ?? '') ? (v as OrgFolderIcon) : null);

export class FolderTree {
  readonly nodes = new Map<string, FolderNode>();
  private readonly kids = new Map<string | null, FolderNode[]>();

  constructor(nodes: FolderNode[]) {
    for (const n of nodes) this.nodes.set(n.key, n);
    // A folder whose parent is gone (or would make a loop) is shown at the top rather than lost.
    for (const n of nodes) {
      if (n.parentKey && (!this.nodes.has(n.parentKey) || this.loops(n))) n.parentKey = null;
      if (n.builtin) n.parentKey = null;
    }
    for (const n of nodes) {
      const list = this.kids.get(n.parentKey) ?? [];
      list.push(n);
      this.kids.set(n.parentKey, list);
    }
    for (const list of this.kids.values()) list.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
  }

  private loops(n: FolderNode): boolean {
    const seen = new Set<string>([n.key]);
    let p = n.parentKey;
    while (p) {
      if (seen.has(p)) return true;
      seen.add(p);
      p = this.nodes.get(p)?.parentKey ?? null;
    }
    return false;
  }

  get(key: string | null | undefined): FolderNode | undefined {
    return key ? this.nodes.get(key) : undefined;
  }

  children(parentKey: string | null): FolderNode[] {
    return this.kids.get(parentKey) ?? [];
  }

  /** From the top folder down to `key`. */
  path(key: string): FolderNode[] {
    const out: FolderNode[] = [];
    let n = this.nodes.get(key);
    while (n) {
      out.unshift(n);
      n = n.parentKey ? this.nodes.get(n.parentKey) : undefined;
    }
    return out;
  }

  depth(key: string): number {
    return this.path(key).length;
  }

  /** `key` and every folder inside it. */
  subtree(key: string): string[] {
    const out = [key];
    for (let i = 0; i < out.length; i++) for (const c of this.children(out[i]!)) out.push(c.key);
    return out;
  }

  /** How many levels the subtree under `key` has, counting `key` itself. */
  height(key: string): number {
    const kids = this.children(key);
    return 1 + (kids.length ? Math.max(...kids.map((c) => this.height(c.key))) : 0);
  }

  /** The strictest audience along the folder's path: a folder for managers keeps everything inside it for managers. */
  visibility(key: string): OrgDocumentVisibility {
    return this.path(key).reduce<OrgDocumentVisibility>((acc, n) => (RANK[n.visibility] > RANK[acc] ? n.visibility : acc), 'ALL');
  }

  /** Clients see a folder when it and every folder above it are for every workspace and shown to clients. */
  forClients(key: string): boolean {
    return this.path(key).every((n) => n.clientVisible && !n.hidden && n.visibility === 'ALL');
  }

  /** Every workspace that may see the folder. */
  visibleTo(key: string, audiences: OrgDocumentVisibility[]): boolean {
    const n = this.nodes.get(key);
    if (!n) return false;
    return audiences.includes(this.visibility(key));
  }

  /** The folder a stored category key resolves to: unknown and hidden ones land in Additional documents. */
  resolve(key: string): string {
    const n = this.nodes.get(key);
    if (!n || n.hidden) return 'other';
    return key;
  }

  labels(key: string): string[] {
    return this.path(this.resolve(key)).map((n) => n.label);
  }

  /** Top folders first, each followed by what is inside it. */
  ordered(): FolderNode[] {
    const out: FolderNode[] = [];
    const walk = (parent: string | null) => {
      for (const n of this.children(parent)) {
        out.push(n);
        walk(n.key);
      }
    };
    walk(null);
    return out;
  }

  toRows(counts: Map<string, number>, opts: { includeHidden: boolean; audiences: OrgDocumentVisibility[] }): OrgFolder[] {
    const rows: OrgFolder[] = [];
    for (const n of this.ordered()) {
      if (n.hidden && !opts.includeHidden) continue;
      if (!this.visibleTo(n.key, opts.audiences)) continue;
      const path = this.path(n.key);
      // A folder inside a hidden built-in one is not reachable; it shows only to editors, like its parent.
      if (!opts.includeHidden && path.some((p) => p.hidden)) continue;
      const sub = this.subtree(n.key);
      rows.push({
        key: n.key,
        id: n.id,
        label: n.label,
        description: n.description,
        icon: n.icon,
        parentKey: n.parentKey,
        builtin: n.builtin,
        custom: !n.builtin,
        byCountry: n.byCountry,
        countries: n.countries,
        visibility: n.visibility,
        clientVisible: n.clientVisible,
        hidden: n.hidden,
        sortOrder: n.sortOrder,
        depth: path.length,
        path: path.map((p) => p.label),
        documents: counts.get(n.key) ?? 0,
        totalDocuments: sub.reduce((sum, k) => sum + (counts.get(k) ?? 0), 0),
        children: this.children(n.key).filter((c) => opts.includeHidden || !c.hidden).length,
      });
    }
    return rows;
  }
}

type CategoryRow = Awaited<ReturnType<TenantTx['orgDocumentCategory']['findMany']>>[number];

export function folderTreeOf(rows: CategoryRow[]): FolderTree {
  const settings = new Map(rows.filter((r) => r.builtinKey).map((r) => [r.builtinKey!, r]));
  const nodes: FolderNode[] = ORG_DOCUMENT_CATEGORIES.map((key, i) => {
    const s = settings.get(key);
    return {
      key,
      id: null,
      label: s?.label || ORG_DOCUMENT_CATEGORY_LABELS[key],
      description: s?.description ?? null,
      icon: icon(s?.icon),
      parentKey: null,
      builtin: true,
      byCountry: !!s?.byCountry,
      countries: s?.countries ?? [],
      visibility: vis(s?.visibility),
      clientVisible: s?.clientVisible !== false,
      // Additional documents is where everything lands; it cannot be hidden.
      hidden: key !== 'other' && !!s?.hidden,
      sortOrder: s?.sortOrder ?? i,
    };
  });
  for (const r of rows) {
    if (r.builtinKey) continue;
    nodes.push({
      key: `custom:${r.id}`,
      id: r.id,
      label: r.label,
      description: r.description ?? null,
      icon: icon(r.icon),
      parentKey: r.parentKey ?? null,
      builtin: false,
      byCountry: !!r.byCountry,
      countries: r.countries ?? [],
      visibility: vis(r.visibility),
      clientVisible: r.clientVisible !== false,
      hidden: false,
      sortOrder: r.sortOrder ?? CUSTOM_DEFAULT_ORDER,
    });
  }
  return new FolderTree(nodes);
}

export async function loadFolders(tx: TenantTx, tenantId: string): Promise<FolderTree> {
  return folderTreeOf(await tx.orgDocumentCategory.findMany({ where: { tenantId }, take: 5000 }));
}

/** The unique key of a folder's name among its siblings (see OrgDocumentCategory.labelKey). */
export function folderLabelKey(label: string, parentKey: string | null): string {
  const name = label.trim().toLowerCase().replace(/\s+/g, ' ');
  return parentKey ? `${parentKey}>${name}` : name;
}
