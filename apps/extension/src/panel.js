import { ApiError, call, connection, normaliseBase, signIn } from './lib/api.js';

const app = document.getElementById('app');
const who = document.getElementById('who');
const ALL_SITES = { origins: ['https://*/*', 'http://*/*'] };
/** Set when the panel is opened in a tab of its own instead of the side panel (used by the tests). */
const pinnedTab = Number(new URLSearchParams(location.search).get('tab')) || null;

/** Tiny element builder: h('p', { class: 'muted' }, 'text', child). */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

function alertBox(kind, text) {
  return h('p', { class: `alert ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, text);
}

function message(e) {
  return e instanceof ApiError ? e.message : 'Something went wrong. Try again.';
}

let state = { conn: null, page: null, lookup: null, error: null, result: null, busy: false, prospects: null, li: null };

async function start() {
  state.conn = await connection();
  if (!state.conn) return renderConnect();
  try {
    const me = await call('/extension/me');
    await chrome.storage.local.set({ me });
    state.conn.me = me;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await chrome.storage.local.remove(['token', 'me']);
      return renderConnect(e.message);
    }
    state.error = message(e);
  }
  renderMain();
  scan();
}

// ───── Connect ─────

async function renderConnect(error) {
  who.textContent = '';
  const { baseUrl = '' } = await chrome.storage.local.get('baseUrl');
  const addr = h('input', { id: 'base', type: 'url', value: baseUrl, placeholder: 'app.yourcompany.com', autocomplete: 'url', required: true });
  const top = h('div');
  if (error) top.append(alertBox('error', error));

  /** The address must be valid and the browser must let the extension reach it (the person is asked once). */
  async function reach(status) {
    const base = normaliseBase(addr.value);
    if (!base) {
      status.append(alertBox('error', 'Enter your SampForce address, for example app.yourcompany.com. It must use https.'));
      return null;
    }
    const granted = await chrome.permissions.request({ origins: [`${base}/*`] });
    if (!granted) {
      status.append(alertBox('error', 'The extension needs permission to reach your SampForce address.'));
      return null;
    }
    return base;
  }

  async function finish(base, token) {
    const me = await call('/extension/me', { baseUrl: base, token });
    await chrome.storage.local.set({ baseUrl: base, token, me });
    start();
  }

  // Sign in with a SampForce email and password (and a second-factor code when the account has one).
  const email = h('input', { id: 'email', type: 'email', autocomplete: 'username', required: true });
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const signInStatus = h('div');
  let challenge = null;
  const mfa = h('div');
  const signInForm = h(
    'form',
    {
      onsubmit: async (ev) => {
        ev.preventDefault();
        signInStatus.replaceChildren();
        top.replaceChildren();
        const base = await reach(signInStatus);
        if (!base) return;
        try {
          const name = `Browser extension (${globalThis.navigator.userAgent.includes('Edg/') ? 'Edge' : 'Chrome'})`;
          const res = challenge
            ? await signIn(base, '/extension/login/mfa', { challenge, code: mfa.querySelector('input').value.trim(), name })
            : await signIn(base, '/extension/login', { email: email.value.trim(), password: password.value, name });
          if (res.mfaRequired) {
            challenge = res.challenge;
            mfa.replaceChildren(
              h('label', { for: 'mfa' }, 'Code from your authenticator app'),
              h('input', { id: 'mfa', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', required: true }),
              h('p', { class: 'muted small' }, 'Or enter one of your recovery codes.'),
            );
            mfa.querySelector('input').focus();
            return;
          }
          password.value = '';
          await finish(base, res.token);
        } catch (e) {
          signInStatus.append(alertBox('error', message(e)));
          if (e instanceof ApiError && e.code === 'MFA_CHALLENGE_EXPIRED') {
            challenge = null;
            mfa.replaceChildren();
          }
        }
      },
    },
    h('h3', { id: 'signin-h' }, 'Sign in'),
    h('label', { for: 'email' }, 'Work email'),
    email,
    h('label', { for: 'password' }, 'Password'),
    password,
    mfa,
    signInStatus,
    h('p', { class: 'muted small' }, 'The extension keeps its own connection, which you can end any time in SampForce under Integrations. Your password is not stored.'),
    h('div', { class: 'row end' }, h('button', { class: 'primary', type: 'submit' }, 'Sign in')),
  );

  // Or a connection code made in SampForce (needed for workspaces that sign in with SSO).
  const code = h('input', { id: 'code', type: 'password', placeholder: 'dfx_…', autocomplete: 'off', required: true });
  const status = h('div');
  const codeForm = h(
    'form',
    {
      onsubmit: async (ev) => {
        ev.preventDefault();
        status.replaceChildren();
        top.replaceChildren();
        const token = code.value.trim();
        if (!token.startsWith('dfx_')) return status.append(alertBox('error', 'Paste the connection code from SampForce. It starts with dfx_.'));
        const base = await reach(status);
        if (!base) return;
        try {
          await finish(base, token);
        } catch (e) {
          status.append(alertBox('error', message(e)));
        }
      },
    },
    h('h3', { id: 'code-h' }, 'Or use a connection code'),
    h('label', { for: 'code' }, 'Connection code'),
    code,
    h('p', { class: 'muted small' }, 'In SampForce, open Integrations, then Browser extension, and create a connection code. It is shown once. Use this if your workspace signs in with single sign-on.'),
    status,
    h('div', { class: 'row end' }, h('button', { type: 'submit' }, 'Connect')),
  );
  app.replaceChildren(
    h('section', {}, h('h2', {}, 'Connect to SampForce'), h('label', { for: 'base' }, 'Your SampForce address'), addr, top),
    h('section', {}, signInForm),
    h('section', {}, codeForm),
  );
}

// ───── Main ─────

async function targetTab() {
  if (pinnedTab) return chrome.tabs.get(pinnedTab).catch(() => null);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? null;
}

async function scan() {
  state.page = null;
  state.lookup = null;
  state.result = null;
  state.pageError = null;
  state.findNote = null;
  if (!(await chrome.permissions.contains(ALL_SITES))) {
    state.pageError = 'access';
    return renderMain();
  }
  const tab = await targetTab();
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url) || tab.url.startsWith(state.conn.baseUrl)) {
    state.pageError = 'unreadable';
    return renderMain();
  }
  // LinkedIn pages get their own reader: people with their names and designations, never email addresses (ADR 0120).
  const linkedin = /^https?:\/\/([a-z0-9-]+\.)*linkedin\.com(:\d+)?\//i.test(tab.url);
  renderMain(true, linkedin);
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [linkedin ? 'lib/linkedin.js' : 'lib/page.js'] });
    state.page = res?.result ?? null;
  } catch {
    state.pageError = 'unreadable';
    return renderMain();
  }
  if (!state.page) {
    state.pageError = 'unreadable';
    return renderMain();
  }
  if (state.page.linkedin) {
    // Reading the same page again (after scrolling to load more people) keeps what was ticked and typed.
    if (state.li?.url === state.page.url) Object.assign(state.li, { prep: null, error: null, found: null, autoDone: false });
    return renderMain();
  }
  try {
    state.lookup = await call('/extension/lookup', { method: 'POST', body: { emails: state.page.people.slice(0, 50).map((p) => p.email), website: state.page.url } });
  } catch (e) {
    state.error = message(e);
  }
  renderMain();
}

/** The email patterns SampForce can build (the same list as the Email Verifier's pattern builder). */
const PATTERNS = ['{first}.{last}', '{first}', '{f}{last}', '{first}{last}', '{first}_{last}', '{f}.{last}', '{last}.{first}', '{first}{l}', '{last}', '{first}-{last}', '{last}{first}', '{last}{f}', '{last}_{first}', '{first}.{l}', '{f}_{last}', '{last}.{f}'];

const FINDER_CHIP = { found: 'On their site', provider: 'Data provider', pattern: 'Pattern', guess: 'Guess' };

/** Re-checks the listed addresses against SampForce, keeping everything found so far. */
async function refreshLookup() {
  try {
    const fresh = await call('/extension/lookup', { method: 'POST', body: { emails: state.page.people.slice(0, 50).map((p) => p.email), website: state.page.url } });
    state.lookup = fresh;
  } catch (e) {
    state.error = message(e);
  }
  renderMain();
}

function statusChip(info, p) {
  if (p?.finder && !info?.match && !info?.suppressed) return h('span', { class: 'chip ok' }, FINDER_CHIP[p.finder] ?? 'Found');
  if (info?.match) return h('span', { class: 'chip ok' }, info.match.entity === 'contact' ? 'Contact' : 'Lead');
  if (info?.suppressed) return h('span', { class: 'chip bad' }, 'Do not email');
  if (info?.personal) return h('span', { class: 'chip warn' }, 'Personal');
  return h('span', { class: 'chip' }, 'New');
}

/** Asks SampForce's email finder for more people at this company, read from its public website. */
async function findMore() {
  const page = state.page;
  state.finding = true;
  state.findNote = null;
  renderMain();
  try {
    const r = await call('/extension/find', { method: 'POST', body: { domain: page.domain } });
    const known = new Set(page.people.map((p) => p.email));
    const lookup = state.lookup ?? { people: [], company: null };
    let added = 0;
    for (const e of r.emails) {
      if (known.has(e.email)) continue;
      page.people.push({ email: e.email, name: e.name ?? '', personal: false, ownDomain: true, finder: e.status });
      lookup.people.push({ email: e.email, match: e.match, suppressed: e.suppressed, personal: false });
      added++;
    }
    state.lookup = lookup;
    state.findNote = [`${added ? `Found ${added} more` : 'No more addresses'} on ${r.domain ?? page.domain} (${r.pagesRead} page${r.pagesRead === 1 ? '' : 's'} read).`, r.pattern ? `Their addresses look like ${r.pattern.replace(/[{}]/g, '')}@${r.domain}.` : '', ...r.notes].filter(Boolean).join(' ');
  } catch (e) {
    state.findNote = message(e);
  }
  state.finding = false;
  renderMain();
}

function findButton(domain) {
  return h('button', { type: 'button', onclick: findMore, disabled: state.finding }, state.finding ? 'Searching their website…' : `Find more people at ${domain}`);
}

function renderMain(scanning = false, linkedin = state.page?.linkedin) {
  const { conn } = state;
  const me = conn.me;
  who.textContent = me ? `${me.user.name} · ${me.workspace.name}` : '';
  const parts = [];
  if (state.error) parts.push(alertBox('error', state.error));
  if (linkedin && !state.pageError) {
    parts.push(linkedinSection(scanning));
  } else {
    parts.push(pageSection(scanning));
    const prospects = prospectsSection();
    if (prospects) parts.push(prospects);
  }
  parts.push(autoSection());
  parts.push(
    h('div', { class: 'row end' },
      h('a', { href: `${conn.baseUrl}/app/leads`, target: '_blank', rel: 'noopener' }, 'Open SampForce'),
      h('button', { type: 'button', onclick: disconnect }, 'Disconnect'),
    ),
  );
  app.replaceChildren(...parts);
}

function pageSection(scanning) {
  const me = state.conn.me;
  const sec = h('section', { 'aria-labelledby': 'page-h' }, h('h2', { id: 'page-h' }, 'This page'));
  if (state.pageError === 'access') {
    sec.append(
      h('p', {}, 'To find addresses, SampForce needs to read the page you are on. It reads a page only when you open this panel, or on every page if you turn on automatic capture below.'),
      h('button', { class: 'primary', type: 'button', onclick: async () => (await chrome.permissions.request(ALL_SITES)) && scan() }, 'Allow page access'),
    );
    return sec;
  }
  if (state.pageError === 'unreadable') {
    sec.append(h('p', { class: 'muted' }, 'SampForce cannot read this page. Open a company website and try again.'), h('button', { type: 'button', onclick: scan }, 'Scan again'));
    return sec;
  }
  if (scanning || !state.page) {
    sec.append(h('p', { class: 'muted' }, 'Reading the page…'));
    return sec;
  }

  const page = state.page;
  const info = new Map((state.lookup?.people ?? []).map((p) => [p.email, p]));
  const company = h('input', { id: 'company', type: 'text', value: state.lookup?.company?.name ?? page.company ?? '' });
  sec.append(h('p', { class: 'muted small' }, page.domain), h('label', { for: 'company' }, 'Company'), company);
  if (state.lookup?.company) sec.append(h('p', { class: 'small muted' }, 'Already in SampForce as a company.'));

  const findRow = h('div', { class: 'row' }, findButton(page.domain));
  if (state.findNote) findRow.append(h('p', { class: 'small', role: 'status', style: 'margin:0' }, state.findNote));

  if (!page.people.length) {
    sec.append(h('p', { class: 'muted' }, 'No email addresses on this page.'), findRow, h('button', { type: 'button', onclick: scan, style: 'margin-top:8px' }, 'Scan again'));
    return sec;
  }

  const rows = page.people.slice(0, 50).map((p, i) => {
    const known = info.get(p.email);
    // Ticked by default: new people at the site's own domain. Other companies and personal mailboxes are left for the person to choose.
    const fresh = !known?.match && !known?.suppressed && !p.personal && p.ownDomain;
    const box = h('input', { type: 'checkbox', id: `p${i}`, checked: fresh, disabled: !!known?.match || !me?.canSave });
    // A name typed here survives the page being read again (the tab finishing loading re-reads it).
    const typed = state.names?.[page.url]?.[p.email];
    const name = h('input', {
      type: 'text', value: typed ?? p.name, placeholder: 'Name', 'aria-label': `Name for ${p.email}`,
      oninput: (e) => { state.names = { [page.url]: { ...(state.names?.[page.url] ?? {}), [p.email]: e.target.value } }; },
    });
    return {
      p, box, name, known,
      el: h('li', {},
        box,
        h('label', { for: `p${i}`, class: 'addr', style: 'margin:0;font-size:13px' }, p.email, statusChip(known, p)),
        h('div', { class: 'name' },
          known?.match
            ? h('a', { href: `${state.conn.baseUrl}/app/${known.match.entity === 'contact' ? 'contacts' : 'leads'}/${known.match.id}`, target: '_blank', rel: 'noopener', class: 'small' }, `Open ${known.match.label} in SampForce`)
            : name,
        ),
      ),
    };
  });
  sec.append(h('p', { class: 'small' }, `${page.people.length} address${page.people.length === 1 ? '' : 'es'} found.`), h('ul', { class: 'people' }, rows.map((r) => r.el)), findRow);

  if (!me?.canSave) {
    sec.append(h('p', { class: 'muted small' }, 'Your role in this workspace can look people up but not save contacts.'));
    return sec;
  }

  let sequence = null;
  if (me.canEnroll && me.sequences.length) {
    sequence = h('select', { id: 'seq' }, h('option', { value: '' }, 'Do not enrol'), me.sequences.map((s) => h('option', { value: s.id }, s.name)));
    sec.append(h('label', { for: 'seq' }, 'Also enrol in a sequence'), sequence);
    if (!me.mailboxConnected) sec.append(h('p', { class: 'small muted' }, 'Enrolling needs your Google or Microsoft mailbox connected in SampForce.'));
  }

  const out = h('div');
  const save = h('button', { class: 'primary', type: 'button' }, 'Save as inbound contacts');
  const update = () => {
    const n = rows.filter((r) => r.box.checked && !r.box.disabled).length;
    save.textContent = n ? `Save ${n} as inbound contact${n === 1 ? '' : 's'}${sequence?.value ? ' and enrol' : ''}` : 'Choose people to save';
    save.disabled = !n || state.busy;
  };
  rows.forEach((r) => r.box.addEventListener('change', update));
  sequence?.addEventListener('change', update);
  update();
  save.addEventListener('click', async () => {
    const chosen = rows.filter((r) => r.box.checked && !r.box.disabled);
    state.busy = true;
    update();
    out.replaceChildren();
    try {
      const res = await call('/extension/capture', {
        method: 'POST',
        body: {
          people: chosen.slice(0, 25).map((r) => ({ email: r.p.email, ...(r.name.value.trim() ? { fullName: r.name.value.trim() } : {}) })),
          companyName: company.value.trim() || undefined,
          website: page.domain,
          sourceUrl: page.url,
          ...(sequence?.value ? { sequenceId: sequence.value } : {}),
        },
      });
      const created = res.results.filter((r) => r.outcome === 'created').length;
      const existing = res.results.filter((r) => r.outcome === 'existing').length;
      const lines = [`Saved ${created} new inbound contact${created === 1 ? '' : 's'}.`];
      if (existing) lines.push(`${existing} already in SampForce.`);
      if (res.enrollment) lines.push(`Enrolled ${res.enrollment.enrolled}${res.enrollment.skipped.length ? `, skipped ${res.enrollment.skipped.length}` : ''}.`);
      state.busy = false;
      await refreshLookup();
      app.querySelector('#page-h')?.parentElement?.append(alertBox('success', lines.join(' ')));
      return;
    } catch (e) {
      out.append(alertBox('error', message(e)));
    }
    state.busy = false;
    update();
  });
  sec.append(out, h('div', { class: 'row end' }, h('button', { type: 'button', onclick: scan }, 'Scan again'), save));
  return sec;
}

// ───── LinkedIn: add the people the person ticks as employees of a company (ADR 0120) ─────

const LI_STATUS = {
  valid: ['Verified', 'ok', 'The company’s mail server accepted this address.'],
  invalid: ['Invalid', 'bad', 'The company’s mail server says this address does not exist.'],
  bounced: ['Invalid', 'bad', 'An email to this address bounced.'],
  catch_all: ['Unverified', 'warn', 'The company accepts every address, so this one cannot be confirmed.'],
  risky: ['Unverified', 'warn', 'The address may not reach anyone.'],
  unknown: ['Unverified', 'warn', 'The mail server could not be asked. Checks need outgoing port 25, which many networks block.'],
};

/** Verified, Unverified or Invalid, as the Email Verifier last saw the address. */
function liEmailChip(info, email) {
  if (!email) return null;
  if (!info?.status) return h('span', { class: 'chip', title: info?.queued ? 'Waiting for the Email Verifier.' : 'Built from the company’s email pattern. Not checked yet.' }, info?.queued ? 'Checking…' : 'Not checked');
  const [label, kind, why] = LI_STATUS[info.status] ?? ['Unverified', 'warn', ''];
  return h('span', { class: `chip ${kind}`, title: why }, label);
}

const LI_EMPTY = {
  company: 'No people on this part of the company page. Open its People tab, scroll to load the people you want, then read the page again.',
  search: 'No people in these results yet. Wait for the results to load, then read the page again.',
  profile: 'SampForce could not read this profile. Wait for it to load, then read the page again.',
  other: 'Open a company’s People tab, a people search, or someone’s profile on LinkedIn, then read the page again.',
};

function liState() {
  if (state.li?.url !== state.page?.url) {
    state.li = { url: state.page?.url, prep: null, error: null, busy: false, ticked: new Set(), unticked: new Set(), edits: new Map(), outcome: null, results: null, q: '', found: null, companyId: null, pattern: '', domain: '', statuses: {}, polling: false, autoDone: false, auto: false, showOthers: false, adding: false, autoTried: new Set() };
  }
  return state.li;
}

/** Asks SampForce which company the page is about and what each person's address would be. */
async function liPrepare(extra = {}) {
  const li = liState();
  li.busy = true;
  li.error = null;
  renderMain();
  try {
    li.prep = await call('/extension/linkedin/prepare', {
      method: 'POST',
      body: {
        ...(li.companyId ? { companyId: li.companyId } : {}),
        company: Object.fromEntries(Object.entries(state.page.company ?? {}).filter(([, v]) => v)),
        people: state.page.people.map((p) => ({ fullName: p.fullName, ...(p.jobTitle ? { jobTitle: p.jobTitle.slice(0, 160) } : {}), ...(p.headline ? { headline: p.headline.slice(0, 300) } : {}), linkedinUrl: p.linkedinUrl })),
        ...(li.pattern ? { pattern: li.pattern } : {}),
        ...(li.domain ? { domain: li.domain } : {}),
        ...extra,
      },
    });
    li.companyId = li.prep.company?.id ?? null;
    for (const p of li.prep.people) if (p.email && p.emailStatus) li.statuses[p.email] = p.emailStatus;
    state.targets = li.prep.targets;
    // Target roles (ADR 0121): the people who match are ticked for the person; the ones they untick stay unticked.
    if (liFiltering()) for (const p of li.prep.people) if (p.target?.isTarget && !p.existing && !li.unticked.has(p.linkedinUrl)) li.ticked.add(p.linkedinUrl);
  } catch (e) {
    li.error = message(e);
  }
  li.busy = false;
  renderMain();
  // "Add matching people straight away": once per reading of the page, when SampForce knows the company.
  // Each person is tried once, so reading the page again while a save is under way never adds anyone twice.
  const prep = li.prep;
  if (prep && !li.error && !li.autoDone && !li.adding && prep.targets?.autoAdd && liFiltering() && li.companyId && prep.canAdd) {
    const fresh = liChosen().filter((p) => !li.autoTried.has(p.linkedinUrl));
    if (!fresh.length) return;
    li.autoDone = true;
    li.auto = true;
    for (const p of fresh) li.autoTried.add(p.linkedinUrl);
    await liAdd(fresh);
  }
}

/** Whether the person has chosen target roles, so only matching people are listed and ticked. */
function liFiltering() {
  const t = state.targets;
  return !!t && (t.keywords.length > 0 || t.excludes.length > 0);
}

async function liSaveTargets(draft) {
  const li = liState();
  li.savingTargets = true;
  li.error = null;
  renderMain();
  try {
    state.targets = await call('/extension/linkedin/targets', { method: 'PUT', body: { keywords: draft.keywords, excludes: draft.excludes, options: state.targets?.options ?? [], autoAdd: draft.autoAdd } });
    state.tedit = null;
    // Ticks follow the new roles: start again from the matches.
    li.ticked = new Set();
    li.unticked = new Set();
    li.autoDone = true;
    li.savingTargets = false;
    return liPrepare();
  } catch (e) {
    li.error = message(e);
  }
  li.savingTargets = false;
  renderMain();
}

/** Opens one of LinkedIn's own searches in the same tab; the panel reads it when it has loaded. */
async function liOpen(url) {
  const tab = await targetTab();
  if (tab?.id) await chrome.tabs.update(tab.id, { url });
}

async function liSearch() {
  const li = liState();
  if (!li.q.trim()) return;
  try {
    li.found = await call(`/extension/linkedin/companies?q=${encodeURIComponent(li.q.trim())}`);
  } catch (e) {
    li.error = message(e);
  }
  renderMain();
}

async function liCreateCompany(name) {
  const li = liState();
  li.busy = true;
  li.error = null;
  renderMain();
  try {
    const c = state.page.company ?? {};
    const created = await call('/extension/linkedin/companies', { method: 'POST', body: { name, ...(c.linkedinUrl ? { linkedinUrl: c.linkedinUrl } : {}), ...(c.website ? { website: c.website } : {}) } });
    li.companyId = created.id;
    li.found = null;
    li.busy = false;
    return liPrepare();
  } catch (e) {
    li.error = message(e);
  }
  li.busy = false;
  renderMain();
}

/** The values the person sees for one row: the page's, or what they typed over them. */
function liRow(p) {
  const li = liState();
  const e = li.edits.get(p.linkedinUrl) ?? {};
  return { jobTitle: e.jobTitle ?? p.jobTitle ?? '', email: e.email ?? p.email ?? '' };
}

function liChosen() {
  const li = liState();
  return (li.prep?.people ?? []).filter((p) => li.ticked.has(p.linkedinUrl) && !p.existing);
}

async function liCheck() {
  const li = liState();
  const emails = [...new Set(liChosen().map((p) => liRow(p).email.trim().toLowerCase()).filter(Boolean))].slice(0, 25);
  if (!emails.length) return;
  li.checking = true;
  li.error = null;
  renderMain();
  try {
    Object.assign(li.statuses, await call('/extension/linkedin/check-emails', { method: 'POST', body: { emails } }));
  } catch (e) {
    li.error = message(e);
  }
  li.checking = false;
  renderMain();
}

/** After saving, follows the Email Verifier until each address has a result (about half a minute at most). */
async function liPoll(emails) {
  const li = liState();
  if (li.polling || !emails.length) return;
  li.polling = true;
  for (let i = 0; i < 10 && state.li === li; i++) {
    await new Promise((r) => globalThis.setTimeout(r, 3000));
    try {
      Object.assign(li.statuses, await call('/extension/linkedin/email-status', { method: 'POST', body: { emails } }));
    } catch {
      break;
    }
    renderMain();
    if (emails.every((e) => li.statuses[e]?.status)) break;
  }
  li.polling = false;
}

async function liAdd(people) {
  const li = liState();
  const all = people ?? liChosen();
  if (!all.length || !li.companyId || li.adding) return;
  li.adding = true;
  li.busy = true;
  li.error = null;
  li.outcome = null;
  renderMain();
  try {
    // SampForce saves up to 25 people per request: a bigger selection goes in turns.
    let res = null;
    for (let i = 0; i < all.length; i += 25) {
      const part = await call('/extension/linkedin/add', {
        method: 'POST',
        body: {
          companyId: li.companyId,
          people: all.slice(i, i + 25).map((p) => {
            const r = liRow(p);
            return { fullName: p.fullName, linkedinUrl: p.linkedinUrl, ...(r.jobTitle.trim() ? { jobTitle: r.jobTitle.trim().slice(0, 160) } : {}), ...(r.email.trim() ? { email: r.email.trim().toLowerCase() } : {}) };
          }),
          ...(li.prep.email.pattern ? { pattern: li.prep.email.pattern } : {}),
          ...(li.prep.email.basedOn ? { basedOn: li.prep.email.basedOn } : {}),
          sourceUrl: state.page.url,
        },
      });
      res = res ? { ...part, results: [...res.results, ...part.results], queued: res.queued + part.queued, checked: res.checked + part.checked } : part;
    }
    li.outcome = res;
    for (const r of res.results) if (r.outcome === 'added') li.ticked.delete(r.linkedinUrl);
    li.busy = false;
    li.adding = false;
    await liPrepare();
    liPoll(res.results.filter((r) => r.outcome === 'added' && r.email).map((r) => r.email));
    return;
  } catch (e) {
    li.error = message(e);
  }
  li.busy = false;
  li.adding = false;
  renderMain();
}

function liOutcome(res) {
  const added = res.results.filter((r) => r.outcome === 'added').length;
  const lines = [`${state.li?.auto ? 'Added automatically: ' : 'Added '}${added} ${added === 1 ? 'person' : 'people'} to ${res.company.name}. They are in its Employees / POCs and in Contacts.`];
  if (res.checked) lines.push(`${res.checked} checked email${res.checked === 1 ? '' : 's'} kept with ${res.checked === 1 ? 'its' : 'their'} result.`);
  if (res.queued) lines.push(`${res.queued} email${res.queued === 1 ? '' : 's'} sent to the Email Verifier.`);
  return lines.join(' ');
}

function linkedinSection(scanning) {
  const me = state.conn.me;
  const sec = h('section', { 'aria-labelledby': 'li-h' }, h('h2', { id: 'li-h' }, 'People on this LinkedIn page'));
  if (scanning || !state.page) {
    sec.append(h('p', { class: 'muted' }, 'Reading the page…'));
    return sec;
  }
  const li = liState();
  const page = state.page;
  sec.append(h('p', { class: 'muted small' }, 'SampForce reads only this page, and saves only the people you tick. Nothing is taken from LinkedIn in the background.'));
  if (!page.people.length) {
    sec.append(h('p', {}, LI_EMPTY[page.kind] ?? LI_EMPTY.other), h('button', { type: 'button', onclick: scan }, 'Read the page again'));
    return sec;
  }
  if (!li.prep && !li.busy && !li.error) {
    li.busy = true;
    globalThis.queueMicrotask(() => liPrepare());
  }
  if (li.error) sec.append(alertBox('error', li.error));
  const prep = li.prep;
  if (!prep) {
    sec.append(li.busy ? h('p', { class: 'muted' }, 'Looking them up in SampForce…') : h('button', { type: 'button', onclick: () => liPrepare() }, 'Try again'));
    return sec;
  }
  if (!me?.linkedin?.canAdd || !prep.canAdd) sec.append(h('p', { class: 'muted small' }, 'Your role can look people up but not add employees to companies.'));

  // ─ Target roles (ADR 0121): only the kinds of people the person wants ─
  sec.append(targetsBox(prep));

  // ─ The company they go to ─
  const options = [...prep.suggestions];
  if (prep.company && !options.some((c) => c.id === prep.company.id)) options.unshift(prep.company);
  for (const c of li.found ?? []) if (!options.some((o) => o.id === c.id)) options.push(c);
  const label = (c) => `${c.leadNumber ? `${c.leadNumber} ` : ''}${c.name}${c.domain ? ` (${c.domain})` : ''}`;
  const pick = h('select', { id: 'li-company' }, h('option', { value: '' }, options.length ? 'Choose a company' : 'No matching company yet'), options.map((c) => h('option', { value: c.id, selected: c.id === li.companyId }, label(c))));
  pick.addEventListener('change', () => {
    li.companyId = pick.value || null;
    li.pattern = '';
    li.domain = '';
    if (li.companyId) liPrepare();
    else renderMain();
  });
  sec.append(h('label', { for: 'li-company' }, 'Add them to company'), pick);
  const why = prep.company?.reasons?.length ? `Matched by its ${prep.company.reasons.map((r) => (r === 'linkedin' ? 'LinkedIn page' : r === 'domain' ? 'website' : 'name')).join(' and ')}.` : '';
  if (why && prep.company?.id === li.companyId) sec.append(h('p', { class: 'small muted' }, why));

  const q = h('input', { id: 'li-q', type: 'text', value: li.q, placeholder: 'Company name or ID' });
  q.addEventListener('input', () => (li.q = q.value));
  q.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    liSearch();
  });
  sec.append(h('label', { for: 'li-q' }, 'Find another company in SampForce'), h('div', { class: 'row' }, h('div', { class: 'grow' }, q), h('button', { type: 'button', onclick: liSearch }, 'Search')));
  if (li.found && !li.found.length) sec.append(h('p', { class: 'small muted' }, 'No company with that name.'));
  const pageName = page.company?.name;
  if (prep.canCreateCompany && pageName && !options.some((c) => c.name.toLowerCase() === pageName.toLowerCase())) {
    sec.append(h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { type: 'button', disabled: li.busy, onclick: () => liCreateCompany(pageName) }, `Create ${pageName} in SampForce`)));
  }

  // ─ How their emails are built ─
  const em = prep.email;
  if (li.companyId) {
    const box = h('div', { class: 'small', style: 'margin-top:10px' });
    if (em.pattern && em.domain) {
      box.append(h('p', { class: 'small' }, `Emails are built as ${em.pattern.replace(/[{}]/g, '')}@${em.domain}${em.basedOn ? `, learned from ${em.basedOn}` : em.patternSource === 'chosen' ? ' (your choice)' : ''}. They are not on LinkedIn, so check them before you rely on them.`));
    } else {
      box.append(h('p', { class: 'small' }, em.domain ? `SampForce does not know how ${prep.company?.name ?? 'this company'} writes email addresses yet. Choose a pattern, or save one real address for an employee in SampForce first.` : 'This company has no website or email domain in SampForce. Enter its email domain and choose a pattern to build addresses.'));
    }
    const pat = h('select', { id: 'li-pattern' }, h('option', { value: '' }, em.patternSource === 'detected' ? 'As learned' : 'Choose a pattern'), PATTERNS.map((p) => h('option', { value: p, selected: p === (li.pattern || (em.patternSource === 'chosen' ? em.pattern : '')) }, p.replace(/[{}]/g, ''))));
    const dom = h('input', { id: 'li-domain', type: 'text', value: li.domain || em.domain || '', placeholder: 'company.com' });
    box.append(
      h('div', { class: 'row' },
        h('div', { class: 'grow' }, h('label', { for: 'li-pattern' }, 'Email pattern'), pat),
        h('div', { class: 'grow' }, h('label', { for: 'li-domain' }, 'Email domain'), dom),
      ),
      h('div', { class: 'row end', style: 'margin-top:6px' }, h('button', { type: 'button', disabled: li.busy, onclick: () => { li.pattern = pat.value; li.domain = dom.value.trim().toLowerCase() === em.domain ? '' : dom.value.trim().toLowerCase(); li.edits.forEach((e) => delete e.email); liPrepare(); } }, 'Build emails')),
    );
    sec.append(box);
  }

  const filtering = liFiltering();
  const wanted = (p) => !filtering || p.target?.isTarget;
  const listed = prep.people.filter((p) => wanted(p) || li.showOthers);
  const skipped = prep.people.length - prep.people.filter(wanted).length;

  // ─ The people: with target roles, the matching ones are ticked; otherwise none until the person ticks them ─
  const rows = listed.map((p) => {
    const i = prep.people.indexOf(p);
    const r = liRow(p);
    const box = h('input', { type: 'checkbox', id: `li${i}`, checked: li.ticked.has(p.linkedinUrl), disabled: !!p.existing || !prep.canAdd });
    box.addEventListener('change', () => {
      if (box.checked) {
        li.ticked.add(p.linkedinUrl);
        li.unticked.delete(p.linkedinUrl);
      } else {
        li.ticked.delete(p.linkedinUrl);
        li.unticked.add(p.linkedinUrl);
      }
      update();
    });
    const shown = page.people.find((x) => x.linkedinUrl === p.linkedinUrl);
    const edit = (field) => (ev) => li.edits.set(p.linkedinUrl, { ...(li.edits.get(p.linkedinUrl) ?? {}), [field]: ev.target.value });
    const title = h('input', { type: 'text', value: r.jobTitle, placeholder: 'Designation', 'aria-label': `Designation for ${p.fullName}`, oninput: edit('jobTitle') });
    const email = h('input', { type: 'email', value: r.email, placeholder: 'Email (optional)', 'aria-label': `Email for ${p.fullName}`, oninput: edit('email') });
    const status = liEmailChip(li.statuses[r.email.trim().toLowerCase()], r.email.trim());
    const note = p.emailState === 'taken' ? 'The built address already belongs to someone in SampForce, so it is left out.' : p.emailState === 'missing_name' ? 'The pattern needs a last name, which this person does not show.' : null;
    return {
      p, box,
      el: h('li', {},
        box,
        h('label', { for: `li${i}`, class: 'addr', style: 'margin:0;font-size:13px' }, p.fullName, p.existing ? h('span', { class: 'chip ok' }, 'Already in SampForce') : null, status),
        filtering ? targetChips(p.target) : null,
        h('div', { class: 'name' },
          p.existing
            ? p.existing.visible
              ? h('a', { href: `${state.conn.baseUrl}/app/contacts/${p.existing.id}`, target: '_blank', rel: 'noopener', class: 'small' }, `Open ${p.existing.name}${p.existing.company ? ` at ${p.existing.company.name}` : ''} in SampForce`)
              : h('span', { class: 'small muted' }, `Saved as ${p.existing.name}${p.existing.company ? ` at ${p.existing.company.name}` : ''} by a colleague.`)
            : [title, h('div', { style: 'margin-top:4px' }, email)],
          shown?.headline ? h('p', { class: 'small muted', style: 'margin:4px 0 0' }, shown.headline) : null,
          note && !p.existing ? h('p', { class: 'small muted', style: 'margin:4px 0 0' }, note) : null,
        ),
      ),
    };
  });
  const count = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const summary = filtering
    ? `${prep.people.length - skipped} of ${count(prep.people.length)} on this page ${prep.people.length - skipped === 1 ? 'matches' : 'match'} your target roles and ${prep.people.length - skipped === 1 ? 'is' : 'are'} ticked.${skipped ? ` ${count(skipped)} skipped.` : ''}`
    : `${count(prep.people.length)} on this page. Tick the ones you want.`;
  sec.append(h('p', { class: 'small', role: 'status' }, summary));
  if (filtering && skipped) {
    sec.append(
      h('button', { type: 'button', class: 'link', 'aria-expanded': li.showOthers ? 'true' : 'false', onclick: () => { li.showOthers = !li.showOthers; renderMain(); } }, li.showOthers ? 'Hide the people who do not match' : `Show the ${count(skipped)} who do not match`),
    );
  }
  if (rows.length) sec.append(h('ul', { class: 'people', 'aria-label': filtering ? 'People matching your target roles' : 'People on this page' }, rows.map((x) => x.el)));
  else if (filtering) sec.append(h('p', { class: 'muted small' }, 'Nobody on this part of the page matches. Scroll LinkedIn to load more people, open a role search below, or change your target roles.'));

  const out = h('div');
  if (li.outcome) {
    out.append(alertBox('success', liOutcome(li.outcome)));
    const notes = li.outcome.results.filter((r) => r.outcome !== 'added');
    if (notes.length) out.append(h('ul', { class: 'log small', 'aria-label': 'Not added' }, notes.map((r) => h('li', {}, `${r.name}: ${r.message ?? 'not added'}`))));
  }
  const check = h('button', { type: 'button', onclick: liCheck });
  const add = h('button', { class: 'primary', type: 'button', onclick: () => { li.auto = false; liAdd(); } });
  const company = options.find((c) => c.id === li.companyId);
  function update() {
    const chosen = liChosen();
    const withEmail = chosen.filter((p) => liRow(p).email.trim()).length;
    check.textContent = li.checking ? 'Checking emails…' : withEmail ? `Check ${withEmail} email${withEmail === 1 ? '' : 's'}` : 'Check emails';
    check.disabled = !withEmail || li.checking || li.busy;
    check.hidden = !me?.linkedin?.canAdd;
    add.textContent = !chosen.length ? (filtering ? 'No matches ticked' : 'Tick people to add') : !company ? 'Choose a company first' : `Add ${chosen.length} ${filtering ? (chosen.length === 1 ? 'match' : 'matches') : ''} to ${company.name}`.replace('  ', ' ');
    add.disabled = !chosen.length || !company || li.busy || !prep.canAdd;
  }
  update();
  sec.append(out, h('div', { class: 'row end' }, h('button', { type: 'button', onclick: scan }, 'Read the page again'), check, add));
  if (filtering) sec.append(h('p', { class: 'muted small', style: 'margin-top:8px' }, 'LinkedIn shows people a few at a time. Scroll down or go to the next page of results, then read the page again: SampForce picks the matching people from what has loaded.'));
  return sec;
}

