import { redirect } from 'next/navigation';

/** Team Management was replaced by Settings > Workspaces (ADR 0112): old links and bookmarks land there. */
export default function TeamPage() {
  redirect('/app/settings/workspaces');
}
