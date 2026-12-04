import { MOBILE_MODULE_BY_KEY } from '@dealflow/types';
import { useRouter } from 'expo-router';
import { Button, Card, Row, Screen, SectionLabel } from '../../src/components/ui';
import { t, tMaybe } from '../../src/lib/i18n';
import { MODULE_ICON } from '../../src/lib/modules';
import { useController, useSignedIn } from '../../src/lib/session';

/** Everything that is not a bottom tab, then Help and the person's questions to support. No "Recent" list. */
export default function More() {
  const s = useSignedIn();
  const c = useController();
  const router = useRouter();
  // Approvals and Help have their own rows below; each shows only while the Super Workspace has the module on.
  const has = (k: string) => s.config.modules.some((m) => m.key === k);
  const rest = s.config.more.filter((k) => k !== 'approvals' && k !== 'help');
  const showProfile = !s.config.tabs.includes('profile') && !rest.includes('profile');
  return (
    <Screen>
      {rest.length > 0 || showProfile ? (
        <Card>
          {rest.map((k, i) => (
            <Row
              key={k}
              icon={MODULE_ICON[k].off}
              label={tMaybe(MOBILE_MODULE_BY_KEY[k].label)}
              onPress={() => router.push(`/${k}`)}
              last={i === rest.length - 1 && !showProfile}
            />
          ))}
          {showProfile ? (
            <Row
              icon={MODULE_ICON.profile.off}
              label={tMaybe(MOBILE_MODULE_BY_KEY.profile.label)}
              onPress={() => router.push('/profile')}
              last
            />
          ) : null}
        </Card>
      ) : null}
      {has('approvals') ? (
        <Card>
          <Row
            icon="checkmark-done-circle-outline"
            label={t('Approvals')}
            detail={t('Ask your manager, and decide what your team asks for')}
            onPress={() => router.push('/approvals')}
            last
          />
        </Card>
      ) : null}
      <Card>
        <Row icon="color-palette-outline" label={t('Appearance and security')} detail={t('Light or dark, colour theme, sounds and lock')} onPress={() => router.push('/appearance')} last />
      </Card>
      {has('help') ? <SectionLabel>{t('Help and support')}</SectionLabel> : null}
      {has('help') ? (
        <Card>
          <Row
            icon="help-circle-outline"
            label={t('Help')}
            detail={t('Answers and guides for what you can use')}
            onPress={() => router.push('/help')}
          />
          <Row
            icon="chatbox-ellipses-outline"
            label={t('Your questions')}
            detail={t('Questions you asked and their answers')}
            onPress={() => router.push('/help/tickets')}
            last
          />
        </Card>
      ) : null}
      <Button kind="danger" label={t('Sign out')} onPress={() => void c.signOut()} />
    </Screen>
  );
}