const ROLE_OPTIONS = ['Director', 'Founder', 'CEO', 'Owner', 'Partner', 'Vice President', 'Head of', 'Business Development', 'Sales', 'Project Management', 'Research', 'Market Research', 'Insights', 'Healthcare', 'Pharma', 'Consumer', 'Strategy', 'Procurement', 'Operations', 'Marketing', 'Analytics', 'Product', 'Account Management', 'Client Services'];
const EXCLUDE_OPTIONS = ['Accounts', 'Finance', 'IT', 'Software Engineer', 'Software Developer', 'Graphic Design', 'HR', 'Recruiter', 'Talent Acquisition', 'Payroll', 'Admin', 'Intern', 'Student'];

/** Why a person is listed or skipped: the target roles found in their designation or headline. */
function targetChips(t) {
  if (!t) return null;
  const wrap = h('div', { class: 'name small' });
  if (t.excludedBy?.length) wrap.append(h('span', { class: 'chip bad', style: 'margin-left:0' }, `Skipped: ${t.excludedBy.join(', ')}`));
  else if (t.matched?.length) wrap.append(h('span', { class: 'chip ok', style: 'margin-left:0' }, `Matches ${t.matched.join(', ')}`));
  else if (!t.isTarget) wrap.append(h('span', { class: 'chip', style: 'margin-left:0' }, 'No target role'));
  return wrap;
}

