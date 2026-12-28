/**
 * The machines whose heartbeat this status machine watches — the dead man's switch (kube-prometheus's Watchdog, Healthchecks.io's
 * period / grace model). Each one is independent: its own secret token in /etc/zivyaa-status/mail.env (`token`, made once by
 * setup.sh), its own record of the last post, its own alarm. A new machine is one row here and nothing else.
 *
 *   POST https://status-api.zivyaa.co.in/heartbeat/<its token>         a post: "I am alive" (an Alertmanager every two minutes,
 *                                                                       the platform's CI queue each tick, its nightly each night)
 *   POST https://status-api.zivyaa.co.in/heartbeat/<its token>/pause   quiet on purpose (the CI queue held): no alarm until
 *                                                                       the next post, which ends the pause (Healthchecks.io's pause)
 *
 * Silent for the row's own period (`quietMin`, 10 minutes unless the row says otherwise) = an alarm mail to ALARM_TO; again every
 * hour while silent; one mail when the posts come back. Before a row's first post ever arrives nothing is mailed for it (it is
 * not pointed here yet). These rows are private: they are never a component of the public status page (systems.mjs), only
 * the journal and the alarm mail. The mail goes through Oracle Email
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
  {
    // The platform's CI queue (platform plan §11, J1): each tick (about every 15 minutes) posts. This watches that the watcher
    // is alive; the queue's own "stalled over 30 minutes" alarm is the platform's check, not this one.
    id: 'platform-ci-queue', token: 'HEARTBEAT_TOKEN_PLATFORM_CI_QUEUE', cursor: 'heartbeat_platform_ci_queue', quietMin: 45,
    name: "the platform's CI queue", where: "The platform's CI queue",
    why: 'Its runner may be stopped, its machine off, or its schedule broken. While this lasts, nothing on the queue is being checked.',
    todo: "the platform's CI runbook (plan §11, J1) — is the queue's runner up? If the queue was held on purpose, its pause should have been posted.",
  },
  {
    // The platform's nightly CI run (platform plan §11, J1): one post a night; silent 26 hours = a night missed.
    id: 'platform-ci-nightly', token: 'HEARTBEAT_TOKEN_PLATFORM_CI_NIGHTLY', cursor: 'heartbeat_platform_ci_nightly', quietMin: 26 * 60,
    name: "the platform's nightly CI run", where: "The platform's nightly CI run",
    why: 'Last night\'s run did not start or did not finish. Until it runs again, the nightly checks are not being made.',
    todo: "the platform's CI runbook (plan §11, J1) — did the nightly job start, and what does its log say?",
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

/** A pause's path, `/heartbeat/<token>/pause`: the row it pauses, found the same way; anything else null. */
export function heartbeatPauseOf(path, env, list = HEARTBEATS) {
  return path.endsWith('/pause') ? heartbeatOf(path.slice(0, -'/pause'.length), env, list) : null;
}

/** What to do for one row now: 'alarm', 'resolved' or null. A pause posted after the last post holds every alarm; the next
 *  post comes after the pause, so it ends it by itself. */
export function heartbeatStep({ last, state = 'ok', mailedAt = null, pausedAt = null }, now, period = QUIET_MIN) {
  if (!last) return null;
  const quietMin = (now - Date.parse(last)) / 60e3;
  if (quietMin >= period && pausedAt && Date.parse(pausedAt) >= Date.parse(last)) return null;
  if (quietMin >= period && (state === 'ok' || now - Date.parse(mailedAt || 0) >= AGAIN_MIN * 60e3)) return 'alarm';
  if (quietMin < period && state === 'quiet') return 'resolved';
  return null;
}

/** How long, for a person: minutes under two hours, else hours. */
export const quietFor = (min) => (min < 120 ? `${min} min` : `${Math.floor(min / 60)} h`);

const IST = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';
const FROM = '— the status machine (zivyaa-status, 130.210.110.47)';

/** The mail for a step. */
export function heartbeatMail(h, step, last, now) {
  const min = Math.round((now - Date.parse(last)) / 60e3), took = quietFor(min);
  if (step === 'alarm') return {
    subject: `[ALARM] ${h.name[0].toUpperCase()}${h.name.slice(1)} has gone quiet (${took})`,
    text: [`${h.where} has not sent its heartbeat since ${IST(last)} — ${took}.`,
      h.why || 'The machine may be off, its network cut, or its monitoring stopped. While this lasts, no alarm from the machine itself can reach anyone.',
      `What to do: ${h.todo}`,
      'You will get this again every hour while it stays quiet, and one mail when it is back.', FROM].join('\n\n'),
  };
  return { subject: `[Resolved] ${h.name[0].toUpperCase()}${h.name.slice(1)} is sending its heartbeat again`, text: `The heartbeat is back (last ${IST(last)}).\n\n${FROM}` };
}
