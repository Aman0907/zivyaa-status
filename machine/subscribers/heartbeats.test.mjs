// node --test machine/subscribers/heartbeats.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEARTBEATS, heartbeatOf, heartbeatStep, heartbeatMail } from './heartbeats.mjs';

const env = { HEARTBEAT_TOKEN: 'w'.repeat(48), HEARTBEAT_TOKEN_PLATFORM_STAGING: 'p'.repeat(48) };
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