/** One keyword list as removable chips, with a field that suggests the ready-made options. */
function keywordEditor(id, label, list, options, onChange) {
  const chips = h('div', { class: 'row', style: 'gap:6px' }, list.map((k) => h('span', { class: 'kw' }, k, h('button', { type: 'button', class: 'x', 'aria-label': `Remove ${k}`, onclick: () => onChange(list.filter((x) => x !== k)) }, '×'))));
  const dl = `${id}-options`;
  const input = h('input', { id, type: 'text', list: dl, placeholder: 'Choose or type a keyword', maxlength: '60' });
  const addIt = () => {
    const v = input.value.trim().replace(/\s+/g, ' ');
    if (!v || list.some((k) => k.toLowerCase() === v.toLowerCase()) || list.length >= 30) return;
    onChange([...list, v]);
  };
  input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ',') return;
    ev.preventDefault();
    addIt();
  });
  input.addEventListener('change', () => {
    // Picking an option from the list adds it at once.
    if (options.some((o) => o.toLowerCase() === input.value.trim().toLowerCase())) addIt();
  });
  return h('div', {},
    h('label', { for: id }, label),
    list.length ? chips : null,
    h('div', { class: 'row', style: 'margin-top:6px' }, h('div', { class: 'grow' }, input), h('button', { type: 'button', onclick: addIt }, 'Add')),
    h('datalist', { id: dl }, options.filter((o) => !list.some((k) => k.toLowerCase() === o.toLowerCase())).map((o) => h('option', { value: o }))),
  );
}

