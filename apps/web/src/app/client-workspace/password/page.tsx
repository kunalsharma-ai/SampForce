import { AuthLanguage } from '@/components/auth-language';
import { PasswordLinkPage } from '@/components/client-workspace/portal/login';

/** A one-time password link: shows the client's password once. */
export default async function ClientPasswordLinkPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <>
      <div className="flex justify-end p-4">
        <AuthLanguage />
      </div>
      <PasswordLinkPage token={token ?? ''} />
    </>
  );
}
