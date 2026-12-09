import Ionicons from '@expo/vector-icons/Ionicons';
import type { EmailLookupResult, EmailStatusInfo } from '@dealflow/types';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../lib/i18n';
import { useController, useTheme } from '../lib/session';
import { Chip } from './ui';

type IconName = keyof typeof Ionicons.glyphMap;
type Tone = 'success' | 'info' | 'warning' | 'danger' | 'achievement' | 'primary';

/** The web's email states (ADR 0125), with the same names and meaning, as phone chips. */
const LOOK: Record<string, { label: string; hint: string | null; icon: IconName; tone: Tone }> = {
  valid: { label: 'Valid', hint: 'Safe to email: the mailbox exists.', icon: 'checkmark-circle', tone: 'success' },
  invalid: { label: 'Invalid', hint: 'Do not email: this address cannot receive email.', icon: 'close-circle', tone: 'danger' },
  bounced: { label: 'Bounced', hint: 'Do not email: an email to this address came back.', icon: 'return-down-back', tone: 'danger' },
  catch_all: { label: 'Accepts all', hint: 'The company accepts every address, so this one cannot be confirmed. Email with care.', icon: 'file-tray-full', tone: 'info' },
  domain_ok: { label: 'Domain OK', hint: 'The company domain is real and receives email. The mailbox itself could not be checked from your server.', icon: 'globe', tone: 'primary' },
  risky: { label: 'Risky', hint: 'Email with care: this address may not reach a person.', icon: 'warning', tone: 'warning' },
  needs_verification: { label: 'Check before emailing', hint: null, icon: 'shield', tone: 'warning' },
  unknown: { label: 'Unknown', hint: 'The mail server would not say. Email with care.', icon: 'help-circle', tone: 'primary' },
  queued: { label: 'Checking…', hint: 'Checking now. This takes a few seconds.', icon: 'sync', tone: 'achievement' },
  unchecked: { label: 'Not checked', hint: null, icon: 'ellipse-outline', tone: 'primary' },
};

const DOMAIN_ONLY = new Set(['smtp_blocked', 'smtp_unreachable', 'smtp_off']);

export function emailStateOf(s: Pick<EmailStatusInfo, 'status' | 'queued' | 'reason'> | null | undefined): string {
  if (s?.queued) return 'queued';
  if (s?.status === 'unknown' && s.reason && DOMAIN_ONLY.has(s.reason)) return 'domain_ok';
  return s?.status ?? 'unchecked';
}

/** An address's Email Verifier status on the phone; re-read every 2 s while it is being checked. */
export function EmailBadge({ email }: { email: string }) {
  const c = useController();
  const th = useTheme();
  const [info, setInfo] = useState<EmailStatusInfo | null>(null);
  useEffect(() => {
    let alive = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const key = email.trim().toLowerCase();
    const read = async () => {
      try {
        const r = await c.api.post<EmailLookupResult>('/mobile/records/email-status', { emails: [key] });
        if (!alive) return;
        const next = r[key] ?? null;
        setInfo(next);
        if (next?.queued && ++tries < 30) timer = setTimeout(() => void read(), 2000);
      } catch {
        // No badge when the status cannot be read (no permission, offline); the address still shows.
      }
    };
    void read();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [c, email]);
  if (!info) return null;
  const look = LOOK[emailStateOf(info)] ?? LOOK.unchecked!;
  return (
    <View accessibilityLabel={t('Email status: {status}', { status: t(look.label) })} style={{ gap: 4 }}>
      <Chip label={t(look.label)} icon={look.icon} tone={look.tone} />
      {look.hint ? <Text style={{ color: th.muted, fontSize: 12.5 }}>{t(look.hint)}</Text> : null}
    </View>
  );
}