/** The person's target roles: shown as chips, edited in place, with LinkedIn's own searches for them. */
function targetsBox(prep) {
  const li = liState();
  const t = state.targets ?? prep.targets ?? { keywords: [], excludes: [], options: [], autoAdd: false };
  const box = h('div', { class: 'targets', role: 'group', 'aria-labelledby': 'tr-h' }, h('h3', { id: 'tr-h' }, 'Target roles'));
  if (state.tedit) {
    const d = state.tedit;
    const own = t.options ?? [];
    box.append(
      h('p', { class: 'small muted' }, 'Only people whose designation or LinkedIn headline contains one of these words are picked. Leave it empty to list everyone.'),
      keywordEditor('tr-want', 'People I want', d.keywords, [...ROLE_OPTIONS, ...own], (v) => { d.keywords = v; renderMain(); }),
      keywordEditor('tr-skip', 'Never add (wins over the wanted words)', d.excludes, [...EXCLUDE_OPTIONS, ...own], (v) => { d.excludes = v; renderMain(); }),
      h('label', { class: 'switch', style: 'margin-top:10px' },
        h('input', { type: 'checkbox', checked: d.autoAdd, onchange: (ev) => (d.autoAdd = ev.target.checked) }),
        h('span', {}, 'Add matching people as soon as I open a LinkedIn page, when SampForce knows the company'),
      ),
      h('div', { class: 'row end', style: 'margin-top:8px' },
        h('button', { type: 'button', onclick: () => { state.tedit = null; renderMain(); } }, 'Cancel'),
        h('button', { type: 'button', class: 'primary', disabled: li.savingTargets, onclick: () => liSaveTargets(d) }, li.savingTargets ? 'Saving…' : 'Save target roles'),
      ),
    );
    return box;
  }
  if (!t.keywords.length && !t.excludes.length) {
    box.append(h('p', { class: 'small' }, 'Choose the kinds of people you want, such as Director, Founder, Healthcare or Business Development. SampForce then picks only them from LinkedIn pages and skips everyone else.'));
  } else {
    if (t.keywords.length) box.append(h('p', { class: 'small', style: 'margin-bottom:4px' }, 'Wanted: '), h('div', { class: 'row', style: 'gap:6px' }, t.keywords.map((k) => h('span', { class: 'kw' }, k))));
    if (t.excludes.length) box.append(h('p', { class: 'small', style: 'margin:8px 0 4px' }, 'Never: '), h('div', { class: 'row', style: 'gap:6px' }, t.excludes.map((k) => h('span', { class: 'kw no' }, k))));
    if (t.autoAdd) box.append(h('p', { class: 'small muted', style: 'margin-top:8px' }, 'Matching people are added as soon as a page is read.'));
  }
  box.append(h('div', { class: 'row end', style: 'margin-top:8px' }, h('button', { type: 'button', onclick: () => { state.tedit = { keywords: [...t.keywords], excludes: [...t.excludes], autoAdd: t.autoAdd }; renderMain(); } }, t.keywords.length || t.excludes.length ? 'Change target roles' : 'Choose target roles')));

  const s = prep.searches;
  if (s && (s.peopleTab.length || s.all)) {
    box.append(h('p', { class: 'small', style: 'margin:10px 0 4px' }, 'Find more of them on LinkedIn (opens in this tab):'));
    const links = h('div', { class: 'row', style: 'gap:6px' });
    for (const x of s.peopleTab) links.append(h('button', { type: 'button', class: 'small', onclick: () => liOpen(x.url), title: `Search ${prep.company?.name ?? 'the company'}’s People tab for ${x.keyword}` }, x.keyword));
    if (s.all) links.append(h('button', { type: 'button', class: 'small', onclick: () => liOpen(s.all) }, 'All roles in one search'));
    box.append(links);
  }
  return box;
}

