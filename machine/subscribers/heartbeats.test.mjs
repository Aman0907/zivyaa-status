// node --test machine/subscribers/heartbeats.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HEARTBEATS, heartbeatOf, heartbeatPauseOf, heartbeatStep, heartbeatMail, quietFor } from './heartbeats.mjs';

const env = { HEARTBEAT_TOKEN: 'w'.repeat(48), HEARTBEAT_TOKEN_PLATFORM_STAGING: 'p'.repeat(48),
  HEARTBEAT_TOKEN_PLATFORM_CI_QUEUE: 'q'.repeat(48), HEARTBEAT_TOKEN_PLATFORM_CI_NIGHTLY: 'n'.repeat(48) };
const T = Date.parse('2026-12-27T14:00:00Z'), min = (n) => new Date(T - n * 60e3).toISOString();

test('each machine is found by its own token only; none without one', () => {
  assert.equal(heartbeatOf(`/heartbeat/${'w'.repeat(48)}`, env).id, 'works');
  assert.equal(heartbeatOf(`/heartbeat/${'p'.repeat(48)}`, env).id, 'platform-staging');
  for (const p of ['/heartbeat/', `/heartbeat/${'w'.repeat(47)}`, `/heartbeat/${'x'.repeat(48)}`, '/other', `/heartbeat/${'w'.repeat(48)}/x`]) assert.equal(heartbeatOf(p, env), null);
  assert.equal(heartbeatOf('/heartbeat/', { HEARTBEAT_TOKEN: '' }), null);
  assert.equal(heartbeatOf(`/heartbeat/${'p'.repeat(48)}`, { HEARTBEAT_TOKEN: 'w'.repeat(48) }), null);
});

test('the rows are apart: own token, own cursor', () => {
  assert.equal(new Set(HEARTBEATS.map((h) => h.token)).size, HEARTBEATS.length);
  assert.equal(new Set(HEARTBEATS.map((h) => h.cursor)).size, HEARTBEATS.length);
  assert.equal(HEARTBEATS.find((h) => h.id === 'works').cursor, 'heartbeat'); // the first machine's record kept as it was
});

test('quiet 10 minutes: alarm; again each hour; once when back; nothing before a first post', () => {
  assert.equal(heartbeatStep({ last: null }, T), null);
  assert.equal(heartbeatStep({ last: min(9) }, T), null);
  assert.equal(heartbeatStep({ last: min(10) }, T), 'alarm');
  assert.equal(heartbeatStep({ last: min(40), state: 'quiet', mailedAt: min(30) }, T), null);
  assert.equal(heartbeatStep({ last: min(90), state: 'quiet', mailedAt: min(60) }, T), 'alarm');
  assert.equal(heartbeatStep({ last: min(1), state: 'quiet', mailedAt: min(30) }, T), 'resolved');
  assert.equal(heartbeatStep({ last: min(1), state: 'ok' }, T), null);
});

test('the mail names the machine that went quiet', () => {
  const p = HEARTBEATS.find((h) => h.id === 'platform-staging'), w = HEARTBEATS.find((h) => h.id === 'works');
  assert.match(heartbeatMail(p, 'alarm', min(12), T).subject, /^\[ALARM\] The platform staging machine has gone quiet \(12 min\)$/);
  assert.match(heartbeatMail(p, 'alarm', min(12), T).text, /platform staging/);
  assert.equal(heartbeatMail(w, 'alarm', min(12), T).subject, "[ALARM] Zivyaa's main machine has gone quiet (12 min)");
  assert.equal(heartbeatMail(p, 'resolved', min(1), T).subject, '[Resolved] The platform staging machine is sending its heartbeat again');
});

test('the CI rows: each by its own token, its pause by the same token, nothing else is a pause', () => {
  assert.equal(heartbeatOf(`/heartbeat/${'q'.repeat(48)}`, env).id, 'platform-ci-queue');
  assert.equal(heartbeatOf(`/heartbeat/${'n'.repeat(48)}`, env).id, 'platform-ci-nightly');
  assert.equal(heartbeatPauseOf(`/heartbeat/${'q'.repeat(48)}/pause`, env).id, 'platform-ci-queue');
  assert.equal(heartbeatPauseOf(`/heartbeat/${'w'.repeat(48)}/pause`, env).id, 'works');
  for (const p of [`/heartbeat/${'q'.repeat(48)}`, `/heartbeat/${'x'.repeat(48)}/pause`, '/heartbeat//pause', `/heartbeat/${'q'.repeat(48)}/pause/`, `/heartbeat/${'q'.repeat(48)}/x/pause`]) assert.equal(heartbeatPauseOf(p, env), null);
  assert.equal(heartbeatOf(`/heartbeat/${'q'.repeat(48)}/pause`, env), null); // a pause is never counted as a post
});

test('each row its own period: the queue 45 minutes, the nightly 26 hours, the machines 10', () => {
  const q = HEARTBEATS.find((h) => h.id === 'platform-ci-queue'), n = HEARTBEATS.find((h) => h.id === 'platform-ci-nightly');
  assert.equal(heartbeatStep({ last: min(44) }, T, q.quietMin), null);
  assert.equal(heartbeatStep({ last: min(45) }, T, q.quietMin), 'alarm');
  assert.equal(heartbeatStep({ last: min(26 * 60 - 1) }, T, n.quietMin), null);
  assert.equal(heartbeatStep({ last: min(26 * 60) }, T, n.quietMin), 'alarm');
  assert.equal(heartbeatStep({ last: min(44), state: 'quiet', mailedAt: min(50) }, T, q.quietMin), 'resolved');
  assert.equal(HEARTBEATS.find((h) => h.id === 'works').quietMin, undefined); // the machines keep the 10-minute default
});

test('a pause after the last post holds the alarm; the next post ends it by itself', () => {
  assert.equal(heartbeatStep({ last: min(300), pausedAt: min(200) }, T, 45), null);
  assert.equal(heartbeatStep({ last: min(300), pausedAt: min(300) }, T, 45), null);
  assert.equal(heartbeatStep({ last: min(300), pausedAt: min(301) }, T, 45), 'alarm'); // paused before the last post: over
  assert.equal(heartbeatStep({ last: min(300), state: 'quiet', mailedAt: min(10), pausedAt: min(5) }, T, 45), null);
  assert.equal(heartbeatStep({ last: min(1), state: 'quiet', mailedAt: min(10), pausedAt: min(5) }, T, 45), 'resolved');
});

test('the CI mail says what stopped, in hours once it is long', () => {
  const n = HEARTBEATS.find((h) => h.id === 'platform-ci-nightly'), m = heartbeatMail(n, 'alarm', min(27 * 60 + 5), T);
  assert.equal(m.subject, "[ALARM] The platform's nightly CI run has gone quiet (27 h)");
  assert.match(m.text, /did not start or did not finish/);
  assert.doesNotMatch(m.text, /machine may be off/);
  assert.equal(quietFor(119), '119 min');
  assert.equal(quietFor(120), '2 h');
});

test('private: no heartbeat row is a component of the public status page', () => {
  const page = readFileSync(new URL('../../.upptimerc.yml', import.meta.url), 'utf8');
  for (const h of HEARTBEATS) {
    assert.doesNotMatch(page, new RegExp(h.id), h.id);
    assert.doesNotMatch(page, new RegExp(h.where.replace(/[.*+?^${}()|[\]\\']/g, '.'), 'i'), h.where);
  }
  assert.doesNotMatch(page, /heartbeat/i);
});
