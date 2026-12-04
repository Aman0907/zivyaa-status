/**
 * https://status-api.zivyaa.co.in — the status page's subscriptions, on its own machine (Caddy in front, this on
 * 127.0.0.1:8090). The page (site/status.js, site/manage.js) calls it from status.zivyaa.co.in; mail programs call the
 * one-click stop (RFC 8058).
 *
 *   POST /subscribe     {email, systems[]}        → 202 always the same answer (it never tells whether an address is
 *                                                    on the list); a confirmation mail, or the manage link if confirmed
 *   POST /manage        {action, id, t, systems}  get | confirm | update | unsubscribe — from the mail's link (manage.html)
 *   POST /unsubscribe?id&t                        RFC 8058 one-click stop from a mail program → 200; the address is erased
 *   GET  /healthz                                  "ok"
 *
 * Abuse: this sends mail to addresses typed by strangers, so it is limited the way a double opt-in list must be
 * (M3AAWG's sender best practices): one confirmation per address per 24 hours, 10 sign-ups per visitor address per hour,
 * 300 confirmation mails a day in all. Nobody is mailed about an incident until they have confirmed.
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { cleanEmail, cleanSystems, confirmMail, limiter, linkOk, STATUS_PAGE } from './core.mjs';
import { openStore } from './store.mjs';
import { mailer } from './mail.mjs';

const env = Object.fromEntries(readFileSync(process.env.MAIL_ENV || '/etc/zivyaa-status/mail.env', 'utf8')
  .split('\n').map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"(.*)"$/, '$1')]));
const KEY = env.STATUS_LINK_SECRET;
const store = openStore(process.env.DB || '/var/lib/zivyaa-status/subscribers.db');
const mail = mailer(env);

// The systems people may choose: the page's own list (Upptime's summary), read again every 10 minutes.
const SUMMARY = 'https://raw.githubusercontent.com/Aman0907/zivyaa-status/master/history/summary.json';
let systems = [], readAt = 0;
async function known() {
  if (Date.now() - readAt > 600e3) {
    try { const r = await fetch(SUMMARY); if (r.ok) { systems = (await r.json()).map(({ slug, name }) => ({ slug, name: name.replace(/^.*· /, '') })); readAt = Date.now(); } } catch { /* keep the last list */ }
  }
  return systems;
}

const perVisitor = limiter(10, 3600e3), perDay = limiter(300, 86400e3);
const ORIGIN = STATUS_PAGE;

function send(res, code, body, extra = {}) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
const cors = { 'access-control-allow-origin': ORIGIN, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'Origin' };

async function body(req, limit = 4096) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > limit) throw Object.assign(new Error('too large'), { code: 413 }); }
  return s;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, 'ok');
    if (req.method === 'OPTIONS' && ['/subscribe', '/manage'].includes(url.pathname)) return send(res, 204, undefined, cors);

    if (req.method === 'POST' && url.pathname === '/subscribe') {
      const visitor = String(req.headers['x-real-ip'] || 'unknown');
      const b = JSON.parse(await body(req) || '{}');
      const email = cleanEmail(b.email);
      if (!email) return send(res, 400, { error: 'Enter an e-mail address we can write to.' }, cors);
      if (!perVisitor(visitor)) return send(res, 429, { error: 'Too many tries from here. Please try again in an hour.' }, cors);
      const sub = store.subscribe(email, cleanSystems(b.systems, (await known()).map((s) => s.slug)));
      const recently = sub.askedAt && Date.now() - Date.parse(sub.askedAt) < 86400e3;
      if (!recently && perDay('all')) {
        store.markAsked(sub.id);
        mail.send(confirmMail(sub, KEY)).catch((e) => console.log(`a confirmation mail failed: ${e.code || e.message}`));
      }
      return send(res, 202, { ok: true, message: 'Check your inbox: we have sent a link to confirm.' }, cors);
    }

    if (req.method === 'POST' && url.pathname === '/manage') {
      const b = JSON.parse(await body(req) || '{}');
      if (!linkOk(b.id, b.t, KEY)) return send(res, 403, { error: 'This link is not valid. Use the newest mail from Zivyaa Status.' }, cors);
      let sub = store.byId(b.id);
      if (!sub) return send(res, 404, { error: 'This address is no longer subscribed. You can subscribe again on the status page.' }, cors);
      const list = await known();
      if (b.action === 'confirm') { store.confirm(sub.id); sub = store.byId(sub.id); }
      else if (b.action === 'update') store.setSystems(sub.id, cleanSystems(b.systems, list.map((s) => s.slug)));
      else if (b.action === 'unsubscribe') { store.erase(sub.id); return send(res, 200, { ok: true }, cors); }
      else if (b.action !== 'get') return send(res, 400, { error: 'Unknown action.' }, cors);
      sub = store.byId(sub.id);
      return send(res, 200, { email: sub.email, confirmed: sub.confirmed, systems: sub.systems, all: list }, cors);
    }

    if (req.method === 'POST' && url.pathname === '/unsubscribe') {
      const id = url.searchParams.get('id'), t = url.searchParams.get('t');
      if (!linkOk(id, t, KEY)) return send(res, 403, { error: 'not valid' });
      store.erase(id);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    if (e.code === 413) return send(res, 413, { error: 'too large' });
    if (e instanceof SyntaxError) return send(res, 400, { error: 'not JSON' });
    console.log(`error: ${e.message}`);
    return send(res, 500, { error: 'Something went wrong. Please try again.' });
  }
});

// Addresses never confirmed are erased after 7 days, checked every hour.
setInterval(() => { const n = store.eraseUnconfirmed(7); if (n) console.log(`erased ${n} unconfirmed address(es)`); }, 3600e3).unref();
server.listen(Number(process.env.PORT || 8090), '127.0.0.1', () => console.log('status subscriptions on 127.0.0.1:' + (process.env.PORT || 8090)));