// ───── Prospects at this company (Part 2: prospect discovery) ─────

const EMAIL_STATUS = { valid: 'Verified', risky: 'Risky', catch_all: 'Accept-all domain', invalid: 'Invalid', unknown: 'Not verified', bounced: 'Bounced', needs_verification: 'Needs verification' };
const STATUS_KIND = { valid: 'ok', invalid: 'bad', bounced: 'bad', risky: 'warn', catch_all: 'warn' };

/** Prospect state belongs to one company domain; moving to another site starts again. */
function prospectState(domain) {
  if (state.prospects?.domain !== domain) state.prospects = { domain, result: null, lists: null, usage: null, busy: false, error: null, outcome: null, titles: '', unticked: new Set(), dest: null, newName: `${domain} prospects`, sequenceId: '' };
  return state.prospects;
}

async function loadLists(ps) {
  try {
    const [lists, usage] = await Promise.all([call('/extension/prospect-lists'), call('/extension/prospects/usage')]);
    ps.lists = lists;
    ps.usage = usage;
  } catch (e) {
    ps.lists = [];
    ps.error = message(e);
  }
  renderMain();
}

async function discover(ps) {
  ps.busy = true;
  ps.error = null;
  ps.outcome = null;
  renderMain();
  try {
    ps.unticked = new Set();
    ps.result = await call('/extension/prospects/discover', { method: 'POST', body: { domain: ps.domain, titles: ps.titles.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10) } });
    ps.usage = ps.result.usage;
  } catch (e) {
    ps.error = message(e);
  }
  ps.busy = false;
  renderMain();
}

