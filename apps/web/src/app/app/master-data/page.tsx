import { redirect } from 'next/navigation';

/** Master Data opens on its lists until the intelligence dashboard (ADR 0128, part 5) takes this address. */
export default function MasterDataPage() {
  redirect('/app/master-data/manage');
}
