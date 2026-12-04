/* Zivyaa's status page — the certificate (see index.html), filled live from Upptime's record on GitHub. Plain
   JavaScript, no build step, no third-party code: the page must open even when everything else is down.

   What it reads, and why from there:
   - history/summary.json (raw.githubusercontent.com): every service's name, slug and minutes down per day (the bars).
   - history/<slug>.yml (raw): the service's state right now — Uptime CI rewrites it the moment a check changes.
   - issues labelled `status` (an incident: Upptime opens one when a service goes down and closes it when it is back;
     one can also be opened by hand) and `maintenance` (scheduled work, start/end in an HTML comment), with their
     comments as the updates. ONLY words written by the repository's owner or collaborators are shown or counted: the
     repository is public and anybody may comment on an issue.

   The undertaking's scores are counted from those incidents, never typed in:
   I.   told within 30 minutes — the issue's opening time against the start of the trouble (`<!-- started: ISO -->` in
        the issue body when it began before it was noticed; otherwise the opening itself, which Upptime does within
        5 minutes of the failed check);
   II.  an update at least every hour — no gap longer than 60 minutes between the opening, each update and the close;
   III. the write-up within 5 working days of the close — a comment that is the write-up (its first line says
        "Write-up" or "Postmortem"). Counted once those 5 days are over or the write-up is in.
   With no incident yet, each seal says so instead of showing a score. */
