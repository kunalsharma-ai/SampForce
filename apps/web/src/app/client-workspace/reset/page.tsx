import { AuthLanguage } from '@/components/auth-language';
import { ResetPasswordPage } from '@/components/client-workspace/portal/login';

/** The emailed reset link: the client chooses a new password. */
export default async function ClientResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <>
      <div className="flex justify-end p-4">
        <AuthLanguage />
      </div>
      <ResetPasswordPage token={token ?? ''} />
    </>
  );
}
