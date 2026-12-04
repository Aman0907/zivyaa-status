// node --test machine/subscribers/store.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from './store.mjs';

test('subscribe, confirm, choose, erase — and each event mailed once', () => {
  const s = openStore(join(mkdtempSync(join(tmpdir(), 'st-')), 'x.db'));
  const a = s.subscribe('a@x.in', ['works-mail']);
  assert.match(a.id, /^[0-9a-f]{32}$/);
  assert.equal(s.subscribe('a@x.in', []).id, a.id);            // the same address is the same row
  assert.deepEqual(s.byId(a.id).systems, []);                   // unconfirmed: the newest choice stands
  s.confirm(a.id); s.subscribe('a@x.in', ['works-office']);
  assert.deepEqual(s.byId(a.id).systems, []);                   // confirmed: a stranger re-typing it changes nothing
  s.setSystems(a.id, ['works-office']);
  assert.deepEqual(s.confirmed().map((x) => x.systems), [['works-office']]);
  assert.equal(s.firstTime('opened:1'), true); assert.equal(s.firstTime('opened:1'), false);
  assert.equal(s.erase(a.id), true); assert.equal(s.byId(a.id), null);
  s.setCursor('issues', 't1'); s.setCursor('issues', 't2'); assert.equal(s.getCursor('issues'), 't2');
});
