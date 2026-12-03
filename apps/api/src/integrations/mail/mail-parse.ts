import { type ChildNode, type Element, isTag, isText } from 'domhandler';
import { DomUtils, parseDocument } from 'htmlparser2';
import { type AddressObject, simpleParser } from 'mailparser';
import type { MailAddress, MailAttachmentRow } from '@dealflow/types';

export interface ParsedMail {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  replyTo: string | null;
  subject: string;
  date: Date | null;
  text: string | null;
  html: string | null;
  snippet: string;
  attachments: MailAttachmentRow[];
}

const MAX_TEXT = 200_000;
const MAX_HTML = 400_000;
/** Inline pictures (cid:) up to this size are kept in the HTML as data: addresses. */
const MAX_INLINE_IMAGE = 300_000;

const bare = (id: string | null | undefined) => (id ? id.trim().replace(/^<|>$/g, '').slice(0, 500) : null);

function addresses(v: AddressObject | AddressObject[] | undefined): MailAddress[] {
  const list = Array.isArray(v) ? v : v ? [v] : [];
  const out: MailAddress[] = [];
  const walk = (entries: { address?: string; name?: string; group?: unknown[] }[]) => {
    for (const e of entries) {
      if (e.group) walk(e.group as typeof entries);
      else if (e.address) out.push({ name: e.name?.trim() || null, address: e.address.trim().toLowerCase().slice(0, 254) });
    }
  };
  for (const a of list) walk(a.value as never);
  return out.slice(0, 200);
}

/** A short plain-text preview. */
export function snippetOf(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
}