function outcomeText(res) {
  const n = (o) => res.results.filter((r) => r.outcome === o).length;
  const where = res.destination.type === 'crm' ? 'the CRM as inbound contacts' : res.destination.name;
  const lines = [`Added ${n('added')} to ${where}.`];
  if (n('duplicate')) lines.push(`${n('duplicate')} already in that list.`);
  if (n('existing')) lines.push(`${n('existing')} already in SampForce.`);
  if (n('skipped')) lines.push(`${n('skipped')} skipped.`);
  if (res.enrollment) lines.push(`Enrolled ${res.enrollment.enrolled} in the sequence.`);
  return lines.join(' ');
}

function prospectsSection() {
  const me = state.conn.me;
  const domain = state.page?.domain;
  if (!domain || state.pageError || !me?.prospects?.canSearch) return null;
  const ps = prospectState(domain);
  if (ps.lists === null && me.prospects.canRead) {
    ps.lists = [];
    loadLists(ps);
  }
  const sec = h('section', { 'aria-labelledby': 'prospects-h' }, h('h2', { id: 'prospects-h' }, `Prospects at ${domain}`));
  sec.append(h('p', { class: 'muted small' }, 'People at this company from your data provider (Apollo.io). SampForce does not read them from this page.'));
  const titles = h('input', { id: 'titles', type: 'text', value: ps.titles, placeholder: 'Head of Operations, VP Sales' });
  titles.addEventListener('input', () => (ps.titles = titles.value));
  sec.append(
    h('label', { for: 'titles' }, 'Job titles (optional)'),
    titles,
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => discover(ps), disabled: ps.busy }, ps.busy && !ps.result ? 'Searching…' : `Find prospects at ${domain}`)),
  );
  if (ps.usage) sec.append(h('p', { class: 'small muted' }, `Provider calls in the last 24 hours: ${ps.usage.used} of ${ps.usage.limit}.`));
  if (ps.error) sec.append(alertBox('error', ps.error));

  const r = ps.result;
  if (r) {
    if (r.mode === 'mock') sec.append(h('p', { class: 'alert warn', role: 'note' }, r.notice));
    else if (r.notice) sec.append(h('p', { class: 'small muted' }, r.notice));
    if (!r.people.length) sec.append(h('p', { class: 'muted' }, 'No people found at this company.'));
  }
  if (r?.people.length) {
    const rows = r.people.map((p, i) => {
      const box = h('input', { type: 'checkbox', id: `pr${i}`, checked: !ps.unticked.has(p.providerId) });
      box.addEventListener('change', () => (box.checked ? ps.unticked.delete(p.providerId) : ps.unticked.add(p.providerId)));
      const status = p.email ? (EMAIL_STATUS[p.emailStatus] ?? 'Not verified') : 'Email not revealed';
      return {
        p, box,
        el: h('li', {},
          box,
          h('label', { for: `pr${i}`, class: 'addr', style: 'margin:0;font-size:13px' },
            p.fullName,
            p.sample ? h('span', { class: 'chip warn' }, 'Sample') : null,
            h('span', { class: `chip ${p.email ? (STATUS_KIND[p.emailStatus] ?? '') : ''}` }, status),
          ),
          h('div', { class: 'name small muted' }, [p.title, p.companyName].filter(Boolean).join(' · ') + (p.email ? ` · ${p.email}` : '')),
        ),
      };
    });
    sec.append(h('ul', { class: 'people', 'aria-label': 'Prospects found' }, rows.map((x) => x.el)));

    const dest = h('select', { id: 'dest' });
    if (me.prospects.canSave) {
      for (const l of ps.lists ?? []) dest.append(h('option', { value: `list:${l.id}` }, `List: ${l.name}`));
      dest.append(h('option', { value: 'new' }, 'A new prospect list'));
    }
    if (me.canSave) dest.append(h('option', { value: 'crm' }, 'The CRM, as inbound contacts'));
    if (ps.dest && [...dest.options].some((o) => o.value === ps.dest)) dest.value = ps.dest;
    const newName = h('input', { id: 'newlist', type: 'text', value: ps.newName });
    newName.addEventListener('input', () => (ps.newName = newName.value));
    const newWrap = h('div', {}, h('label', { for: 'newlist' }, 'New list name'), newName);
    let sequence = null;
    const seqWrap = h('div');
    if (me.canEnroll && me.sequences.length) {
      sequence = h('select', { id: 'pseq' }, h('option', { value: '' }, 'Do not enrol'), me.sequences.map((s) => h('option', { value: s.id, selected: s.id === ps.sequenceId }, s.name)));
      sequence.addEventListener('change', () => (ps.sequenceId = sequence.value));
      seqWrap.append(h('label', { for: 'pseq' }, 'Also enrol in a sequence'), sequence);
    }
    const reveal = h('input', { type: 'checkbox', id: 'reveal', checked: true });
    const go = h('button', { class: 'primary', type: 'button' });
    const update = () => {
      ps.dest = dest.value;
      newWrap.hidden = dest.value !== 'new';
      seqWrap.hidden = dest.value !== 'crm';
      const n = rows.filter((x) => x.box.checked).length;
      go.textContent = n ? `Import ${n}` : 'Choose people to import';
      go.disabled = !n || ps.busy || !dest.value;
    };
    [dest, ...rows.map((x) => x.box)].forEach((el) => el.addEventListener('change', update));
    sec.append(
      h('label', { for: 'dest' }, 'Import to'),
      dest,
      newWrap,
      seqWrap,
      h('label', { class: 'switch', for: 'reveal' }, reveal, h('span', {}, 'Find their email addresses (one provider call each)')),
    );
    if (!dest.options.length) sec.append(h('p', { class: 'muted small' }, 'Your role can search but not save prospects or contacts.'));
    const out = h('div');
    if (ps.outcome) {
      out.append(alertBox('success', outcomeText(ps.outcome)));
      const notes = ps.outcome.results.filter((x) => x.reason);
      if (notes.length) out.append(h('ul', { class: 'log small', 'aria-label': 'Import notes' }, notes.map((x) => h('li', {}, `${x.name}: ${x.reason}`))));
      if (ps.outcome.destination.type === 'list') {
        out.append(h('p', { class: 'small' }, h('a', { href: `${state.conn.baseUrl}/app/prospects/${ps.outcome.destination.id}`, target: '_blank', rel: 'noopener' }, `Open ${ps.outcome.destination.name} in SampForce`)));
      }
    }
    go.addEventListener('click', async () => {
      const chosen = rows.filter((x) => x.box.checked).map((x) => x.p).slice(0, 25);
      const destination = dest.value === 'crm'
        ? { type: 'crm', ...(sequence?.value ? { sequenceId: sequence.value } : {}) }
        : dest.value === 'new'
          ? { type: 'new_list', name: newName.value.trim() || `${domain} prospects` }
          : { type: 'list', listId: dest.value.slice(5) };
      ps.busy = true;
      ps.error = null;
      update();
      try {
        ps.outcome = await call('/extension/prospects/import', { method: 'POST', body: { people: chosen, revealEmails: reveal.checked, destination, sourceUrl: state.page.url } });
        ps.usage = ps.outcome.usage;
        if (ps.outcome.destination.type === 'list') ps.dest = `list:${ps.outcome.destination.id}`;
        ps.busy = false;
        await loadLists(ps);
        return;
      } catch (e) {
        ps.error = message(e);
      }
      ps.busy = false;
      renderMain();
    });
    update();
    sec.append(out, h('div', { class: 'row end' }, go));
  }

  if (ps.lists?.length) {
    sec.append(
      h('h3', { id: 'lists-h' }, 'Your prospect lists'),
      h('ul', { class: 'log', 'aria-labelledby': 'lists-h' }, ps.lists.slice(0, 5).map((l) => h('li', {}, h('a', { href: `${state.conn.baseUrl}/app/prospects/${l.id}`, target: '_blank', rel: 'noopener' }, l.name), ` · ${l.prospects} ${l.prospects === 1 ? 'person' : 'people'}`))),
    );
  }
  return sec;
}

