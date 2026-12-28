/**
 * Every minute (systemd timer zivyaa-status-watch): reads the status repository's incidents and maintenance from GitHub
 * and mails confirmed subscribers what is new — an incident opened, an update written on it, its end; maintenance
 * scheduled and completed. Each event is mailed once (store.firstTime). On its very first run it only notes what is
 * already there, so nobody gets a mail about the past.
 */
import { readFileSync } from 'node:fs';
import { mailFor, messageFor, recipients, TRUSTED } from './core.mjs';
import { openStore } from './store.mjs';
import { mailer } from './mail.mjs';
import { systemsList } from './systems.mjs';
import { HEARTBEATS, heartbeatMail, heartbeatStep } from './heartbeats.mjs';

const REPO = 'Aman0907/zivyaa-status';
const env = Object.fromEntries(readFileSync(process.env.MAIL_ENV || '/etc/zivyaa-status/mail.env', 'utf8')
  .split('\n').map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"(.*)"$/, '$1')]));
const token = readFileSync(process.env.GITHUB_TOKEN_FILE || '/etc/zivyaa-status/github-token', 'utf8').trim();
const store = openStore(process.env.DB || '/var/lib/zivyaa-status/subscribers.db');

async function gh(path) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'zivyaa-status-machine' },
  });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${path.split('?')[0]}`);
  return r.json();
}

async function main() {
  const started = new Date();
  const since = store.getCursor('issues');
  const known = await systemsList();
  const q = (label) => `issues?state=all&labels=${label}&per_page=50&sort=updated&direction=desc${since ? `&since=${encodeURIComponent(since)}` : ''}`;
  const issues = [...(await gh(q('status'))), ...(await gh(q('maintenance')))];
  const quiet = !since; // first run: note, do not mail
  const out = [];
  for (const issue of issues) {
    const comments = issue.comments ? await gh(`issues/${issue.number}/comments?per_page=100${since ? `&since=${encodeURIComponent(since)}` : ''}`) : [];
    if (store.firstTime(`opened:${issue.number}`)) out.push(messageFor('opened', issue, known));
    for (const c of comments) if (TRUSTED.has(c.author_association) && store.firstTime(`comment:${c.id}`)) out.push(messageFor('update', issue, known, { comment: c }));
    if (issue.state === 'closed' && store.firstTime(`closed:${issue.number}`)) {
      // Upptime's own "Resolved: … back up after N minutes" line, when it wrote one, is the resolved mail's sentence.
      const all = issue.comments ? await gh(`issues/${issue.number}/comments?per_page=100`) : [];
      const last = all.filter((c) => TRUSTED.has(c.author_association)).pop();
      const resolvedNote = last && /^\s*\*\*Resolved:\*\*/.test(last.body || '') ? String(last.body).replace(/^\s*\*\*Resolved:\*\*\s*/, '').replace(/\s+in \[`[0-9a-f]+`\]\([^)]+\)/, '') : '';
      out.push(messageFor('closed', issue, known, { resolvedNote }));
    }
  }
  // Overlap a minute with the next run; the keys above make a second look harmless.
  store.setCursor('issues', new Date(started.getTime() - 60e3).toISOString());
  const msgs = out.filter(Boolean);
  if (quiet) return console.log(`first run: ${issues.length} issue(s) noted, nothing mailed`);
  if (!msgs.length) return;
  const m = mailer(env), subs = store.confirmed();
  let sent = 0, failed = 0;
  for (const msg of msgs) {
    const everyone = known.filter((k) => k.everyone).map((k) => k.slug);
    for (const s of recipients(subs, msg.slugs, everyone)) {
      try { await m.send(mailFor(s, msg, env.STATUS_LINK_SECRET)); sent++; } catch (e) { failed++; console.log(`one mail failed: ${e.code || e.message}`); }
    }
    console.log(`${msg.subject}: ${recipients(subs, msg.slugs, everyone).length} subscriber(s)`);
  }
  m.close();
  console.log(`sent ${sent}, failed ${failed}`);
  if (failed) process.exitCode = 1;
}

/** Each watched machine's heartbeat (heartbeats.mjs), apart: one failing to mail never stops another's. */
async function heartbeats() {
  if (!env.ALARM_TO) return;
  const to = env.ALARM_TO.split(',').map((a) => a.trim()).filter(Boolean);
  const r = await Promise.allSettled(HEARTBEATS.map(async (h) => {
    const last = store.getCursor(`${h.cursor}_last`), state = store.getCursor(`${h.cursor}_state`) || 'ok', now = Date.now();
    const step = heartbeatStep({ last, state, mailedAt: store.getCursor(`${h.cursor}_mailed`), pausedAt: store.getCursor(`${h.cursor}_paused`) }, now, h.quietMin);
    if (!step) return;
    const m = mailer(env), mail = heartbeatMail(h, step, last, now);
    try { for (const a of to) await m.send({ to: a, ...mail }); } finally { m.close(); }
    if (step === 'alarm') { store.setCursor(`${h.cursor}_state`, 'quiet'); store.setCursor(`${h.cursor}_mailed`, new Date(now).toISOString()); }
    else store.setCursor(`${h.cursor}_state`, 'ok');
    console.log(`heartbeat ${h.id}: ${step} mailed`);
  }));
  const bad = r.filter((x) => x.status === 'rejected');
  if (bad.length) throw new Error(bad.map((x) => x.reason?.message || x.reason).join('; '));
}

// The two jobs fail apart: GitHub being unreachable must never stop the heartbeat alarm, nor the other way round.
Promise.allSettled([main(), heartbeats()]).then((r) => {
  for (const x of r) if (x.status === 'rejected') { console.error(x.reason?.message || x.reason); process.exitCode = 1; }
});
