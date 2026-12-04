/**
 * Status page subscriptions — the parts with no input or output of their own, so they are tested alone (core.test.mjs).
 * Atlassian Statuspage's model: a person subscribes with an e-mail address and the systems they care about (none chosen =
 * every system), confirms from a mail (double opt-in), and gets a mail when an incident opens, for each update written on
 * it, and when it is resolved; maintenance when it is scheduled and when it is over. Every mail can be stopped in one
 * click (RFC 8058) and stopping erases the address — the least kept for the shortest time (DPDP Act 2023, s.8(7)).
 *
 * Trust: the repository is public and anybody may open an issue or comment. Only the owner's and collaborators' words are
 * mailed — the page's own rule (site/status.js) — and only on issues labelled `status` / `maintenance`, labels only they
 * can set.
 *
 * Links carry the subscriber's id and t = base64url(HMAC-SHA256(key, "status-link:" + id)); the key never leaves the
 * machine (/etc/zivyaa-status/mail.env, STATUS_LINK_SECRET).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const STATUS_PAGE = 'https://status.zivyaa.co.in';
export const API = 'https://status-api.zivyaa.co.in';
export const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

export const linkToken = (id, key) => createHmac('sha256', key).update(`status-link:${id}`).digest('base64url');
export function linkOk(id, t, key) {
  if (typeof id !== 'string' || typeof t !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return false;
  const want = Buffer.from(linkToken(id, key)), got = Buffer.from(t);
  return want.length === got.length && timingSafeEqual(want, got);
}
export const manageUrl = (id, key, confirm = false) => `${STATUS_PAGE}/manage.html#id=${id}&t=${linkToken(id, key)}${confirm ? '&confirm=1' : ''}`;
export const oneClickUrl = (id, key) => `${API}/unsubscribe?id=${id}&t=${linkToken(id, key)}`;

/** An address a mail can be sent to: one @, a domain with a dot, no spaces or angle brackets; at most 254 characters. */
export function cleanEmail(v) {
  const e = String(v ?? '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@<>"(),;:]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e) ? e : null;
}
/** The systems chosen, kept only if they are real ones (`known` slugs); none = every system. */
export const cleanSystems = (v, known) => (Array.isArray(v) ? [...new Set(v.map(String).filter((s) => known.includes(s)))] : []);

const labelNames = (issue) => (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
export const cleanTitle = (t) => String(t || '').replace(/^[^\p{L}\p{N}(]+/u, '').trim();
/** What a person reads: Upptime's markdown and HTML comments made into plain sentences. */
export const plain = (md) => String(md || '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

export function maintMeta(body) {
  const m = String(body || '').match(/<!--([\s\S]*?)-->/);
  if (!m) return null;
  const meta = Object.fromEntries(m[1].split('\n').map((l) => l.match(/^\s*(\w+):\s*(.*)$/)).filter(Boolean).map((x) => [x[1], x[2].trim()]));
  const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
  return { start: meta.start, end: meta.end, slugs: [...list(meta.expectedDown), ...list(meta.expectedDegraded)] };
}

export const IST = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';

/** Incident or maintenance, the systems it touches, and whether it may be mailed at all. */
export function issueKind(issue, known) {
  if (!issue || issue.pull_request) return null;
  const labels = labelNames(issue);
  const kind = labels.includes('maintenance') ? 'maintenance' : labels.includes('status') ? 'incident' : null;
  if (!kind || !TRUSTED.has(issue.author_association)) return null;
  const meta = kind === 'maintenance' ? maintMeta(issue.body) : null;
  const slugs = kind === 'maintenance' ? (meta?.slugs || []) : labels.filter((l) => known.some((k) => k.slug === l));
  return { kind, meta, slugs, names: known.filter((k) => slugs.includes(k.slug)).map((k) => k.name), title: cleanTitle(issue.title) };
}

/**
 * The mail for one event on an incident or maintenance issue: `opened`, `update` (a trusted comment) or `closed`.
 * Returns null when there is nothing to mail.
 */
export function messageFor(event, issue, known, extra = {}) {
  const k = issueKind(issue, known);
  if (!k) return null;
  const affects = k.names.length ? `Affects: ${k.names.join(', ')}.` : '';
  let subject, lines;
  if (event === 'opened') {
    if (k.kind === 'maintenance') {
      if (!k.meta?.start || !k.meta?.end) return null;
      subject = `[Scheduled maintenance] ${k.title}`;
      lines = [`Scheduled maintenance: ${k.title}`, `From ${IST(k.meta.start)} to ${IST(k.meta.end)}.`, affects, plain(issue.body)];
    } else {
      subject = `[Incident] ${k.title}`;
      lines = [`We are looking into a problem: ${k.title}`, `Started ${IST(issue.created_at)}.`, affects, 'We will mail again with each update until it is fixed.'];
    }
  } else if (event === 'update') {
    const c = extra.comment;
    if (!c || !TRUSTED.has(c.author_association)) return null;
    // Upptime writes "**Resolved:** … is back up" just before it closes the issue — that one goes out as the resolved mail.
    if (/^\s*\*\*Resolved:\*\*/.test(c.body || '')) return null;
    subject = `[Update] ${k.title}`;
    lines = [`Update on: ${k.title}`, plain(c.body), `Posted ${IST(c.created_at)}.`, affects];
  } else if (event === 'closed') {
    subject = k.kind === 'maintenance' ? `[Maintenance completed] ${k.title}` : `[Resolved] ${k.title}`;
    const note = plain(extra.resolvedNote || '');
    lines = [k.kind === 'maintenance' ? `The scheduled maintenance is over: ${k.title}` : `Resolved: ${k.title}`,
      note || (k.kind === 'maintenance' ? 'Everything is back to normal.' : 'This has been fixed and everything is working again.'),
      `${IST(issue.closed_at || new Date().toISOString())}.`, affects];
  } else return null;
  return { subject, lines: lines.filter(Boolean), slugs: k.slugs };
}

/**
 * Who hears about it: confirmed, and either "every system" or one of the affected ones. No slugs = everybody; a service
 * every product stands on (`everyone`, the sign-in — site/names.json) = everybody too.
 */
export const recipients = (subs, slugs, everyone = []) =>
  subs.filter((s) => s.confirmed && s.email && (!slugs.length || slugs.some((x) => everyone.includes(x)) || !s.systems.length || s.systems.some((c) => slugs.includes(c))));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function page(lines, button, footer) {
  return `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;color:#142624">
<p style="font-weight:600;font-size:16px;margin:0 0 16px">Zivyaa Status</p>
${lines.map((l, i) => `<p style="line-height:1.55;margin:0 0 12px${i ? '' : ';font-weight:600'}">${esc(l).replace(/\n/g, '<br>')}</p>`).join('')}
<p style="margin:20px 0"><a href="${esc(button.href)}" style="background:#0f8f86;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">${esc(button.text)}</a></p>
<p style="font-size:12px;color:#61706d;margin-top:24px;border-top:1px solid #d8ddd4;padding-top:12px">${footer}</p>
</div>`;
}

/** The mail one subscriber gets about one event, with the one-click stop (RFC 8058) in its headers. */
export function mailFor(sub, msg, key) {
  const manage = manageUrl(sub.id, key);
  return {
    to: sub.email, subject: msg.subject,
    text: [...msg.lines, '', `Live status: ${STATUS_PAGE}`, `Manage or stop these mails: ${manage}`].join('\n'),
    html: page(msg.lines, { href: STATUS_PAGE, text: 'See the live status' },
      `You get this because this address subscribed on <a href="${STATUS_PAGE}" style="color:#0f8f86">status.zivyaa.co.in</a>. <a href="${esc(manage)}" style="color:#0f8f86">Manage or stop these mails</a>.`),
    headers: { 'List-Unsubscribe': `<${oneClickUrl(sub.id, key)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

/** The confirmation mail (double opt-in), or — for an address already confirmed — the link to its settings. */
export function confirmMail(sub, key) {
  const already = !!sub.confirmed;
  const lines = already
    ? ['You are already subscribed to Zivyaa Status.', 'To choose which systems you hear about, or to stop these mails, use the link below.',
      'If you did not ask for this, you can ignore it.']
    : ['Please confirm your subscription to Zivyaa Status.', 'You will get a mail when something breaks, for each update, and when it is fixed — and for planned maintenance.',
      'If you did not ask for this, ignore this mail: nothing more will come, and the address is erased in 7 days.'];
  const link = manageUrl(sub.id, key, !already);
  return {
    to: sub.email, subject: already ? 'Your Zivyaa Status subscription' : 'Confirm your Zivyaa Status subscription',
    text: [...lines, '', `${already ? 'Manage' : 'Confirm'}: ${link}`].join('\n'),
    html: page(lines, { href: link, text: already ? 'Manage the subscription' : 'Confirm the subscription' }, `Sent from <a href="${STATUS_PAGE}" style="color:#0f8f86">status.zivyaa.co.in</a> because this address was entered there.`),
  };
}

/** A counter per key within a window (the API's limits). In memory: a restart forgets, which only ever lets more through. */
export function limiter(max, windowMs) {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const h = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (h.length >= max) { hits.set(key, h); return false; }
    h.push(now); hits.set(key, h);
    if (hits.size > 10000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return true;
  };
}
