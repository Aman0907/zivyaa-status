/* Zivyaa's status page — reads Upptime's record live from GitHub (see index.html). Plain JavaScript, no build step,
   no third-party code: the page must open even when everything else is down.

   What it reads, and why from there:
   - history/summary.json (raw.githubusercontent.com): every line's name, slug and minutes down per day — the 90-day
     bars. Upptime's Summary CI writes it.
   - history/<slug>.yml (raw): the line's state right now — Uptime CI rewrites it the moment a check changes.
   - issues labelled `status` (an incident: Upptime opens one when a line goes down, closes it when it is back; one can
     also be opened by hand) and `maintenance` (scheduled work, start/end in an HTML comment), with their comments as
     the updates. Only text written by the repository's owner or collaborators is shown: the repository is public and
     anybody may comment on an issue, so a stranger's comment must never appear on Zivyaa's status page. */
(() => {
  'use strict';
  const REPO = 'Aman0907/zivyaa-status';
  const RAW = `https://raw.githubusercontent.com/${REPO}/master/`;
  const API = `https://api.github.com/repos/${REPO}/`;
  const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
  const PAST_DAYS = 15;
  const IST = 'Asia/Kolkata';
  const $ = (id) => document.getElementById(id);

  // ---- small helpers ------------------------------------------------------------------------------------------------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  /** Markdown as Upptime and a person write it in an issue — bold, code, links, line breaks — and nothing else. */
  function md(text) {
    let s = esc(String(text ?? '').replace(/<!--[\s\S]*?-->/g, '').trim());
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, t, u) => `<a href="${u}" rel="noopener">${t}</a>`);
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    return s.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');
  }
  const fmtTime = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';
  const istDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: IST }); // YYYY-MM-DD in India time
  const fmtDay = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const minutesWords = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
  /** Upptime's history file is flat `key: value` lines. */
  const flatYaml = (text) => Object.fromEntries(String(text).split('\n').map((l) => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
  const maintMeta = (body) => {
    const m = String(body || '').match(/<!--([\s\S]*?)-->/);
    if (!m) return null;
    const meta = flatYaml(m[1]);
    const list = (v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
    return meta.start && meta.end ? { start: meta.start, end: meta.end, down: list(meta.expectedDown), degraded: list(meta.expectedDegraded) } : null;
  };

  async function getJson(url) {
    const r = await fetch(url, { cache: 'no-cache', headers: url.startsWith(API) ? { Accept: 'application/vnd.github+json' } : {} });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  }
  async function getText(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.text();
  }

  // ---- bars (Atlassian's uptime showcase) ----------------------------------------------------------------------------
  /** Green at 0 minutes, amber from the first minute, through orange, full red from 60 minutes. Grey: no data. */
  function barColour(minutes) {
    if (minutes == null) return 'var(--none)';
    if (minutes <= 0) return 'var(--ok)';
    if (minutes >= 60) return 'var(--major)';
    return minutes < 20 ? 'var(--some)' : 'var(--mid)';
  }
  const daysShown = () => (window.matchMedia('(max-width: 560px)').matches ? 30 : 90);
  function lastDays(n) {
    const out = [];
    const today = new Date();
    for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i)).toISOString().slice(0, 10));
    return out;
  }

  // ---- state ---------------------------------------------------------------------------------------------------------
  let lines = [];          // [{name, slug, group, label, status, since, daily}]
  let incidents = [];      // trusted issues labelled status
  let maints = [];         // trusted issues labelled maintenance, with meta
  const comments = new Map(); // issue number -> {at: updated_at, list}
  let issuesError = false;

  async function loadLines() {
    const summary = await getJson(`${RAW}history/summary.json?t=${Date.now()}`);
    const files = await Promise.all(summary.map((s) => getText(`${RAW}history/${s.slug}.yml?t=${Date.now()}`).then(flatYaml).catch(() => ({}))));
    lines = summary.map((s, i) => {
      const [group, label] = s.name.includes(' · ') ? s.name.split(' · ') : ['Zivyaa', s.name];
      return { name: s.name, slug: s.slug, group, label, status: files[i].status || s.status, since: files[i].startTime || null, daily: s.dailyMinutesDown || {} };
    });
  }

  async function loadIssues() {
    try {
      const [st, mt] = await Promise.all([
        getJson(`${API}issues?labels=status&state=all&per_page=50&sort=created&direction=desc`),
        getJson(`${API}issues?labels=maintenance&state=all&per_page=30&sort=created&direction=desc`),
      ]);
      const trusted = (i) => !i.pull_request && TRUSTED.has(i.author_association);
      incidents = st.filter(trusted);
      maints = mt.filter(trusted).map((i) => ({ ...i, meta: maintMeta(i.body) })).filter((i) => i.meta);
      const horizon = Date.now() - PAST_DAYS * 864e5;
      const need = [...incidents, ...maints].filter((i) => (i.state === 'open' || Date.parse(i.created_at) >= horizon) && i.comments > 0).slice(0, 12);
      await Promise.all(need.map(async (i) => {
        const have = comments.get(i.number);
        if (have && have.at === i.updated_at) return;
        const list = await getJson(`${i.comments_url}?per_page=50`);
        comments.set(i.number, { at: i.updated_at, list: list.filter((c) => TRUSTED.has(c.author_association)) });
      }));
      issuesError = false;
    } catch (e) {
      issuesError = true; // GitHub's hourly limit for one visitor, or GitHub itself — the bars still show
    }
  }

  // ---- render --------------------------------------------------------------------------------------------------------
  const now = () => Date.now();
  const maintNow = (m) => m.state === 'open' && Date.parse(m.meta.start) <= now() && now() <= Date.parse(m.meta.end);
  function lineState(l) {
    const inMaint = maints.some((m) => maintNow(m) && (m.meta.down.includes(l.slug) || m.meta.degraded.includes(l.slug)));
    if (inMaint && l.status !== 'up') return 'maintenance';
    return l.status === 'down' ? 'down' : l.status === 'degraded' ? 'degraded' : 'up';
  }
  const STATE_WORDS = { up: 'Operational', degraded: 'Degraded performance', down: 'Outage', maintenance: 'Under maintenance' };

  function renderBanner() {
    const b = $('banner');
    if (!lines.length) { b.className = 'banner unknown'; $('banner-text').textContent = 'The status could not be loaded just now — please try again in a minute.'; return; }
    const states = lines.map(lineState);
    const down = states.filter((s) => s === 'down').length;
    let cls = '', text = 'All systems operational';
    if (down && down === states.length) { cls = 'major'; text = 'Major outage — we are working on it'; }
    else if (down) { cls = 'partial'; text = 'Partial outage — we are working on it'; }
    else if (states.includes('degraded')) { cls = 'degraded'; text = 'Some systems are slower than usual'; }
    else if (states.includes('maintenance')) { cls = 'degraded'; text = 'Scheduled maintenance in progress'; }
    b.className = `banner ${cls}`;
    $('banner-text').textContent = text;
  }

  function renderLines() {
    const n = daysShown();
    $('days-n').textContent = String(n); // 30 on a phone, as Statuspage trims its bars on a narrow screen
    const days = lastDays(n);
    const groups = [];
    for (const l of lines) {
      let g = groups.find((x) => x.name === l.group);
      if (!g) groups.push((g = { name: l.group, lines: [] }));
      g.lines.push(l);
    }
    $('components').innerHTML = groups.map((g) => `<div class="group"><h3>${esc(g.name === 'Works' ? 'Zivyaa Works' : g.name)}</h3>${g.lines.map((l) => {
      const startDay = l.since ? l.since.slice(0, 10) : null;
      let downMin = 0, watched = 0;
      const bars = days.map((d) => {
        const known = startDay && d >= startDay;
        const m = known ? Number(l.daily[d] || 0) : null;
        if (known) { watched++; downMin += m; }
        return `<button type="button" data-day="${d}" data-min="${m == null ? '' : m}" data-name="${esc(l.label)}" style="background:${barColour(m)}" aria-label="${esc(l.label)}, ${fmtDay(d)}: ${m == null ? 'no data' : m === 0 ? 'no downtime' : minutesWords(m) + ' down'}"></button>`;
      }).join('');
      const pct = watched ? (100 * (1 - downMin / (watched * 1440))).toFixed(2) + ' % uptime' : 'no data yet';
      const st = lineState(l);
      return `<div class="comp"><div class="comp-row"><span class="comp-name">${esc(l.label)}</span><span class="state ${st}">${STATE_WORDS[st]}</span></div>
        <div class="bars">${bars}</div>
        <div class="bars-foot"><span>${n} days ago</span><span class="pct"><span>${pct}</span></span><span>Today</span></div></div>`;
    }).join('')}</div>`).join('');
  }

  function updatesHtml(issue) {
    const list = (comments.get(issue.number)?.list || []).slice().reverse(); // newest first, as Statuspage does
    const first = `<div class="update"><span class="label">${issue.labels.some((x) => x.name === 'maintenance') ? 'Scheduled' : 'Investigating'}</span>${md(issue.body) || ''}<span class="t">${fmtTime(issue.created_at)}</span></div>`;
    const later = list.map((c) => `<div class="update">${md(c.body)}<span class="t">${fmtTime(c.created_at)}</span></div>`).join('');
    return later + first;
  }
  const affected = (issue) => lines.filter((l) => issue.labels.some((x) => x.name === l.slug)).map((l) => l.label);

  function renderActive() {
    const open = incidents.filter((i) => i.state === 'open');
    const box = $('active');
    box.hidden = !open.length;
    box.innerHTML = open.map((i) => {
      const a = affected(i);
      return `<article class="incident"><h3>${esc(i.title.replace(/^[^\w(]+/u, ''))}</h3><p class="when">Ongoing · started ${fmtTime(i.created_at)}${a.length ? ' · affects ' + esc(a.join(', ')) : ''}</p>${updatesHtml(i)}</article>`;
    }).join('');
  }

  function renderMaintenance() {
    const upcoming = maints.filter((m) => m.state === 'open' && Date.parse(m.meta.end) >= now());
    const box = $('maintenance');
    box.hidden = !upcoming.length;
    box.innerHTML = upcoming.map((m) => {
      const live = maintNow(m);
      const a = lines.filter((l) => m.meta.down.includes(l.slug) || m.meta.degraded.includes(l.slug)).map((l) => l.label);
      return `<article class="incident maint"><h3>${live ? 'In progress: ' : 'Scheduled: '}${esc(m.title)}</h3><p class="when">${fmtTime(m.meta.start)} to ${fmtTime(m.meta.end)}${a.length ? ' · affects ' + esc(a.join(', ')) : ''}</p>${updatesHtml(m)}</article>`;
    }).join('');
  }

  function renderPast() {
    if (issuesError && !incidents.length && !maints.length) {
      $('past').innerHTML = '<p class="muted pad">The incident history could not be loaded just now (GitHub limits how often one visitor may ask). The bars above are up to date; please look again in a few minutes.</p>';
      return;
    }
    const days = [];
    for (let i = 0; i < PAST_DAYS; i++) days.push(istDay(Date.now() - i * 864e5));
    const items = [...incidents.filter((i) => i.state === 'closed'), ...maints.filter((m) => m.state === 'closed' || Date.parse(m.meta.end) < now())];
    $('past').innerHTML = days.map((d) => {
      const today = items.filter((i) => istDay(i.created_at) === d);
      const body = today.length ? today.map((i) => {
        const isMaint = i.labels.some((x) => x.name === 'maintenance');
        const a = affected(i);
        return `<article class="incident ${isMaint ? 'maint' : 'resolved'}"><h3>${esc(i.title.replace(/^[^\w(]+/u, ''))}</h3><p class="when">${isMaint ? 'Completed' : 'Resolved'}${i.closed_at ? ' ' + fmtTime(i.closed_at) : ''}${a.length ? ' · affected ' + esc(a.join(', ')) : ''}</p>${updatesHtml(i)}</article>`;
      }).join('') : '<p class="none-text">No incidents reported.</p>';
      return `<div class="day"><h3>${fmtDay(d)}</h3>${body}</div>`;
    }).join('');
  }

  function renderAll() {
    renderBanner();
    renderActive();
    renderMaintenance();
    if (lines.length) renderLines();
    drawSystems();
    renderPast();
    $('updated').textContent = `Last refreshed ${fmtTime(new Date().toISOString())}. This page refreshes itself every minute.`;
  }

  // ---- the bar's tooltip -----------------------------------------------------------------------------------------------
  function tip(e) {
    const btn = e.target.closest('.bars button');
    const t = $('tip');
    if (!btn) { t.hidden = true; return; }
    const m = btn.dataset.min;
    const day = btn.dataset.day;
    const hits = incidents.filter((i) => istDay(i.created_at) === day && i.labels.some((x) => lines.some((l) => l.label === btn.dataset.name && l.slug === x.name)));
    t.innerHTML = `<b>${fmtDay(day)}</b>${m === '' ? 'Not monitored yet' : Number(m) === 0 ? 'No downtime recorded' : esc(minutesWords(Number(m))) + ' of downtime'}${hits.length ? '<br>' + hits.map((i) => esc(i.title.replace(/^[^\w(]+/u, ''))).join('<br>') : ''}`;
    t.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = t.offsetWidth;
    t.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    t.style.top = `${Math.max(8, r.top - t.offsetHeight - 8)}px`;
  }
  document.addEventListener('mouseover', tip);
  document.addEventListener('focusin', tip);
  document.addEventListener('click', tip);
  document.addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });

  // ---- refresh: the state every minute (raw files, no limit), the incidents every 5 minutes (GitHub's API limit) ------
  let lastIssues = 0;
  async function tick() {
    const jobs = [loadLines().catch(() => {})];
    if (Date.now() - lastIssues > 5 * 60e3) { lastIssues = Date.now(); jobs.push(loadIssues()); }
    await Promise.all(jobs);
    renderAll();
  }
  // ---- subscribe by e-mail (zivyaa.co.in/api/status — the website's server, apart from Zivyaa's machine) --------------
  const SUB_API = 'https://zivyaa.co.in/api/status';
  let systemsDrawn = false;
  function drawSystems() {
    if (systemsDrawn || !lines.length) return;
    systemsDrawn = true;
    $('sub-systems').innerHTML = lines.map((l) => `<label><input type="checkbox" value="${esc(l.slug)}" checked> ${esc(l.group === 'Works' ? 'Works · ' + l.label : l.label)}</label>`).join('');
  }
  $('sub-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('sub-msg');
    const say = (text, ok) => { msg.textContent = text; msg.className = `msg ${ok ? 'ok' : 'err'}`; };
    const email = $('sub-email').value.trim();
    const components = [...document.querySelectorAll('#sub-systems input:checked')].map((i) => i.value);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say('Please type a valid e-mail address.');
    if (!components.length) return say('Tick at least one system.');
    if (!$('sub-consent').checked) return say('Please tick the box to agree to the e-mails.');
    $('sub-btn').disabled = true;
    try {
      const r = await fetch(SUB_API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'subscribe', email, components, consent: true, website: $('sub-website').value }) });
      const out = await r.json().catch(() => ({}));
      if (r.ok) { say(`Check ${email}: we sent a link to confirm. Nothing is sent until you click it.`, true); $('sub-form').reset(); systemsDrawn = false; drawSystems(); }
      else say(out.error || 'Subscribing did not work just now. Please try again in a few minutes.');
    } catch {
      say('Subscribing did not work just now. Please try again in a few minutes.');
    } finally {
      $('sub-btn').disabled = false;
    }
  });

  let width = window.innerWidth;
  window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - width) > 40) { width = window.innerWidth; if (lines.length) renderLines(); } });
  tick();
  setInterval(tick, 60e3);
})();