function autoSection() {
  const sec = h('section', { 'aria-labelledby': 'auto-h' }, h('h2', { id: 'auto-h' }, 'Automatic capture'));
  const box = h('input', { type: 'checkbox', id: 'auto' });
  const log = h('div');
  chrome.storage.local.get(['autoCapture', 'autoLog', 'autoCount']).then(({ autoCapture, autoLog = [], autoCount }) => {
    box.checked = !!autoCapture;
    const todayCount = autoCount?.day === new Date().toISOString().slice(0, 10) ? autoCount.count : 0;
    if (autoCapture) log.append(h('p', { class: 'small muted' }, `${todayCount} saved today (at most 100 a day).`));
    const recent = autoLog.filter((l) => l.created.length).slice(0, 5);
    if (recent.length) {
      log.append(h('p', { class: 'small', style: 'margin-top:8px' }, 'Recently saved automatically:'), h('ol', { class: 'log' }, recent.map((l) => h('li', {}, `${l.created.map((c) => c.label).join(', ')} · ${l.company || new URL(l.url).hostname}`))));
    }
  });
  box.addEventListener('change', async () => {
    if (box.checked && !(await chrome.permissions.request(ALL_SITES))) {
      box.checked = false;
      return;
    }
    await chrome.storage.local.set({ autoCapture: box.checked });
    renderMain();
  });
  sec.append(
    h('label', { class: 'switch', for: 'auto' }, box,
      h('span', {}, 'Save new people automatically as I browse. Only addresses at the website’s own domain are saved, never personal mailboxes such as Gmail, and never anyone already in SampForce or on the do-not-email list.'),
    ),
    log,
  );
  if (!state.conn.me?.canSave) box.disabled = true;
  return sec;
}

async function disconnect() {
  // End the connection in SampForce too; if SampForce cannot be reached, it still lapses on its own.
  await call('/extension/disconnect', { method: 'POST' }).catch(() => {});
  await chrome.storage.local.remove(['token', 'me', 'autoCapture']);
  state = { conn: null, page: null, lookup: null, error: null, result: null, busy: false, prospects: null, li: null };
  renderConnect();
}

// Follow the person between tabs.
chrome.tabs.onActivated.addListener(() => state.conn?.me && !pinnedTab && scan());
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.status === 'complete' && state.conn?.me && (pinnedTab ? id === pinnedTab : tab.active)) scan();
});

start();
