/*
 * Reads the LinkedIn page the person has open, when they open the SampForce panel on it (ADR 0120): a company's
 * People tab, people search results, or one person's profile. For each person shown it takes the name, the headline
 * (their designation) and the profile link, exactly as the page shows them. It reads nothing else, opens no other
 * page, scrolls nothing and sends nothing anywhere itself: the panel lists the people and the person ticks the ones
 * they want. Injected on demand with chrome.scripting.executeScript; the last expression is the result.
 */
(() => {
  const MAX = 50;

  const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

  /** "https://in.linkedin.com/in/Jane-Doe-1a2b/?miniProfileUrn=x" → "https://www.linkedin.com/in/jane-doe-1a2b". */
  function profileUrl(href) {
    const m = /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com(?::\d+)?\/in\/([^/?#\s]+)/i.exec(String(href ?? '').trim()) ?? /^\/in\/([^/?#\s]+)/i.exec(String(href ?? '').trim());
    if (!m) return null;
    let slug = m[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // Keep it as written.
    }
    return slug ? `https://www.linkedin.com/in/${encodeURIComponent(slug.toLowerCase())}` : null;
  }

  /** "https://www.linkedin.com/company/globex-research/people/" → "https://www.linkedin.com/company/globex-research". */
  function companyUrl(href) {
    const m = /linkedin\.com(?::\d+)?\/(company|school|showcase)\/([^/?#\s]+)/i.exec(String(href ?? '')) ?? /^\/(company|school|showcase)\/([^/?#\s]+)/i.exec(String(href ?? ''));
    return m ? `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2].toLowerCase()}` : null;
  }

  const HONORIFICS = /^(mr|mrs|ms|miss|mx|dr|prof|sir|er|ca|cs|adv|shri|smt)\.?$/i;
  const POST_NOMINALS = /^(mba|phd|ph\.d\.?|cpa|cfa|pmp|csm|md|msc|bsc|ba|ma|cfp|frm|acca|aca|fca|llb|llm|jr\.?|sr\.?|ii|iii|iv)$/i;

  /** The person's name without emoji, pronouns, letters after a comma or titles (same rules as SampForce). */
  function cleanName(raw) {
    let s = String(raw ?? '')
      .normalize('NFC')
      .replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}|[®™©✓✔]/gu, ' ')
      .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ')
      .replace(/\s*[|•·].*$/, '');
    s = s.split(',')[0] ?? '';
    const words = s.replace(/[“”"]/g, ' ').split(/\s+/).map((w) => w.trim()).filter((w) => w && /\p{L}/u.test(w));
    while (words.length > 1 && HONORIFICS.test(words[0])) words.shift();
    while (words.length > 1 && POST_NOMINALS.test(words[words.length - 1].replace(/[.,]+$/, ''))) words.pop();
    return words.join(' ').slice(0, 200);
  }

  /** "Head of Sales at Globex | ex-Initech" → designation "Head of Sales", company "Globex". */
  function splitHeadline(raw) {
    const first = squash(raw).split(/\s[|•·]\s|\s\|\s?|\s?\|\s/)[0].trim();
    const m = /^(.*?)\s+(?:at|@)\s+(.+)$/i.exec(first);
    if (m && m[1].trim()) return { designation: m[1].trim().slice(0, 160), company: m[2].replace(/[.,;]+$/, '').trim().slice(0, 200) || null };
    return { designation: first.slice(0, 160), company: null };
  }

  /** Lines of text that are not about the person: degree badges, buttons, mutual connections, screen-reader copies. */
  const NOISE = [
    /^[•·]?\s*(1st|2nd|3rd\+?|out of network)$/i,
    /degree connection$/i,
    /mutual connections?$/i,
    /is a mutual connection$/i,
    /^\d[\d,.]*k?\s+followers?$/i,
    /^(connect|follow|following|message|pending|view profile|more|save|premium|open to work|hiring|provides services)$/i,
    /^view .*profile$/i,
    /^status is /i,
    /^linkedin member$/i,
  ];
  const isNoise = (line) => NOISE.some((r) => r.test(line));

  const BLOCK = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'SECTION', 'HEADER', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BR', 'ARTICLE', 'A']);
  const DROP = 'script, style, svg, img, button, .visually-hidden, .a11y-text, [class*="badge"], [class*="insight"], [class*="actions"], footer';

  /** The card's text as separate lines, without what screen readers alone get or what buttons say. */
  function lines(el) {
    const copy = el.cloneNode(true);
    for (const d of copy.querySelectorAll(DROP)) d.remove();
    for (const b of copy.querySelectorAll('*')) if (BLOCK.has(b.tagName)) b.after(copy.ownerDocument.createTextNode('\n'));
    return copy.textContent.split('\n').map(squash).filter(Boolean);
  }

  /** The name a profile link shows: its aria-hidden copy, else its own text without "View …’s profile". */
  function linkName(a) {
    const hidden = a.querySelector('span[aria-hidden="true"]');
    const raw = hidden ? hidden.textContent : a.textContent.replace(/View\s.+?[’']s\s+profile/gi, ' ');
    return cleanName(squash(raw));
  }

  /** A person card around a profile link: the nearest list item or card that holds one person's link. */
  function cardOf(a) {
    return a.closest('li, .org-people-profile-card, [data-chameleon-result-urn], .entity-result, .artdeco-card') ?? a.parentElement;
  }

  function fromCard(card, links) {
    const url = profileUrl(links[0].getAttribute('href'));
    let name = '';
    for (const a of links) {
      name = linkName(a);
      if (name && !/^linkedin member$/i.test(name)) break;
      name = '';
    }
    if (!name) {
      const img = card.querySelector('img[alt]');
      name = img ? cleanName(img.getAttribute('alt')) : '';
    }
    if (!url || !name) return null;
    // A known subtitle first; otherwise the first line of the card that is not the name or noise.
    const known = card.querySelector('.artdeco-entity-lockup__subtitle, .entity-result__primary-subtitle');
    const all = lines(card);
    const rest = all.filter((l) => !isNoise(l) && cleanName(l) !== name && !/^(current|past|summary):/i.test(l));
    const headline = squash(known?.textContent) || rest[0] || '';
    // Search results add "Current: Partnerships Manager at Globex": the job, when the headline is a slogan.
    const current = all.find((l) => /^current:/i.test(l));
    const fromHeadline = splitHeadline(headline);
    const fromCurrent = current ? splitHeadline(current.replace(/^current:\s*/i, '')) : null;
    const pick = fromCurrent?.company && !fromHeadline.company ? fromCurrent : fromHeadline;
    return { fullName: name, headline: headline.slice(0, 300), jobTitle: pick.designation, company: pick.company ?? fromHeadline.company, linkedinUrl: url };
  }

  /** Everyone in the list: one person per card, the card's first profile link being theirs (later ones are mutual connections). */
  function listPeople(doc) {
    const cards = new Map();
    const root = doc.querySelector('main') ?? doc.body;
    for (const a of root.querySelectorAll('a[href*="/in/"]')) {
      if (!profileUrl(a.getAttribute('href'))) continue;
      if (a.closest('[class*="insight"], .reusable-search-simple-insight, footer, nav, header, aside')) continue;
      const card = cardOf(a);
      if (!card) continue;
      const url = profileUrl(a.getAttribute('href'));
      const seen = cards.get(card);
      if (!seen) cards.set(card, { url, links: [a] });
      else if (seen.url === url) seen.links.push(a);
    }
    const out = new Map();
    for (const [card, { links }] of cards) {
      const p = fromCard(card, links);
      if (p && !out.has(p.linkedinUrl)) out.set(p.linkedinUrl, p);
      if (out.size >= MAX) break;
    }
    return [...out.values()];
  }

  function metaContent(doc, sel) {
    return squash(doc.querySelector(sel)?.getAttribute('content'));
  }

  /** One person's profile: the name heading, the headline under it, and their current company. */
  function profilePerson(doc, loc) {
    const url = profileUrl(loc.href);
    const h1 = doc.querySelector('main h1') ?? doc.querySelector('h1');
    const title = metaContent(doc, 'meta[property="og:title"]') || doc.title || '';
    const name = cleanName(squash(h1?.textContent) || title.split(/\s[-|–]\s/)[0]);
    if (!url || !name) return [];
    const top = h1?.closest('section') ?? doc;
    const headline = squash(top.querySelector('.text-body-medium')?.textContent) || squash(h1?.parentElement?.parentElement?.nextElementSibling?.textContent);
    const label = top.querySelector('[aria-label^="Current company:" i]')?.getAttribute('aria-label') ?? '';
    const current = /^current company:\s*(.+?)(?:\.\s|$)/i.exec(label)?.[1]?.trim() ?? null;
    const h = splitHeadline(headline);
    return [{ fullName: name, headline: headline.slice(0, 300), jobTitle: h.designation, company: current ?? h.company, linkedinUrl: url }];
  }

  /** The company the page is about: its LinkedIn page, name and (on the About tab) website. */
  function pageCompany(doc, loc, kind, people) {
    if (kind === 'company') {
      const h1 = squash(doc.querySelector('main h1, h1')?.textContent);
      const og = metaContent(doc, 'meta[property="og:title"]').replace(/\s*\|\s*LinkedIn.*$/i, '');
      const name = h1 || og || squash(doc.title.split('|')[0]);
      const site = [...doc.querySelectorAll('a[href^="http"]')].map((a) => a.getAttribute('href')).find((h) => !/linkedin\.com|lnkd\.in|bing\.com|microsoft\.com/i.test(h) && /^https?:\/\/[^/]+\.[a-z]{2,}/i.test(h));
      return { name: name || null, linkedinUrl: companyUrl(loc.href), website: site ?? null };
    }
    if (kind === 'profile') {
      const top = doc.querySelector('main section');
      const link = [...doc.querySelectorAll('main a[href*="/company/"]')].map((a) => companyUrl(a.getAttribute('href'))).find(Boolean) ?? null;
      void top;
      return { name: people[0]?.company ?? null, linkedinUrl: link, website: null };
    }
    // Search results: the company most of the people work at.
    const counts = new Map();
    for (const p of people) if (p.company) counts.set(p.company, (counts.get(p.company) ?? 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return { name: best?.[0] ?? null, linkedinUrl: null, website: null };
  }

  function isLinkedin(loc) {
    return /(^|\.)linkedin\.com$/i.test(loc.hostname);
  }

  function pageKind(loc) {
    const p = loc.pathname.toLowerCase();
    if (/^\/in\/[^/]+\/?$/.test(p)) return 'profile';
    if (/^\/(company|school|showcase)\/[^/]+/.test(p)) return 'company';
    if (/^\/search\/results\/(people|all)/.test(p)) return 'search';
    return 'other';
  }

  function extract(doc, loc) {
    if (!isLinkedin(loc)) return null;
    const kind = pageKind(loc);
    const people = kind === 'profile' ? profilePerson(doc, loc) : kind === 'other' ? [] : listPeople(doc);
    return { linkedin: true, kind, url: loc.href, company: pageCompany(doc, loc, kind, people), people };
  }

  globalThis.SampForceLinkedin = { profileUrl, companyUrl, cleanName, splitHeadline, isNoise, isLinkedin, pageKind, extract };
  return typeof document !== 'undefined' && typeof location !== 'undefined' ? extract(document, location) : null;
})();
