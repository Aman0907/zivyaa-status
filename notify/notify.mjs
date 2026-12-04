/**
 * Mails status.zivyaa.co.in's subscribers about an incident or a maintenance — run by .github/workflows/zivyaa-notify.yml
 * on GitHub, never on Zivyaa's machine (which may be what is down). Atlassian Statuspage's model: a mail when an
 * incident opens, for each update written on it, and when it is resolved; maintenance when it is scheduled and when it
 * is over. Only to confirmed subscribers who chose an affected system (none chosen = every system).
 *
 * Trust: the repository is public and anybody may open an issue or comment. Only the owner's and collaborators' words
 * are mailed — the same rule the page uses (site/status.js) — and only on issues labelled `status` / `maintenance`,
 * labels which only they can set.
 *
 * Links: `#id=<id>&t=<HMAC>` with t = base64url(HMAC-SHA256(STATUS_LINK_SECRET, "status-link:" + id)) — made
 * identically by the website (Aman0907/zivyaa_website api/_statusLinks.ts), which checks them; the shared test vector
 * is in both repos' tests. Change one side, change both.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
export const STATUS_PAGE = 'https://status.zivyaa.co.in';
export const STATUS_API = 'https://zivyaa.co.in/api/status';

export const linkToken = (id, key) => createHmac('sha256', key).update(`status-link:${id}`).digest('base64url');
export const manageUrl = (id, key) => `${STATUS_PAGE}/manage.html#id=${encodeURIComponent(id)}&t=${linkToken(id, key)}`;
export const oneClickUrl = (id, key) => `${STATUS_API}?a=unsubscribe&id=${encodeURIComponent(id)}&t=${linkToken(id, key)}`;

const labelNames = (issue) => (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
export const cleanTitle = (t) => String(t || '').replace(/^[^\p{L}\p{N}(]+/u, '').trim();
/** What a person reads: Upptime's markdown and HTML comments stripped to plain sentences. */
export const plain = (md) => String(md || '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

function maintMeta(body) {
  const m = String(body || '').match(/<!--([\s\S]*?)-->/);
  if (!m) return null;
  const meta = Object.fromEntries(m[1].split('\n').map((l) => l.match(/^\s*(\w+):\s*(.*)$/)).filter(Boolean).map((x) => [x[1], x[2].trim()]));
  const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
  return { start: meta.start, end: meta.end, slugs: [...list(meta.expectedDown), ...list(meta.expectedDegraded)] };
}

const IST = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';

/**
 * Turns one GitHub event into the mail to send, or null with the reason. `known` = the systems' slugs and names.
 * Events: issues.labeled (status / maintenance put on: opened), issue_comment.created (an update), issues.closed.
 */
export function messageFor(eventName, payload, known) {
  const issue = payload.issue;
  if (!issue || issue.pull_request) return { skip: 'not an issue' };
  const labels = labelNames(issue);
  const kind = labels.includes('maintenance') ? 'maintenance' : labels.includes('status') ? 'incident' : null;
  if (!kind) return { skip: 'not an incident or maintenance' };
  if (!TRUSTED.has(issue.author_association)) return { skip: 'issue not opened by the owner or a collaborator' };
  const meta = kind === 'maintenance' ? maintMeta(issue.body) : null;
  const slugs = kind === 'maintenance' ? (meta?.slugs || []) : labels.filter((l) => known.some((k) => k.slug === l));
  const names = known.filter((k) => slugs.includes(k.slug)).map((k) => k.name);
  const title = cleanTitle(issue.title);
  const affects = names.length ? `Affects: ${names.join(', ')}.` : '';
  let subject, lines;

  if (eventName === 'issues' && payload.action === 'labeled') {
    if (payload.label?.name !== (kind === 'maintenance' ? 'maintenance' : 'status')) return { skip: 'another label' };
    if (issue.state !== 'open') return { skip: 'closed already' };
    if (kind === 'maintenance') {
      if (!meta?.start || !meta?.end) return { skip: 'maintenance without start and end' };
      subject = `[Scheduled maintenance] ${title}`;
      lines = [`Scheduled maintenance: ${title}`, `From ${IST(meta.start)} to ${IST(meta.end)}.`, affects, plain(issue.body)];
    } else {
      subject = `[Incident] ${title}`;
      lines = [`We are looking into a problem: ${title}`, `Started ${IST(issue.created_at)}.`, affects, 'We will mail again with each update until it is fixed.'];
    }
  } else if (eventName === 'issue_comment' && payload.action === 'created') {
    const c = payload.comment;
    if (!TRUSTED.has(c?.author_association)) return { skip: 'comment not by the owner or a collaborator' };
    // Upptime writes "Resolved: … is back up" just before it closes the issue — that one goes out as the resolved mail.
    if (/^\s*\*\*Resolved:\*\*/.test(c.body || '')) return { skip: 'resolution, mailed when the issue closes' };
    subject = `[Update] ${title}`;
    lines = [`Update on: ${title}`, plain(c.body), `Posted ${IST(c.created_at)}.`, affects];
  } else if (eventName === 'issues' && payload.action === 'closed') {
    subject = kind === 'maintenance' ? `[Maintenance completed] ${title}` : `[Resolved] ${title}`;
    const resolvedNote = plain(payload.resolvedNote || '');
    lines = [kind === 'maintenance' ? `The scheduled maintenance is over: ${title}` : `Resolved: ${title}`,
      resolvedNote || (kind === 'maintenance' ? 'Everything is back to normal.' : 'This has been fixed and everything is working again.'),
      `${IST(issue.closed_at || new Date().toISOString())}.`, affects];
  } else {
    return { skip: `nothing to mail for ${eventName}.${payload.action}` };
  }
  return { subject, lines: lines.filter(Boolean), slugs };
}

/** Who hears about it: confirmed, and either "every system" or one of the affected ones. No slugs = everybody. */
export const recipients = (subs, slugs) =>
  subs.filter((s) => s.confirmed === true && s.email && (!slugs.length || !(s.components || []).length || s.components.some((c) => slugs.includes(c))));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function mailFor(sub, msg, key) {
  const manage = manageUrl(sub._id, key);
  const text = [...msg.lines, '', `Live status: ${STATUS_PAGE}`, `Manage or stop these mails: ${manage}`].join('\n');
  const html = `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;color:#0b2b29">
<p style="font-weight:600;font-size:16px;margin:0 0 16px">Zivyaa Status</p>
${msg.lines.map((l, i) => `<p style="line-height:1.55;margin:0 0 12px${i ? '' : ';font-weight:600'}">${esc(l).replace(/\n/g, '<br>')}</p>`).join('')}
<p style="margin:20px 0"><a href="${STATUS_PAGE}" style="background:#13a89e;color:#fff;text-decoration:none;padding:10px 16px;border-radius:10px;font-weight:600">See the live status</a></p>
<p style="font-size:12px;color:#4b6563;margin-top:24px;border-top:1px solid #dff7f4;padding-top:12px">You get this because this address subscribed on <a href="${STATUS_PAGE}" style="color:#0f7f79">status.zivyaa.co.in</a>. <a href="${esc(manage)}" style="color:#0f7f79">Manage or stop these mails</a>.</p>
</div>`;
  return {
    to: sub.email, subject: msg.subject, text, html,
    headers: { 'List-Unsubscribe': `<${oneClickUrl(sub._id, key)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

// ---- the run -------------------------------------------------------------------------------------------------------
async function main() {
  const env = process.env;
  const payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const known = JSON.parse(readFileSync(new URL('../history/summary.json', import.meta.url), 'utf8')).map(({ slug, name }) => ({ slug, name }));
  // A close is mailed with Upptime's own "Resolved: … back up after N minutes" line when it wrote one.
  if (env.GITHUB_EVENT_NAME === 'issues' && payload.action === 'closed' && payload.issue?.comments) {
    const r = await fetch(`${payload.issue.comments_url}?per_page=100`, { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' } });
    if (r.ok) {
      const last = (await r.json()).filter((c) => TRUSTED.has(c.author_association)).pop();
      if (last && /^\s*\*\*Resolved:\*\*/.test(last.body || '')) payload.resolvedNote = String(last.body).replace(/^\s*\*\*Resolved:\*\*\s*/, '').replace(/\s+in \[`[0-9a-f]+`\]\([^)]+\)/, '');
    }
  }
  const msg = messageFor(env.GITHUB_EVENT_NAME, payload, known);
  if (msg.skip) { console.log(`nothing to mail: ${msg.skip}`); return; }
  for (const k of ['STATUS_SMTP_HOST', 'STATUS_SMTP_USER', 'STATUS_SMTP_PASSWORD', 'STATUS_MAIL_FROM', 'STATUS_LINK_SECRET', 'SANITY_READ_TOKEN']) {
    if (!env[k]) throw new Error(`the secret ${k} is missing (Works: deploy/scripts/status-mail-secrets.sh)`);
  }
  const q = encodeURIComponent('*[_type == "statusSubscriber" && confirmed == true]{_id, email, components, confirmed}');
  const r = await fetch(`https://nkn6apnj.api.sanity.io/v2024-01-01/data/query/production?query=${q}`, { headers: { Authorization: `Bearer ${env.SANITY_READ_TOKEN}` } });
  if (!r.ok) throw new Error(`Sanity answered ${r.status}`);
  const to = recipients((await r.json()).result || [], msg.slugs);
  console.log(`${msg.subject} → ${to.length} subscriber(s)`);
  if (!to.length) return;
  const { default: nodemailer } = await import('nodemailer');
  const transport = nodemailer.createTransport({ host: env.STATUS_SMTP_HOST, port: Number(env.STATUS_SMTP_PORT || 587), secure: false, requireTLS: true, pool: true, maxConnections: 2, auth: { user: env.STATUS_SMTP_USER, pass: env.STATUS_SMTP_PASSWORD } });
  let failed = 0;
  for (const sub of to) {
    try { await transport.sendMail({ from: { name: 'Zivyaa Status', address: env.STATUS_MAIL_FROM }, ...mailFor(sub, msg, env.STATUS_LINK_SECRET) }); }
    catch (e) { failed++; console.log(`one mail failed: ${e.code || e.message}`); } // never the address: the log is public
  }
  transport.close();
  console.log(`sent ${to.length - failed}, failed ${failed}`);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
