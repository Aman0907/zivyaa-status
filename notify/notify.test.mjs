// node --test — the notifier's decisions: what to mail, to whom, with which links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { messageFor, recipients, mailFor, linkToken, cleanTitle } from './notify.mjs';

const known = [{ slug: 'works-office', name: 'Works · Office' }, { slug: 'works-mail', name: 'Works · Mail' }];
const issue = (over = {}) => ({
  number: 7, state: 'open', title: '🛑 Works · Office is down', author_association: 'OWNER', created_at: '2026-12-04T10:00:00Z',
  body: 'In [`abc1234`](https://x), Works · Office (https://office.zivyaa.in/api/v1/platform) was **down**:', labels: [{ name: 'status' }, { name: 'works-office' }], ...over,
});

test('a new incident is mailed once, when its status label goes on, naming the system', () => {
  const m = messageFor('issues', { action: 'labeled', label: { name: 'status' }, issue: issue() }, known);
  assert.equal(m.subject, '[Incident] Works · Office is down');
  assert.deepEqual(m.slugs, ['works-office']);
  assert.ok(m.lines.some((l) => l === 'Affects: Works · Office.'));
  assert.ok(messageFor('issues', { action: 'labeled', label: { name: 'works-office' }, issue: issue() }, known).skip);
});

test("a stranger's issue or comment is never mailed", () => {
  assert.ok(messageFor('issues', { action: 'labeled', label: { name: 'status' }, issue: issue({ author_association: 'NONE' }) }, known).skip);
  const c = { body: 'click https://evil.example', author_association: 'NONE', created_at: '2026-12-04T10:05:00Z' };
  assert.ok(messageFor('issue_comment', { action: 'created', comment: c, issue: issue() }, known).skip);
});

test('an update is mailed in plain words; Upptime\'s "Resolved" comment waits for the close', () => {
  const u = messageFor('issue_comment', { action: 'created', issue: issue(), comment: { body: 'We found the cause: **the database** restarted.', author_association: 'OWNER', created_at: '2026-12-04T10:05:00Z' } }, known);
  assert.equal(u.subject, '[Update] Works · Office is down');
  assert.ok(u.lines.includes('We found the cause: the database restarted.'));
  const r = messageFor('issue_comment', { action: 'created', issue: issue(), comment: { body: '**Resolved:** Works · Office is back up in [`a`](x) after 5 minutes.', author_association: 'OWNER' } }, known);
  assert.ok(r.skip);
  const closed = messageFor('issues', { action: 'closed', issue: issue({ state: 'closed', closed_at: '2026-12-04T10:10:00Z' }), resolvedNote: 'Works · Office is back up after 5 minutes.' }, known);
  assert.equal(closed.subject, '[Resolved] Works · Office is down');
  assert.ok(closed.lines.includes('Works · Office is back up after 5 minutes.'));
});

test('maintenance is mailed with its window and the systems it names', () => {
  const body = '<!--\nstart: 2026-12-06T20:30:00Z\nend: 2026-12-06T21:30:00Z\nexpectedDown: works-mail\n-->\nDatabase upgrade.';
  const m = messageFor('issues', { action: 'labeled', label: { name: 'maintenance' }, issue: issue({ title: 'Database upgrade', body, labels: [{ name: 'maintenance' }] }) }, known);
  assert.equal(m.subject, '[Scheduled maintenance] Database upgrade');
  assert.deepEqual(m.slugs, ['works-mail']);
  assert.ok(m.lines.some((l) => l.startsWith('From 7 Dec')));
});

test('only confirmed subscribers who chose an affected system (or all systems) hear about it', () => {
  const subs = [
    { _id: 'a', email: 'a@x.in', confirmed: true, components: [] },
    { _id: 'b', email: 'b@x.in', confirmed: true, components: ['works-office'] },
    { _id: 'c', email: 'c@x.in', confirmed: true, components: ['works-mail'] },
    { _id: 'd', email: 'd@x.in', confirmed: false, components: [] },
  ];
  assert.deepEqual(recipients(subs, ['works-office']).map((s) => s._id), ['a', 'b']);
  assert.deepEqual(recipients(subs, []).map((s) => s._id), ['a', 'b', 'c']);
});

test('every mail carries the manage link and RFC 8058 one-click unsubscribe', () => {
  const m = mailFor({ _id: 'statusSubscriber.1', email: 'a@x.in' }, { subject: 's', lines: ['x'] }, 'k');
  assert.match(m.text, /manage\.html#id=statusSubscriber\.1&t=/);
  assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(m.headers['List-Unsubscribe'], /^<https:\/\/zivyaa\.co\.in\/api\/status\?a=unsubscribe&id=statusSubscriber\.1&t=/);
});

// The website checks the links this makes (Aman0907/zivyaa_website tests/status-api.test.ts holds the same vector).
test('links are signed exactly as the website checks them', () => {
  const id = 'statusSubscriber.00000000-0000-4000-8000-000000000000';
  assert.equal(linkToken(id, 'k'), createHmac('sha256', 'k').update(`status-link:${id}`).digest('base64url'));
  assert.equal(linkToken(id, 'k'), '-1xiDYtij9ZLqfCeeRTwLiilavgs0zlBPr5LF0FZC3c');
});

test('titles lose Upptime\'s emoji', () => {
  assert.equal(cleanTitle('⚠️ Works · Mail has degraded performance'), 'Works · Mail has degraded performance');
});
