/**
 * Turns a plain-text one-off or Mail email into what is sent when Email Insights tracking is on (ADR 0115): the same
 * text part, plus an HTML part with tracked links and the open image. One-off emails get no unsubscribe line; they are
 * personal emails, not campaigns (sequences add theirs, ADR 0014).
 */
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

export function buildTrackedBody(
  text: string,
  opts: { trackOpens: boolean; trackClicks: boolean; openUrl: string; clickUrl: (url: string) => string },
): { body: string; html?: string } {
  if (!opts.trackOpens && !opts.trackClicks) return { body: text };
  const link = (url: string) => `<a href="${escapeHtml(opts.trackClicks ? opts.clickUrl(url) : url)}">${escapeHtml(url)}</a>`;
  const toHtml = (t: string) => {
    let out = '';
    let last = 0;
    for (const m of t.matchAll(URL_RE)) {
      out += escapeHtml(t.slice(last, m.index)) + link(m[0]);
      last = m.index! + m[0].length;
    }
    return out + escapeHtml(t.slice(last));
  };
  const paragraphs = text
    .trimEnd()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 1em">${toHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const pixel = opts.trackOpens ? `<img src="${escapeHtml(opts.openUrl)}" width="1" height="1" alt="" style="display:block;border:0">` : '';
  return {
    body: text,
    html: `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${paragraphs}${pixel}</body></html>`,
  };
}
