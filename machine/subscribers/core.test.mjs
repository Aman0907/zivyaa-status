// node --test machine/subscribers/core.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanEmail, cleanSystems, confirmMail, limiter, linkOk, linkToken, mailFor, messageFor, oneClickUrl, recipients } from './core.mjs';

const KEY = 'k'.repeat(32), ID = 'a'.repeat(32);
const known = [{ slug: 'works-mail', name: 'Mail' }, { slug: 'works-office', name: 'Office' }];
const issue = (o = {}) => ({ number: 7, title: '🛑 Works · Mail is down', author_association: 'OWNER', labels: [{ name: 'status' }, { name: 'works-mail' }],
  created_at: '2026-12-04T04:00:00Z', state: 'open', body: '', ...o });

test('links are signed, and a changed id or token is refused', () => {
  assert.equal(linkOk(ID, linkToken(ID, KEY), KEY), true);
  assert.equal(linkOk('b'.repeat(32), linkToken(ID, KEY), KEY), false);
  assert.equal(linkOk(ID, 'x', KEY), false);
  assert.equal(linkOk('../etc', linkToken('../etc', KEY), KEY), false);
  assert.match(oneClickUrl(ID, KEY), /^https:\/\/status-api\.zivyaa\.co\.in\/unsubscribe\?id=a{32}&t=/);
});

test('addresses and systems are cleaned', () => {
  assert.equal(cleanEmail(' Ravi@Example.IN '), 'ravi@example.in');
  for (const bad of ['', 'no-at', 'a@b', 'a b@c.in', '<a@b.in>', 'x'.repeat(250) + '@b.in']) assert.equal(cleanEmail(bad), null, bad);
  assert.deepEqual(cleanSystems(['works-mail', 'nope', 'works-mail'], known.map((k) => k.slug)), ['works-mail']);
  assert.deepEqual(cleanSystems('works-mail', ['works-mail']), []);
});

test('only the owner\'s and collaborators\' incidents and words are mailed', () => {
  assert.equal(messageFor('opened', issue({ author_association: 'NONE' }), known), null);
  assert.equal(messageFor('opened', issue({ labels: [{ name: 'bug' }] }), known), null);
  const m = messageFor('opened', issue(), known);
  assert.equal(m.subject, '[Incident] Works · Mail is down');
  assert.deepEqual(m.slugs, ['works-mail']);
  assert.ok(m.lines.includes('Affects: Mail.'));
  assert.equal(messageFor('update', issue(), known, { comment: { author_association: 'NONE', body: 'hi' } }), null);
  assert.equal(messageFor('update', issue(), known, { comment: { author_association: 'OWNER', body: '**Resolved:** back up' } }), null);
  assert.equal(messageFor('update', issue(), known, { comment: { author_association: 'OWNER', body: 'Fix is going out', created_at: '2026-12-04T04:20:00Z' } }).subject, '[Update] Works · Mail is down');
  assert.match(messageFor('closed', issue({ state: 'closed', closed_at: '2026-12-04T04:40:00Z' }), known, { resolvedNote: 'Mail is back up' }).lines.join(' '), /Resolved: .*Mail is back up/);
});

test('maintenance needs a start and an end, and names its systems', () => {
  const body = '<!--\nstart: 2026-12-05T20:30:00Z\nend: 2026-12-05T21:30:00Z\nexpectedDown: works-office\n-->\nUpgrading the server.';
  assert.equal(messageFor('opened', issue({ labels: [{ name: 'maintenance' }], body: 'no times' }), known), null);
  const m = messageFor('opened', issue({ labels: [{ name: 'maintenance' }], body }), known);
  assert.equal(m.subject, '[Scheduled maintenance] Works · Mail is down');
  assert.deepEqual(m.slugs, ['works-office']);
  assert.ok(m.lines.some((l) => /6 Dec.*02:00 am IST|Dec.*IST/.test(l)));
});

test('who hears: confirmed only; every system, or one of the affected', () => {
  const subs = [{ id: '1', email: 'a@x.in', confirmed: true, systems: [] }, { id: '2', email: 'b@x.in', confirmed: true, systems: ['works-office'] },
    { id: '3', email: 'c@x.in', confirmed: false, systems: [] }, { id: '4', email: 'd@x.in', confirmed: true, systems: ['works-mail'] }];
  assert.deepEqual(recipients(subs, ['works-mail']).map((s) => s.id), ['1', '4']);
  assert.deepEqual(recipients(subs, []).map((s) => s.id), ['1', '2', '4']);
  // The sign-in is behind every product: its incidents reach everyone confirmed, whatever they chose.
  assert.deepEqual(recipients(subs, ['works-sign-in-accounts'], ['works-sign-in-accounts']).map((s) => s.id), ['1', '2', '4']);
});

test('every mail carries the one-click stop (RFC 8058); the confirmation never mails an unconfirmed address twice in the copy', () => {
  const m = mailFor({ id: ID, email: 'a@x.in' }, { subject: 's', lines: ['l'] }, KEY);
  assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(m.headers['List-Unsubscribe'], /^<https:\/\/status-api\.zivyaa\.co\.in\/unsubscribe\?id=/);
  assert.match(confirmMail({ id: ID, email: 'a@x.in', confirmed: false }, KEY).text, /manage\.html#id=a{32}&t=.+&confirm=1/);
  assert.doesNotMatch(confirmMail({ id: ID, email: 'a@x.in', confirmed: true }, KEY).text, /confirm=1/);
});

test('limits count within their window', () => {
  const l = limiter(2, 1000);
  assert.equal(l('x', 0), true); assert.equal(l('x', 10), true); assert.equal(l('x', 20), false); assert.equal(l('x', 1500), true);
});
