/**
 * Writes today's state into the page itself, so what reads only HTML — a search engine, an AI assistant asked about the
 * page, a link preview in WhatsApp or Slack — sees the status and not "Reading the live record…" (Aman, 2026-12-04: Google's
 * AI mode saw nothing). The way Atlassian Statuspage and GitHub's status page serve it: the state is in the HTML; the
 * script then keeps it fresh every minute (status.js redraws the same places).
 *
 * Run by .github/workflows/zivyaa-page.yml after every check (Uptime CI) and on every change of the page:
 *   node site/prerender.mjs <the page folder>      reads history/ and site/names.json from the checkout, and the
 *                                                  incidents from GitHub's API (GITHUB_TOKEN; read only)
 * Only the owner's and collaborators' incidents are shown — status.js's own rule — and nothing here can fail the
 * publish: without the API the page is written without its register lines, as status.js would show it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] || '_page';
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ist = (d, o) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...o });

const names = JSON.parse(readFileSync('site/names.json', 'utf8'));
const summary = JSON.parse(readFileSync('history/summary.json', 'utf8'));
const statusOf = (slug) => { try { return (readFileSync(`history/${slug}.yml`, 'utf8').match(/^status:\s*(\w+)/m) || [])[1] || 'up'; } catch { return 'up'; } };
const order = Object.keys(names).filter((k) => !k.startsWith('_'));
const at = (slug) => (order.includes(slug) ? order.indexOf(slug) : order.length);
const lines = summary.map((s) => ({ slug: s.slug, name: names[s.slug]?.[0] || s.name.replace(/^.*· /, ''), hindi: names[s.slug]?.[1] || '', status: statusOf(s.slug), uptime: s.uptimeMonth || s.uptime }))
  .sort((a, b) => at(a.slug) - at(b.slug));

let incidents = [];
try {
  const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY || 'Aman0907/zivyaa-status'}/issues?labels=status&state=all&per_page=30&sort=created&direction=desc`, {
    headers: { Accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
    signal: AbortSignal.timeout(20e3),
  });
  if (r.ok) incidents = (await r.json()).filter((i) => !i.pull_request && TRUSTED.has(i.author_association) && Date.parse(i.created_at) > Date.now() - 90 * 864e5);
} catch { /* the register is left to the script */ }

const STATE = { up: 'Normal', degraded: 'Slow', down: 'Not working' };
const down = lines.filter((l) => l.status === 'down'), slow = lines.filter((l) => l.status === 'degraded');
const now = new Date();
const when = `${ist(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, at ${ist(now, { hour: 'numeric', minute: '2-digit', hour12: true })} IST`;
const h1 = !down.length && !slow.length ? 'All systems are working' : down.length ? (down.length === lines.length ? 'Zivyaa is not working' : 'Some services are not working') : 'Some services are slow';
const hi = !down.length && !slow.length ? 'सेवा स्वास्थ्य प्रमाण — सब ठीक' : 'कुछ सेवाएँ अभी ठीक से नहीं चल रहीं — हम ठीक कर रहे हैं';
const decl = !down.length && !slow.length
  ? `This certifies that on <b>${esc(when)}</b>, every live Zivyaa service answered the checks made every five minutes from outside our own servers.`
  : `On <b>${esc(when)}</b>: <b>${esc([...down, ...slow].map((l) => l.name).join(', '))}</b> ${down.length + slow.length > 1 ? 'are' : 'is'} not answering as it should. We are on it; every update appears below.`;
const entries = lines.map((l) => `<div class="e"><div class="r"><h2>${esc(l.name)}${l.hindi ? `<small lang="hi">${esc(l.hindi)}</small>` : ''}</h2><span class="st ${esc(l.status)}">${STATE[l.status] || 'Normal'}</span></div><div class="meta"><span>${esc(l.uptime)} uptime over 30 days</span></div></div>`).join('');
const past = incidents.length
  ? incidents.slice(0, 10).map((i) => `<div class="reg"><div class="d">${esc(ist(i.created_at, { day: 'numeric', month: 'long', year: 'numeric' }))}</div><p><b>${esc(String(i.title).replace(/^[^\p{L}\p{N}(]+/u, ''))}</b>${i.state === 'closed' ? ' — resolved' : ' — ongoing'}</p></div>`).join('')
  : '<p class="muted">No incidents in the last 90 days.</p>';
const description = `${h1} — Zivyaa's live service status, as of ${when}. ${lines.map((l) => `${l.name}: ${STATE[l.status] || 'Normal'}`).join('; ')}.`;

const file = join(out, 'index.html');
let html = readFileSync(file, 'utf8');
const put = (re, to) => { if (!re.test(html)) throw new Error(`prerender: ${re} not found in index.html`); html = html.replace(re, to); };
put(/<h1 id="h1">[^<]*<\/h1>/, `<h1 id="h1">${esc(h1)}</h1>`);
put(/<div class="hi" lang="hi" id="h1hi"><\/div>/, `<div class="hi" lang="hi" id="h1hi">${esc(hi)}</div>`);
put(/<p class="decl" role="status" id="decl"><\/p>/, `<p class="decl" role="status" id="decl">${decl}</p>`);
put(/<div class="entries" id="entries">[\s\S]*?<\/div>/, `<div class="entries" id="entries">${entries}</div>`);
put(/<div id="past">[\s\S]*?<\/div>/, `<div id="past">${past}</div>`);
put(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(description)}">`);
html = html.replace('</head>', `<meta property="og:title" content="${esc(h1)} · Zivyaa Status">\n<meta property="og:description" content="${esc(description)}">\n</head>`);
writeFileSync(file, html);
console.log(`prerender: ${h1}; ${lines.length} services, ${incidents.length} incident(s) in 90 days`);
