/**
 * The machines whose heartbeat this status machine watches — the dead man's switch (kube-prometheus's Watchdog, Healthchecks.io's
 * period / grace model). Each one is independent: its own secret token in /etc/zivyaa-status/mail.env (`token`, made once by
 * setup.sh), its own record of the last post, its own alarm. A new machine is one row here and nothing else.
 *
 *   POST https://status-api.zivyaa.co.in/heartbeat/<its token>   (its Alertmanager, every two minutes)
 *
 * Silent for 10 minutes = an alarm mail to ALARM_TO; again every hour while silent; one mail when the posts come back. Before a
 * machine's first post ever arrives nothing is mailed for it (it is not pointed here yet). The mail goes through Oracle Email
 * Delivery's SMTP with the status page's own credential (mail.mjs) — never through Zivyaa CPaaS or any machine it watches.
 */
import { timingSafeEqual } from 'node:crypto';

export const QUIET_MIN = 10, AGAIN_MIN = 60;

export const HEARTBEATS = [
  {
    // Works' machine (Works deploy/README.md row 52). Its cursors keep their first names, so nothing is forgotten on the move.
    id: 'works', token: 'HEARTBEAT_TOKEN', cursor: 'heartbeat',
    name: "Zivyaa's main machine", where: 'The main machine (130.210.91.106)',
    todo: "Works deploy/monitor/runbooks.md#heartbeat — is https://office.zivyaa.in/healthz answering? Is the instance running in Oracle's console?",
  },
  {
    // The healthcare platform's staging machine (platform plan §11 rule 3): its own Alertmanager posts its always-firing Heartbeat.
    id: 'platform-staging', token: 'HEARTBEAT_TOKEN_PLATFORM_STAGING', cursor: 'heartbeat_platform_staging',
    name: "the platform staging machine", where: 'The platform staging machine',
    todo: "the platform's runbook for its heartbeat (plan §11) — is the machine running in its cloud's console, and its Prometheus and Alertmanager up?",
  },
];

/** Which machine a posted path belongs to: its token compared in constant time; a machine without a token never matches. */
export function heartbeatOf(path, env, list = HEARTBEATS) {
  if (!path.startsWith('/heartbeat/')) return null;
  const got = Buffer.from(path.slice('/heartbeat/'.length));
  let found = null;
  for (const h of list) {
    const want = Buffer.from(env[h.token] || '');
    // every row is compared, so the time taken does not say which one matched
    if (want.length && got.length === want.length && timingSafeEqual(got, want) && !found) found = h;
  }
  return found;
}

/** What to do for one machine now: 'alarm', 'resolved' or null. */
export function heartbeatStep({ last, state = 'ok', mailedAt = null }, now) {
  if (!last) return null;
  const quietMin = (now - Date.parse(last)) / 60e3;
  if (quietMin >= QUIET_MIN && (state === 'ok' || now - Date.parse(mailedAt || 0) >= AGAIN_MIN * 60e3)) return 'alarm';
  if (quietMin < QUIET_MIN && state === 'quiet') return 'resolved';
  return null;
}

const IST = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';
const FROM = '— the status machine (zivyaa-status, 130.210.110.47)';

/** The mail for a step. */
export function heartbeatMail(h, step, last, now) {
  const min = Math.round((now - Date.parse(last)) / 60e3);
  if (step === 'alarm') return {
    subject: `[ALARM] ${h.name[0].toUpperCase()}${h.name.slice(1)} has gone quiet (${min} min)`,
    text: [`${h.where} has not sent its heartbeat since ${IST(last)} — ${min} minutes.`,
      'The machine may be off, its network cut, or its monitoring stopped. While this lasts, no alarm from the machine itself can reach anyone.',
      `What to do: ${h.todo}`,
      'You will get this again every hour while it stays quiet, and one mail when it is back.', FROM].join('\n\n'),
  };
  return { subject: `[Resolved] ${h.name[0].toUpperCase()}${h.name.slice(1)} is sending its heartbeat again`, text: `The heartbeat is back (last ${IST(last)}).\n\n${FROM}` };
}
