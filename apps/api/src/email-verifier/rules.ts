import { isPersonalEmail } from '@dealflow/types';

/*
 * Rule-based facts about an address that need no network (ADR 0110): spelling, shared (role) mailboxes, throwaway
 * services and free mailbox providers.
 */

/** RFC 5321/5322 in the form people and mail servers actually use: dot-atom local part, a real domain name. */
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const DOMAIN = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function splitAddress(email: string): { local: string; domain: string } | null {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;
  return { local: email.slice(0, at), domain: email.slice(at + 1).toLowerCase() };
}

/** Whether the address is spelled like a deliverable address. */
export function validSyntax(email: string): boolean {
  if (email.length > 254 || /\s/.test(email)) return false;
  const parts = splitAddress(email);
  if (!parts || parts.local.length > 64) return false;
  return LOCAL.test(parts.local) && DOMAIN.test(parts.domain);
}

/** Shared mailboxes that reach a team, not one person. They are checked like any other, and marked. */
const ROLE = new Set([
  'abuse', 'accounts', 'accounting', 'admin', 'administrator', 'billing', 'bookings', 'business', 'careers', 'contact',
  'contactus', 'customercare', 'customerservice', 'enquiries', 'enquiry', 'feedback', 'finance', 'hello', 'help',
  'helpdesk', 'hi', 'hr', 'info', 'inquiries', 'inquiry', 'jobs', 'legal', 'mail', 'marketing', 'media', 'newsletter',
  'no-reply', 'noreply', 'office', 'orders', 'partners', 'postmaster', 'press', 'privacy', 'projects', 'purchasing',
  'recruitment', 'reception', 'research', 'sales', 'security', 'service', 'services', 'support', 'team', 'webmaster',
]);

export function isRoleAddress(local: string): boolean {
  return ROLE.has(local.toLowerCase().replace(/[._]/g, ''));
}

/** Throwaway mailbox services. Mail to them is usually never read. */
const DISPOSABLE = new Set([
  '10minutemail.com', '10minutemail.net', '20minutemail.com', '33mail.com', 'anonaddy.me', 'burnermail.io',
  'dispostable.com', 'dropmail.me', 'emailondeck.com', 'fakeinbox.com', 'fakemail.net', 'getairmail.com',
  'getnada.com', 'guerrillamail.biz', 'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.info',
  'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'harakirimail.com', 'inboxbear.com',
  'incognitomail.org', 'jetable.org', 'mailcatch.com', 'maildrop.cc', 'mailinator.com', 'mailinator.net',
  'mailinator2.com', 'mailnesia.com', 'mailnull.com', 'mailpoof.com', 'mailsac.com', 'mailtemp.net', 'mintemail.com',
  'moakt.com', 'mohmal.com', 'mytemp.email', 'mytrashmail.com', 'nada.email', 'sharklasers.com', 'spam4.me',
  'spambog.com', 'spambox.us', 'spamgourmet.com', 'temp-mail.io', 'temp-mail.org', 'tempail.com', 'tempinbox.com',
  'tempmail.com', 'tempmail.dev', 'tempmail.net', 'tempmailo.com', 'tempr.email', 'throwawaymail.com', 'trash-mail.com',
  'trashmail.com', 'trashmail.de', 'trashmail.net', 'yopmail.com', 'yopmail.fr', 'yopmail.net', 'zetmail.com',
]);

export function isDisposableDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return DISPOSABLE.has(d) || [...DISPOSABLE].some((x) => d.endsWith(`.${x}`));
}

export function isFreeMailbox(email: string): boolean {
  return isPersonalEmail(email);
}

/**
 * Words in a mail server's refusal that mean "I will not tell you" (a block list, policy or reputation check),
 * not "this mailbox does not exist". Such a refusal makes the address Unknown, never Invalid.
 */
export function refusalIsPolicy(text: string): boolean {
  return /\b(spam|block(ed|list)?|black ?list|dnsbl|spamhaus|barracuda|reputation|policy|poli[cz]y|not permitted|access denied|denied by|rejected by|relay|authenticat|rate|too many|throttl|try again|helo|ehlo|reverse dns|ptr|rdns|banned|abuse|5\.7\.\d)/i.test(text)
    && !/\b(5\.1\.1|5\.1\.10|user unknown|unknown user|no such user|does not exist|doesn't exist|not exist|mailbox unavailable|recipient not found|address rejected: user|invalid recipient|unknown recipient|no mailbox|mailbox not found)\b/i.test(text);
}