(() => {
  'use strict';
  const REPO = 'Aman0907/zivyaa-status';
  const RAW = `https://raw.githubusercontent.com/${REPO}/master/`;
  const API = `https://api.github.com/repos/${REPO}/`;
  const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
  const WINDOW_DAYS = 90;
  const IST = 'Asia/Kolkata';
  const $ = (id) => document.getElementById(id);
  // The names people know, by Upptime's slug — site/names.json, one list for this page, manage.html and the mails.
  let NAMES = {};


  // ---- helpers ------------------------------------------------------------------------------------------------------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function md(text) {
    let s = esc(String(text ?? '').replace(/<!--[\s\S]*?-->/g, '').trim());
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, t, u) => `<a href="${u}" rel="noopener">${t}</a>`);
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    return s.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');
  }
  const fmt = (iso, o) => new Date(iso).toLocaleString('en-IN', { timeZone: IST, ...o });
  const fmtTime = (iso) => fmt(iso, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';
  // Days are India's (IST, UTC+5:30, no daylight saving): a bar is one Indian day, midnight to midnight (Aman, 04-12).
  const IST_MS = 330 * 60e3;
  const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
  const fmtDay = (ymd) => new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
  const mins = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
  const words = (m) => (m >= 1440 ? `${Math.round(m / 144) / 10} days` : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
  const flatYaml = (text) => Object.fromEntries(String(text).split('\n').map((l) => l.match(/^\s*(\w+):\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
  const meta = (body) => { const m = String(body || '').match(/<!--([\s\S]*?)-->/); return m ? flatYaml(m[1]) : {}; };
  const list = (v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
  const title = (t) => String(t || '').replace(/^[^\p{L}\p{N}(]+/u, '').trim();
  /** Working days (Mon–Fri, India time) after `from` until `to`. */
  function workingDaysBetween(from, to) {
    let n = 0; const d = new Date(Date.parse(from));
    while (true) { d.setUTCDate(d.getUTCDate() + 1); if (d.getTime() > Date.parse(to)) break; const w = new Date(d.toLocaleString('en-US', { timeZone: IST })).getDay(); if (w !== 0 && w !== 6) n++; }
    return n;
  }
  function addWorkingDays(from, k) { const d = new Date(Date.parse(from)); while (k > 0) { d.setUTCDate(d.getUTCDate() + 1); const w = new Date(d.toLocaleString('en-US', { timeZone: IST })).getDay(); if (w !== 0 && w !== 6) k--; } return d.toISOString(); }
  // Every read gives up after 15 seconds, so a slow or blocked GitHub shows "could not be read" instead of hanging on "Checking…".
  async function getJson(url) { const r = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(15e3), headers: url.startsWith(API) ? { Accept: 'application/vnd.github+json' } : {} }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); }
  async function getText(url) { const r = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(15e3) }); if (!r.ok) throw new Error(`${r.status}`); return r.text(); }

  // ---- the paper and the seals --------------------------------------------------------------------------------------
  // The paper's fine-line pattern is a static file (paper.svg) so it is there at the first paint, not drawn later.
  const edge = (n) => { let e = ''; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, r = i % 2 ? 54 : 58; e += (i ? 'L' : 'M') + (60 + Math.cos(a) * r).toFixed(1) + ' ' + (60 + Math.sin(a) * r).toFixed(1); } return e + 'Z'; };
  /** The day's seal: words round the whole circle, set inside the ring and stretched to exactly its length. */
  function seal(id, color, ring, centre) {
    const R = 37.5, L = (2 * Math.PI * R).toFixed(1);
    return `<defs><path id="${id}" d="M60 60 m-${R} 0 a${R} ${R} 0 1 1 ${2 * R} 0 a${R} ${R} 0 1 1 -${2 * R} 0"/></defs><path d="${edge(48)}" fill="${color}"/><circle cx="60" cy="60" r="47" fill="none" stroke="#fdfcf7" stroke-width="1.5"/>
      <text font-family="Inter, sans-serif" font-size="7.6" font-weight="600" fill="#fdfcf7"><textPath href="#${id}" textLength="${L}" lengthAdjust="spacing">${ring}</textPath></text>${centre}`;
  }
  /** A promise's seal: one line on the top arc, one on the bottom, both upright, between two rings. */
  function sealArc(id, color, top, bottom, centre) {
    const T = 'font-family="Inter, sans-serif" font-size="8" font-weight="700" letter-spacing="1.4" fill="#fdfcf7" text-anchor="middle"';
    return `<defs><path id="${id}t" d="M21 60 A39 39 0 0 1 99 60"/><path id="${id}b" d="M17.5 60 A42.5 42.5 0 0 0 102.5 60"/></defs>
      <path d="${edge(40)}" fill="${color}"/><circle cx="60" cy="60" r="48" fill="none" stroke="#fdfcf7" stroke-width="1.4"/><circle cx="60" cy="60" r="31" fill="none" stroke="#fdfcf7" stroke-width="1.2"/>
      <text ${T}><textPath href="#${id}t" startOffset="50%">${top}</textPath></text><text ${T}><textPath href="#${id}b" startOffset="50%">${bottom}</textPath></text>
      <circle cx="17.5" cy="60" r="1.8" fill="#fdfcf7"/><circle cx="102.5" cy="60" r="1.8" fill="#fdfcf7"/>${centre}`;
  }

  // ---- data -----------------------------------------------------------------------------------------------------------
  let lines = [], incidents = [], maints = [], issuesError = false;
  const comments = new Map();
  async function loadLines() {
    if (!Object.keys(NAMES).length) NAMES = await getJson('names.json').catch(() => ({}));
    const summary = await getJson(`${RAW}history/summary.json?t=${Date.now()}`);
    const files = await Promise.all(summary.map((s) => getText(`${RAW}history/${s.slug}.yml?t=${Date.now()}`).then(flatYaml).catch(() => ({}))));
    lines = summary.map((s, i) => { const n = NAMES[s.slug] || [s.name.replace(/^.*· /, ''), '', s.name]; return { slug: s.slug, name: n[0], hindi: n[1], help: n[2], status: files[i].status || s.status, since: files[i].startTime || null, daily: s.dailyMinutesDown || {}, tDay: Number(s.timeDay) || 0, tWeek: Number(s.timeWeek) || 0 }; });
    // In the order of NAMES (sign-in first, the website last); a service not named there comes after them.
    const order = Object.keys(NAMES).filter((k) => !k.startsWith('_')), at = (slug) => (order.includes(slug) ? order.indexOf(slug) : order.length);
    lines.sort((a, b) => at(a.slug) - at(b.slug));
  }
  async function loadIssues() {
    try {
      const [st, mt] = await Promise.all([getJson(`${API}issues?labels=status&state=all&per_page=100&sort=created&direction=desc`), getJson(`${API}issues?labels=maintenance&state=all&per_page=30&sort=created&direction=desc`)]);
      const trusted = (i) => !i.pull_request && TRUSTED.has(i.author_association);
      const since = Date.now() - WINDOW_DAYS * 864e5;
      incidents = st.filter(trusted).filter((i) => Date.parse(i.created_at) >= since);
      maints = mt.filter(trusted).map((i) => ({ ...i, m: meta(i.body) })).filter((i) => i.m.start && i.m.end);
      await Promise.all([...incidents, ...maints.filter((x) => x.state === 'open')].filter((i) => i.comments > 0).slice(0, 20).map(async (i) => {
        const have = comments.get(i.number); if (have && have.at === i.updated_at) return;
        const all = await getJson(`${i.comments_url}?per_page=100`);
        comments.set(i.number, { at: i.updated_at, list: all.filter((c) => TRUSTED.has(c.author_association)) });
      }));
      issuesError = false;
    } catch { issuesError = true; }
  }

  // ---- the promises, counted ------------------------------------------------------------------------------------------
  const isWriteUp = (c) => /^\s*(\*\*)?\s*(write-?up|postmortem)\b/i.test(c.body || '');
  function clock(i) {
    const cs = (comments.get(i.number)?.list || []);
    const start = meta(i.body).started && !isNaN(Date.parse(meta(i.body).started)) ? meta(i.body).started : i.created_at;
    const told = mins(start, i.created_at);
    const end = i.state === 'closed' ? i.closed_at : new Date().toISOString();
    const marks = [i.created_at, ...cs.filter((c) => !isWriteUp(c)).map((c) => c.created_at).filter((t) => Date.parse(t) <= Date.parse(end)), end].map(Date.parse).sort((a, b) => a - b);
    let gap = 0; for (let k = 1; k < marks.length; k++) gap = Math.max(gap, (marks[k] - marks[k - 1]) / 60000);
    const wu = cs.find((c) => isWriteUp(c) && i.closed_at && Date.parse(c.created_at) >= Date.parse(i.closed_at));
    let write = null; // null = not due yet
    if (i.state === 'closed') {
      const due = addWorkingDays(i.closed_at, 5);
      if (wu) write = { kept: Date.parse(wu.created_at) <= Date.parse(due), days: workingDaysBetween(i.closed_at, wu.created_at) };
      else if (Date.now() > Date.parse(due)) write = { kept: false, missing: true };
      else write = { pending: true, due };
    }
    return { told, fixed: i.state === 'closed' ? mins(i.created_at, i.closed_at) : null, gap: Math.round(gap), write };
  }
  function scores() {
    const c = incidents.map(clock);
    const tally = (xs) => ({ k: xs.filter(Boolean).length, n: xs.length });
    return [tally(c.map((x) => x.told <= 30)), tally(c.map((x) => x.gap <= 60)), tally(c.filter((x) => x.write && !x.write.pending).map((x) => x.write.kept))];
  }

  // ---- render ---------------------------------------------------------------------------------------------------------
  const maintNow = (m) => m.state === 'open' && Date.parse(m.m.start) <= Date.now() && Date.now() <= Date.parse(m.m.end);
  function lineState(l) {
    const inMaint = maints.some((m) => maintNow(m) && [...list(m.m.expectedDown), ...list(m.m.expectedDegraded)].includes(l.slug));
    if (inMaint && l.status !== 'up') return 'maintenance';
    return l.status === 'down' ? 'down' : l.status === 'degraded' ? 'degraded' : 'up';
  }
  const STATE = { up: 'Normal', degraded: 'Slow', down: 'Not working', maintenance: 'Maintenance' };
  const bar = (m) => (m == null ? 'var(--none)' : m <= 0 ? 'var(--teal-l)' : m >= 60 ? 'var(--red)' : 'var(--amber)');

  function renderHead() {
    const now = new Date().toISOString();
    const states = lines.map(lineState), down = lines.filter((l, i) => states[i] === 'down'), slow = lines.filter((l, i) => states[i] === 'degraded');
    const ok = lines.length && !down.length && !slow.length;
    $('frame').parentElement.classList.toggle('trouble', !ok);
    const date = fmt(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), time = fmt(now, { hour: 'numeric', minute: '2-digit', hour12: true });
    if (!lines.length) { $('h1').textContent = 'The record could not be read just now'; $('h1hi').textContent = 'कृपया एक मिनट बाद फिर देखें'; $('decl').textContent = 'GitHub, where our monitoring record lives, did not answer. Please look again in a minute.'; return; }
    if (ok) {
      $('h1').textContent = 'All systems are working'; $('h1hi').textContent = 'सेवा स्वास्थ्य प्रमाण — सब ठीक';
      $('decl').innerHTML = `This certifies that on <b>${esc(date)}, at ${esc(time)} IST</b>, every live Zivyaa service answered the checks made every five minutes from outside our own servers.`;
    } else {
      const bad = [...down, ...slow].map((l) => l.name).join(', ');
      $('h1').textContent = down.length ? (down.length === lines.length ? 'Zivyaa is not working' : 'Some services are not working') : 'Some services are slow';
      $('h1hi').textContent = down.length ? 'कुछ सेवाएँ अभी नहीं चल रहीं — हम ठीक कर रहे हैं' : 'कुछ सेवाएँ धीमी हैं — हम देख रहे हैं';
      $('decl').innerHTML = `On <b>${esc(date)}, at ${esc(time)} IST</b>: <b>${esc(bad)}</b> ${down.length + slow.length > 1 ? 'are' : 'is'} not answering as it should. We are on it; every update appears below.`;
    }
    const day = fmt(now, { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
    $('seal').innerHTML = ok ? seal('rp', '#0f8f86', `ZIVYAA · VERIFIED · ${day} ·`, '<path d="M47 61l9 9 17-19" stroke="#fdfcf7" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>')
      : seal('rp', '#c88a00', `ZIVYAA · UNDER REVIEW · ${day} ·`, '<path d="M60 44v20" stroke="#fdfcf7" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="75" r="3.6" fill="#fdfcf7"/>');
    $('seal').setAttribute('aria-label', ok ? `Verified ${day}` : `Under review ${day}`);
    const ist = new Date(new Date(now).toLocaleString('en-US', { timeZone: IST }));
    $('ref').textContent = `ZV/SH/${ist.getFullYear()}-${String(ist.getMonth() + 1).padStart(2, '0')}-${String(ist.getDate()).padStart(2, '0')}/${String(ist.getHours()).padStart(2, '0')}${String(ist.getMinutes()).padStart(2, '0')}`;
    $('updated').textContent = 'Refreshes itself every minute';
  }

  function updates(i) {
    const cs = (comments.get(i.number)?.list || []).slice().reverse();
    return cs.map((c) => `<div class="upd">${md(c.body)}<span class="t">${fmtTime(c.created_at)}</span></div>`).join('') + `<div class="upd">${md(i.body) || 'We are looking into it.'}<span class="t">${fmtTime(i.created_at)}</span></div>`;
  }
  const affects = (i) => lines.filter((l) => (i.labels || []).some((x) => x.name === l.slug)).map((l) => l.name);
  function renderNow() {
    const open = incidents.filter((i) => i.state === 'open');
    $('active').hidden = !open.length;
    $('active').innerHTML = open.map((i) => `<h3>${esc(title(i.title))}</h3><p class="when">Started ${fmtTime(i.created_at)}${affects(i).length ? ' · ' + esc(affects(i).join(', ')) : ''}</p>${updates(i)}`).join('<hr>');
    const soon = maints.filter((m) => m.state === 'open' && Date.parse(m.m.end) >= Date.now());
    $('maintenance').hidden = !soon.length;
    $('maintenance').innerHTML = soon.map((m) => { const a = lines.filter((l) => [...list(m.m.expectedDown), ...list(m.m.expectedDegraded)].includes(l.slug)).map((l) => l.name);
      return `<h3>${maintNow(m) ? 'Maintenance in progress' : 'Planned maintenance'}: ${esc(title(m.title))}</h3><p class="when">${fmtTime(m.m.start)} to ${fmtTime(m.m.end)}${a.length ? ' · ' + esc(a.join(', ')) : ''}</p>${updates(m)}`; }).join('<hr>');
  }

  function lastDays(n) { const out = [], today = Date.parse(`${istDay(Date.now())}T00:00:00+05:30`); for (let i = n - 1; i >= 0; i--) out.push(istDay(today - i * 864e5)); return out; }
  /**
   * Minutes down per Indian day for one service, from its incidents (each from its start — `started` when written, else
   * when it was opened — to its close, or now), cut at IST midnights. Upptime's own daily numbers are UTC days; these are
   * the same incidents counted on India's calendar. Without the incidents (GitHub's API unreachable) Upptime's are shown.
   */
  function dailyIst(slug) {
    const out = {};
    for (const i of incidents) {
      if (!(i.labels || []).some((x) => (typeof x === 'string' ? x : x.name) === slug)) continue;
      const started = meta(i.body).started, s0 = Date.parse(started && !isNaN(Date.parse(started)) ? started : i.created_at);
      const e0 = i.state === 'closed' ? Date.parse(i.closed_at) : Date.now();
      for (let t = s0; t < e0;) {
        const day = istDay(t), next = Date.parse(`${day}T00:00:00+05:30`) + 864e5, upto = Math.min(e0, next);
        out[day] = (out[day] || 0) + Math.round((upto - t) / 60e3); t = upto;
      }
    }
    return out;
  }
  // "What it covers" opens a line under the service on a click or a tap — a hover-only tooltip never shows on a phone.
  // Which are open is kept across the page's refresh every minute.
  const covOpen = new Set();
  addEventListener('click', (e) => {
    const c = e.target.closest && e.target.closest('button[data-cov]'); if (!c) return;
    const id = c.dataset.cov, open = !covOpen.has(id); open ? covOpen.add(id) : covOpen.delete(id);
    c.setAttribute('aria-expanded', String(open)); $('cov-' + id).hidden = !open;
  });
  // How many days of bars: the visitor's choice (7 / 30 / 90); before a choice, 90 on a wide screen and 30 on a phone,
  // where 90 bars would be too thin to tap. Kept for this browser only.
  let range = null;
  try { const r = Number(localStorage.getItem('zv-range')); if ([7, 30, 90].includes(r)) range = r; } catch { /* no storage */ }
  const days0 = () => range || (matchMedia('(max-width: 560px)').matches ? 30 : 90);
  function markRange() { document.querySelectorAll('[data-range]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.range) === days0()))); }
  addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button[data-range]'); if (!b) return;
    range = Number(b.dataset.range); try { localStorage.setItem('zv-range', String(range)); } catch { /* no storage */ }
    renderEntries();
  });
  // A response time in seconds, as people say it: 0.16 s, 1.0 s.
  const secs = (ms) => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`;
  function renderEntries() {
    markRange();
    if (!lines.length) return;
    const n = days0(), days = lastDays(n);
    $('entries').innerHTML = lines.map((l) => {
      const st = lineState(l), from = l.since ? istDay(Date.parse(l.since)) : null, daily = issuesError ? l.daily : dailyIst(l.slug); let lost = 0, watched = 0;
      const bars = days.map((d) => { const known = from && d >= from, m = known ? Number(daily[d] || 0) : null; if (known) { watched++; lost += m; }
        return `<button type="button" data-day="${d}" data-min="${m == null ? '' : m}" data-name="${esc(l.name)}" style="background:${bar(m)}" aria-label="${esc(l.name)}, ${fmtDay(d)}: ${m == null ? 'not monitored yet' : m ? m + ' minutes down' : 'no downtime'}"></button>`; }).join('');
      const pct = watched ? `${(100 * (1 - lost / (watched * 1440))).toFixed(2)} % uptime` : 'not monitored yet';
      return `<div class="e"><div class="r"><h2>${esc(l.name)}${l.hindi ? `<small lang="hi">${esc(l.hindi)}</small>` : ''}</h2><span class="st ${st}">${STATE[st]}</span></div>
        <div class="bars">${bars}</div><div class="meta"><span>${n} days · ${pct}${from ? ` · watched since ${fmtDay(from)}` : ''}</span><button type="button" class="cov" aria-expanded="${covOpen.has(l.slug)}" aria-controls="cov-${esc(l.slug)}" data-cov="${esc(l.slug)}">What it covers</button></div>
        ${l.tDay ? `<p class="resp">Average response ${secs(l.tDay)} over 24 hours · ${secs(l.tWeek || l.tDay)} over 7 days</p>` : ''}
        <p class="covtxt" id="cov-${esc(l.slug)}"${covOpen.has(l.slug) ? '' : ' hidden'}>${esc(l.help)}</p></div>`;
    }).join('');
  }

  const CLAUSES = [['We tell you within 30 minutes of a problem.', 'गड़बड़ होने के 30 मिनट के भीतर आपको बताएँगे।'], ['We update you at least every hour until it is fixed.', 'ठीक होने तक कम से कम हर घंटे ख़बर देंगे।'], ['We publish what happened, and what we changed, within 5 working days.', '5 कामकाजी दिनों में पूरा हिसाब और सुधार बताएँगे।']];
  function renderClauses() {
    const sc = issuesError && !incidents.length ? null : scores();
    $('clauses').innerHTML = CLAUSES.map(([en, hi], i) => {
      const s = sc && sc[i];
      const centre = !s || !s.n ? '<text x="60" y="66" text-anchor="middle" font-family="Cormorant Garamond, serif" font-weight="700" font-size="26" fill="#fdfcf7">—</text>'
        : `<text x="60" y="69" text-anchor="middle" font-family="Cormorant Garamond, serif" font-weight="700" font-size="28" fill="#fdfcf7">${s.k}/${s.n}</text>`;
      const bottom = !s ? 'RECORD LOADING' : !s.n ? 'NO INCIDENTS YET' : `${s.k} OF ${s.n} TIMES`;
      const label = !s || !s.n ? 'No incidents yet, so nothing to keep score of' : `Kept ${s.k} of ${s.n} times`;
      return `<li><div><b>${en}</b><span class="hi" lang="hi">${hi}</span></div><svg class="kept" viewBox="0 0 120 120" role="img" aria-label="${label}">${sealArc('kc' + i, s && s.n && s.k < s.n ? '#c88a00' : '#1f5fbf', 'PROMISE KEPT', bottom, centre)}</svg></li>`;
    }).join('');
  }

  function renderRegister() {
    if (issuesError && !incidents.length) { $('past').innerHTML = '<p class="muted">The register could not be read just now (GitHub limits how often one visitor may ask). Please look again in a few minutes.</p>'; return; }
    if (!incidents.length) { $('past').innerHTML = '<p class="muted">No incidents in the last 90 days.</p>'; return; }
    $('past').innerHTML = incidents.map((i) => {
      const c = clock(i), a = affects(i);
      const chips = [`<span class="chip${c.told > 30 ? ' miss' : ''}">Told in ${words(c.told)}</span>`,
        c.fixed == null ? '<span class="chip miss">Still open</span>' : `<span class="chip">Fixed in ${words(c.fixed)}</span>`,
        `<span class="chip${c.gap > 60 ? ' miss' : ''}">Longest wait for news ${words(c.gap)}</span>`,
        !c.write ? '' : c.write.pending ? `<span class="chip">Write-up due by ${fmt(c.write.due, { day: 'numeric', month: 'short' })}</span>` : c.write.missing ? '<span class="chip miss">Write-up missing</span>' : `<span class="chip${c.write.kept ? '' : ' miss'}">Write-up in ${c.write.days} working day${c.write.days === 1 ? '' : 's'}</span>`].join('');
      return `<div class="reg"><div class="d">${fmt(i.created_at, { day: 'numeric', month: 'long', year: 'numeric' })}<small>${fmt(i.created_at, { hour: '2-digit', minute: '2-digit', hour12: false })}${i.closed_at ? '–' + fmt(i.closed_at, { hour: '2-digit', minute: '2-digit', hour12: false }) : ''} IST${a.length ? ' · ' + esc(a.join(', ')) : ''}</small></div>
        <p><b>${esc(title(i.title))}</b></p><div class="chips">${chips}</div></div>`;
    }).join('');
  }

  function renderAll() { renderHead(); renderNow(); renderEntries(); renderClauses(); renderRegister(); drawSystems(); }

  // ---- subscribe by e-mail: the status machine's API (status-api.zivyaa.co.in), apart from Zivyaa's main machine ------
  const SUB_API = 'https://status-api.zivyaa.co.in';
  let systemsDrawn = false;
  function drawSystems() {
    if (systemsDrawn || !lines.length) return;
    systemsDrawn = true;
    const everyone = NAMES._everyone || [];
    $('sub-systems').innerHTML = lines.filter((l) => !everyone.includes(l.slug)).map((l) => `<label><input type="checkbox" value="${esc(l.slug)}" checked> ${esc(l.name)}</label>`).join('')
      + lines.filter((l) => everyone.includes(l.slug)).map((l) => `<p class="notice">${esc(l.name)} (signing in) is behind every product, so its problems reach every subscriber.</p>`).join('');
  }
  $('sub-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const say = (text, ok) => { $('sub-msg').textContent = text; $('sub-msg').className = `msg ${ok ? 'ok' : 'err'}`; };
    const email = $('sub-email').value.trim();
    const boxes = [...document.querySelectorAll('#sub-systems input')], picked = boxes.filter((i) => i.checked).map((i) => i.value);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say('Please type a valid e-mail address.');
    if (!picked.length) return say('Tick at least one system.');
    if (!$('sub-consent').checked) return say('Please tick the box to agree to the e-mails.');
    $('sub-btn').disabled = true;
    try {
      // Every system ticked is sent as "all", so a system added later reaches them too.
      const r = await fetch(`${SUB_API}/subscribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, systems: picked.length === boxes.length ? [] : picked }) });
      const out = await r.json().catch(() => ({}));
      if (r.ok) { say(`Check ${email}: we sent a link to confirm. Nothing is sent until you click it.`, true); $('sub-form').reset(); systemsDrawn = false; drawSystems(); }
      else say(out.error || 'Subscribing did not work just now. Please try again in a few minutes.');
    } catch { say('Subscribing did not work just now. Please try again in a few minutes.'); }
    finally { $('sub-btn').disabled = false; }
  });

  // ---- a bar's day, on hover, focus or tap ------------------------------------------------------------------------------
  function tip(e) {
    const b = e.target.closest && e.target.closest('.bars button'), t = $('tip');
    if (!b) { t.hidden = true; return; }
    const m = b.dataset.min;
    t.innerHTML = `<b>${esc(b.dataset.name)} · ${fmtDay(b.dataset.day)}</b>${m === '' ? 'Not monitored yet' : Number(m) ? `${words(Number(m))} down` : 'No downtime'}`;
    t.hidden = false;
    const r = b.getBoundingClientRect(), w = t.offsetWidth;
    t.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    t.style.top = `${Math.max(8, r.top - t.offsetHeight - 8)}px`;
  }
  addEventListener('mouseover', tip); addEventListener('focusin', tip); addEventListener('click', tip);
  addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });

  // ---- refresh: the state every minute (raw files), the incidents every 5 minutes (GitHub's API limit) -------------------
  let lastIssues = 0;
  async function tick() {
    const jobs = [loadLines().catch(() => {})];
    if (Date.now() - lastIssues > 5 * 60e3) { lastIssues = Date.now(); jobs.push(loadIssues()); }
    await Promise.all(jobs); renderAll();
  }
  let width = innerWidth;
  addEventListener('resize', () => { if (Math.abs(innerWidth - width) > 40) { width = innerWidth; renderEntries(); } });
  tick(); setInterval(tick, 60e3);
})();
