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

/**
 * The dead man's switch (kube-prometheus's Watchdog, Healthchecks.io's model): the main machine's Alertmanager posts its
 * Heartbeat every two minutes (server.mjs /heartbeat). Silent for 10 minutes = the machine is off, its network is cut, or
 * its monitoring has stopped — none of which it can report itself. Mailed to ALARM_TO (/etc/zivyaa-status/mail.env) when
 * it goes quiet, again every hour while it stays quiet, and once when the posts come back. Before the first post ever
 * arrives nothing is mailed (the main machine is not pointed here yet).
 */
async function heartbeat() {
  const last = store.getCursor('heartbeat_last');
  if (!last || !env.ALARM_TO) return;
  const quietMin = (Date.now() - Date.parse(last)) / 60e3, state = store.getCursor('heartbeat_state') || 'ok';
  const mailedAt = store.getCursor('heartbeat_mailed'), to = env.ALARM_TO.split(',').map((a) => a.trim()).filter(Boolean);
  const IST = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';
  const tell = async (subject, text) => { const m = mailer(env); try { for (const a of to) await m.send({ to: a, subject, text }); } finally { m.close(); } };
  if (quietMin >= 10 && (state === 'ok' || Date.now() - Date.parse(mailedAt || 0) >= 60 * 60e3)) {
    await tell(`[ALARM] Zivyaa's main machine has gone quiet (${Math.round(quietMin)} min)`, [
      `The main machine (130.210.91.106) has not sent its heartbeat since ${IST(last)} — ${Math.round(quietMin)} minutes.`,
      'The machine may be off, its network cut, or its monitoring stopped. While this lasts, no alarm from the machine itself can reach anyone.',
      "What to do: Works deploy/monitor/runbooks.md#heartbeat — is https://office.zivyaa.in/healthz answering? Is the instance running in Oracle's console?",
      'You will get this again every hour while it stays quiet, and one mail when it is back.',
      '— the status machine (zivyaa-status, 130.210.110.47)'].join('\n\n'));
    store.setCursor('heartbeat_state', 'quiet'); store.setCursor('heartbeat_mailed', new Date().toISOString());
    console.log(`heartbeat quiet ${Math.round(quietMin)} min: alarm mailed`);
  } else if (quietMin < 10 && state === 'quiet') {
    await tell("[Resolved] Zivyaa's main machine is sending its heartbeat again", `The heartbeat is back (last ${IST(last)}).\n\n— the status machine (zivyaa-status, 130.210.110.47)`);
    store.setCursor('heartbeat_state', 'ok');
    console.log('heartbeat back: mailed');
  }
}

// The two jobs fail apart: GitHub being unreachable must never stop the heartbeat alarm, nor the other way round.
Promise.allSettled([main(), heartbeat()]).then((r) => {
  for (const x of r) if (x.status === 'rejected') { console.error(x.reason?.message || x.reason); process.exitCode = 1; }
});
