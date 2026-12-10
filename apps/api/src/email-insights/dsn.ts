/**
 * Reads delivery status notifications (bounce messages) that arrive in the sender's mailbox (ADR 0115). Works on the
 * plain text that mailbox sync keeps, which holds the human-readable part and, for most servers, the
 * machine-readable `Action:` / `Status:` / `Diagnostic-Code:` lines (RFC 3464).
 */

export type DsnKind = 'delivered' | 'delayed' | 'soft_bounce' | 'hard_bounce' | 'rejected';

export interface DsnResult {
  kind: DsnKind;
  /** Recipients the report is about, lower case. Empty when none could be read. */
  recipients: string[];
  /** Enhanced status code such as 5.1.1, or the basic SMTP code. */
  code: string | null;
  /** The receiving server's words, shortened. */
  reason: string | null;
  /** The Message-ID of the email the report is about, without angle brackets, when the report quotes it. */
  originalMessageId: string | null;
}

const FROM = /(mailer-daemon|postmaster|mail delivery (sub)?system|microsoftexchange)/i;
const SUBJECT =
  /(undeliver|delivery status notification|delivery has failed|failure notice|returned mail|mail delivery failed|delivery failure|could not be delivered|delivery delayed|delayed mail|warning: message|message not delivered|delivered:|relayed:|delivery notification)/i;

/** Whether a message looks like a delivery report at all. */
export function looksLikeDsn(from: string, subject: string): boolean {
  return FROM.test(from) || SUBJECT.test(subject);
}

const POLICY = /(spam|blocked|block ?list|blacklist|policy|reputation|rejected|refused|denied|not authori[sz]ed|dmarc|spf|dkim|5\.7\.\d+)/i;
const MISSING = /(does ?n[o']t exist|no such user|user unknown|unknown user|recipient not found|address rejected|mailbox unavailable|invalid recipient|no mailbox|not found|address not found|account (has been )?disabled|inactive|5\.1\.[0-9]+|5\.4\.[14])/i;
const TEMPORARY = /(mailbox (is )?full|quota|over quota|insufficient storage|try again later|temporar|delayed|deferred|greylist|4\.\d+\.\d+|5\.2\.2)/i;

export function parseDsn(text: string, subject = ''): DsnResult {
  const body = text.slice(0, 50_000);
  const recipients = new Set<string>();
  for (const m of body.matchAll(/(?:Final|Original)-Recipient:\s*(?:rfc822;)?\s*<?([^\s<>;]+@[^\s<>;]+)>?/gi)) recipients.add(m[1]!.toLowerCase());
  if (!recipients.size) {
    // Human-readable reports name the address in the text ("Your message to x@y.com couldn't be delivered").
    for (const m of body.matchAll(/<?([A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>?/g)) {
      const a = m[1]!.toLowerCase();
      if (!/mailer-daemon|postmaster|no-?reply/.test(a)) recipients.add(a);
    }
  }
  const action = /^\s*Action:\s*([a-z]+)/im.exec(body)?.[1]?.toLowerCase() ?? null;
  const status = /^\s*Status:\s*([245]\.\d{1,3}\.\d{1,3})/im.exec(body)?.[1] ?? /\b([245]\.\d{1,3}\.\d{1,3})\b/.exec(body)?.[1] ?? null;
  const basic = /\b([45]\d\d)[ -](?:[45]\.\d{1,3}\.\d{1,3})?/.exec(body)?.[1] ?? null;
  const diagnostic = /^\s*Diagnostic-Code:\s*(?:smtp;\s*)?(.+(?:\n[ \t]+.+)*)/im.exec(body)?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
  const original = /^\s*Message-ID:\s*<([^>\s]+)>/im.exec(body)?.[1] ?? null;
  const reason = (diagnostic ?? firstSentence(body))?.slice(0, 500) ?? null;
  const code = status ?? basic;

  let kind: DsnKind;
  if (action === 'delivered' || action === 'relayed' || action === 'expanded' || /^(delivered|relayed):/i.test(subject)) kind = 'delivered';
  else if (action === 'delayed' || /delay/i.test(subject)) kind = 'delayed';
  else if (code?.startsWith('4') || (!code && TEMPORARY.test(`${reason ?? ''} ${subject}`))) kind = 'soft_bounce';
  else if (code === '5.2.2' || (code === null && TEMPORARY.test(reason ?? ''))) kind = 'soft_bounce';
  else if (code?.startsWith('5.7') || (!MISSING.test(reason ?? '') && POLICY.test(reason ?? ''))) kind = 'rejected';
  else kind = 'hard_bounce';

  return { kind, recipients: [...recipients].slice(0, 20), code, reason, originalMessageId: original };
}

function firstSentence(body: string): string | null {
  const line = body
    .split(/\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 20 && /(deliver|recipient|address|mailbox|reject|fail|block|spam)/i.test(l));
  return line ?? null;
}

const AUTO_REPLY = /^(auto(matic)?[ -]?(reply|response)|out of (the )?office|ooo\b|away from|on leave|on vacation|automatische antwort|abwesenheit|réponse automatique|respuesta automática)/i;
export function isAutoReply(subject: string): boolean {
  return AUTO_REPLY.test(subject.trim());
}

/** A spam complaint forwarded by a mailbox provider's feedback loop (RFC 5965 abuse report), as plain text. */
export interface ArfResult {
  recipients: string[];
  originalMessageId: string | null;
}

/**
 * Reads an abuse report (Microsoft JMRP/SNDS, Yahoo CFL and other feedback loops send these to the address the sender
 * registered). Only a report with `Feedback-Type: abuse` counts: a complaint is never guessed from wording.
 */
export function parseArf(text: string): ArfResult | null {
  const body = text.slice(0, 50_000);
  if (!/^\s*Feedback-Type:\s*abuse\b/im.test(body)) return null;
  const recipients = new Set<string>();
  for (const m of body.matchAll(/^\s*(?:Original-Rcpt-To|Removal-Recipient):\s*<?([^\s<>;]+@[^\s<>;]+)>?/gim)) recipients.add(m[1]!.toLowerCase());
  if (!recipients.size) {
    // Many reports quote the original headers instead: its To line is the person who complained.
    const to = /^\s*To:\s*(?:[^<\n]*<)?([^\s<>;,]+@[^\s<>;,]+)>?/im.exec(body);
    if (to) recipients.add(to[1]!.toLowerCase());
  }
  const id = /^\s*Message-ID:\s*<([^>\s]+)>/im.exec(body);
  return { recipients: [...recipients], originalMessageId: id ? id[1]! : null };
}

/** An unsubscribe request sent to a List-Unsubscribe mailto: (subject "unsubscribe", as mail apps send it). */
export function isUnsubscribeRequest(subject: string): boolean {
  return /^\s*(re:\s*)?unsubscribe\s*$/i.test(subject);
}

/** A subject that answers an earlier email (Re:, AW:, SV:, Antw:, RE[2]:...). */
export function looksLikeReply(subject: string): boolean {
  return /^\s*(re|aw|sv|antw|vs|odp|r)\s*(\[\d+\])?\s*:/i.test(subject);
}