/** Text from HTML when a message has no plain-text part. */
export function htmlToText(html: string): string {
  const doc = parseDocument(html);
  const drop = DomUtils.findAll((e) => ['script', 'style', 'head', 'title'].includes(e.name), doc.children);
  for (const e of drop) DomUtils.removeElement(e);
  const out: string[] = [];
  const walk = (nodes: ChildNode[]) => {
    for (const n of nodes) {
      if (isText(n)) out.push(n.data);
      else if (isTag(n)) {
        if (n.name === 'br') out.push('\n');
        walk(n.children);
        if (['p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'table'].includes(n.name)) out.push('\n');
      }
    }
  };
  walk(doc.children);
  return out
    .join('')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Parses a raw RFC 5322 message (as fetched over IMAP). */
export async function parseMail(source: Buffer): Promise<ParsedMail> {
  const m = await simpleParser(source, { skipTextToHtml: true, skipImageLinks: true, maxHtmlLengthToParse: 2_000_000 });
  const inline = new Map<string, string>();
  const attachments: MailAttachmentRow[] = [];
  m.attachments.forEach((a, index) => {
    const cid = a.contentId ? a.contentId.replace(/^<|>$/g, '') : null;
    if (cid && a.contentType.startsWith('image/') && a.size <= MAX_INLINE_IMAGE && a.contentDisposition !== 'attachment') {
      inline.set(cid, `data:${a.contentType};base64,${a.content.toString('base64')}`);
      return;
    }
    attachments.push({ index, filename: (a.filename || `attachment-${index + 1}`).slice(0, 255), contentType: a.contentType.slice(0, 200), size: a.size });
  });
  const html = typeof m.html === 'string' && m.html ? m.html.replace(/cid:([^"'\s)>]+)/gi, (all, id: string) => inline.get(id) ?? all) : null;
  const text = m.text?.trim() ? m.text : html ? htmlToText(html) : null;
  const refs = typeof m.references === 'string' ? [m.references] : (m.references ?? []);
  const from = addresses(m.from)[0] ?? { name: null, address: '' };
  return {
    messageId: bare(m.messageId),
    inReplyTo: bare(m.inReplyTo),
    references: refs.map((r) => bare(r)!).filter(Boolean).slice(-50),
    from,
    to: addresses(m.to),
    cc: addresses(m.cc),
    replyTo: addresses(m.replyTo)[0]?.address ?? null,
    subject: (m.subject ?? '').trim().slice(0, 1000),
    date: m.date ?? null,
    text: text ? text.slice(0, MAX_TEXT) : null,
    html: html ? html.slice(0, MAX_HTML) : null,
    snippet: snippetOf(text),
    attachments,
  };
}

/** One attachment's content from a raw message, by its index in the parsed attachment list. */
export async function attachmentOf(source: Buffer, index: number): Promise<{ filename: string; contentType: string; content: Buffer } | null> {
  const m = await simpleParser(source, { skipTextToHtml: true, skipImageLinks: true });
  const a = m.attachments[index];
  if (!a) return null;
  return { filename: a.filename || `attachment-${index + 1}`, contentType: a.contentType, content: a.content };
}

/** Every attachment of a raw message (for forwarding). */
export async function attachmentsOf(source: Buffer): Promise<{ index: number; filename: string; contentType: string; content: Buffer }[]> {
  const m = await simpleParser(source, { skipTextToHtml: true, skipImageLinks: true });
  return m.attachments.map((a, index) => ({ index, filename: a.filename || `attachment-${index + 1}`, contentType: a.contentType, content: a.content }));
}

/**
 * The conversation a message belongs to: the first Message-ID of its References chain (the thread's root), else
 * the message it answers, else its own id. Falls back to the subject without Re:/Fwd: when there are no ids.
 */
export function threadKeyOf(p: { messageId: string | null; inReplyTo: string | null; references: string[]; subject: string }): string {
  const root = p.references[0] ?? p.inReplyTo ?? p.messageId;
  if (root) return root.toLowerCase();
  return `subject:${p.subject.replace(/^((re|fw|fwd|aw|sv|wg)\s*:\s*)+/i, '').trim().toLowerCase().slice(0, 300)}`;
}

// ───────────── HTML cleaning ─────────────

const DROP_WITH_CONTENT = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'noscript', 'template', 'svg', 'math', 'canvas', 'audio', 'video', 'title']);
const UNWRAP = new Set(['form', 'button', 'input', 'select', 'option', 'textarea', 'link', 'meta', 'base', 'html', 'head', 'body']);
const URL_ATTRS = new Set(['href', 'src', 'background', 'action', 'poster', 'srcset', 'xlink:href', 'formaction', 'data']);

const safeUrl = (v: string, img: boolean) => {
  // eslint-disable-next-line no-control-regex -- strips control characters hidden inside javascript: URLs
  const s = v.trim().toLowerCase().replace(/[\s\u0000-\u001f]+/g, '');
  if (s.startsWith('http:') || s.startsWith('https:') || s.startsWith('mailto:') || s.startsWith('tel:') || s.startsWith('#')) return true;
  if (img && (s.startsWith('data:image/') || s.startsWith('cid:'))) return true;
  return false;
};

/**
 * Keeps an email's HTML readable but inert: no scripts, frames, forms or event handlers, only web, mail and phone
 * links. It is still shown in a sandboxed frame with its own strict policy; this is the second wall, not the only one.
 */
const OWN_TRACKING_PIXEL = /\/api\/v1\/t\/(m\/)?o\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.gif/;

export function cleanHtml(html: string): { html: string; hasRemoteImages: boolean } {
  const doc = parseDocument(html, { decodeEntities: true });
  let remote = false;
  const walk = (nodes: ChildNode[]) => {
    for (const n of [...nodes]) {
      if (n.type === 'directive' || n.type === 'comment' || n.type === 'cdata') {
        DomUtils.removeElement(n);
        continue;
      }
      if (!isTag(n)) continue;
      const el = n as Element;
      const name = el.name.toLowerCase();
      if (DROP_WITH_CONTENT.has(name)) {
        DomUtils.removeElement(el);
        continue;
      }
      // SampForce's own open images (sequences, Email Insights): reading your Sent copy must not count as an open.
      if (name === 'img' && OWN_TRACKING_PIXEL.test(el.attribs.src ?? '')) {
        DomUtils.removeElement(el);
        continue;
      }
      for (const [k, v] of Object.entries(el.attribs)) {
        const key = k.toLowerCase();
        if (key.startsWith('on') || key === 'srcdoc' || key === 'formaction' || key === 'http-equiv') delete el.attribs[k];
        else if (URL_ATTRS.has(key)) {
          const img = name === 'img' || key === 'background';
          if (key === 'srcset' || !safeUrl(v, img)) delete el.attribs[k];
          else if (img && /^\s*https?:/i.test(v)) remote = true;
        } else if (key === 'style' && /url\(\s*['"]?\s*https?:/i.test(v)) remote = true;
        else if (key === 'style' && /expression\s*\(|javascript:/i.test(v)) delete el.attribs[k];
      }
      if (name === 'a') {
        el.attribs.target = '_blank';
        el.attribs.rel = 'noopener noreferrer';
      }
      if (name === 'style') {
        const css = DomUtils.textContent(el);
        if (/url\(\s*['"]?\s*https?:/i.test(css)) remote = true;
        if (/expression\s*\(|javascript:|@import/i.test(css)) {
          DomUtils.removeElement(el);
          continue;
        }
      }
      walk(el.children);
      if (UNWRAP.has(name)) {
        const parent = el.parent;
        if (parent) {
          const at = parent.children.indexOf(el);
          for (const c of el.children) c.parent = parent;
          parent.children.splice(at, 1, ...el.children);
        } else {
          const at = doc.children.indexOf(el);
          for (const c of el.children) c.parent = doc;
          doc.children.splice(at, 1, ...el.children);
        }
      }
    }
  };
  walk(doc.children);
  return { html: DomUtils.getOuterHTML(doc, { decodeEntities: true, encodeEntities: 'utf8' }), hasRemoteImages: remote };
}

/** The page the message frame loads: the cleaned HTML (or the text) with a light reading style. */
export function messageDocument(body: { html: string | null; text: string | null }): string {
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const content = body.html
    ? cleanHtml(body.html).html
    : `<pre style="white-space:pre-wrap;font:inherit;margin:0">${escape(body.text ?? '').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')}</pre>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_blank"><style>body{margin:0;padding:16px;font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#1f2328;background:#fff;word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #d0d7de;color:#57606a}table{max-width:100%}</style></head><body>${content}</body></html>`;
}
