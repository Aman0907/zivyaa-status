/* The subscriber's own page, opened from the link in a Zivyaa Status mail (#id=…&t=…, after "#" so it never reaches a
   server log): confirms a new subscription, lets the subscriber choose systems, or stops and erases it — through the
   status machine's API (status-api.zivyaa.co.in, machine/subscribers/server.mjs). */
(() => {
  'use strict';
  const API = 'https://status-api.zivyaa.co.in/manage';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const p = new URLSearchParams(location.hash.slice(1));
  const id = p.get('id'), t = p.get('t');
  const lead = (text) => { $('m-lead').textContent = text; };
  const say = (text, ok) => { $('m-msg').textContent = text; $('m-msg').className = `msg ${ok ? 'ok' : 'err'}`; };
  let all = [], NAMES = {};
  const named = (s) => (NAMES[s.slug] ? NAMES[s.slug][0] : s.name);

  async function call(action, extra = {}) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id, t, ...extra }) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'That did not work just now. Please try again in a few minutes.');
    return out;
  }
  function draw(me) {
    all = me.all;
    const every = !me.systems.length;
    $('m-systems').innerHTML = all.filter((s) => !s.everyone).map((s) => `<label><input type="checkbox" value="${esc(s.slug)}" ${every || me.systems.includes(s.slug) ? 'checked' : ''}> ${esc(named(s))}</label>`).join('');
  }
  async function start() {
    if (!id || !t) return lead('This page opens from the link in a mail from Zivyaa Status.');
    NAMES = await fetch('names.json').then((r) => r.json()).catch(() => ({}));
    try {
      const confirming = p.get('confirm') === '1';
      const me = await call(confirming ? 'confirm' : 'get');
      draw(me);
      lead(`${confirming ? 'Subscription confirmed. ' : ''}Mails go to ${me.email}.`);
      $('m-form').hidden = false;
      // The link has done its work: keep it out of the address bar and the history.
      history.replaceState(null, '', location.pathname);
    } catch (e) { lead(e.message); }
  }
  $('m-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const boxes = [...document.querySelectorAll('#m-systems input')], picked = boxes.filter((i) => i.checked).map((i) => i.value);
    if (!picked.length) return say('Tick at least one system — or use "Stop all mails".');
    $('m-save').disabled = true;
    try { draw(await call('update', { systems: picked.length === boxes.length ? [] : picked })); say('Saved.', true); }
    catch (err) { say(err.message); } finally { $('m-save').disabled = false; }
  });
  $('m-stop').addEventListener('click', async () => {
    if (!window.confirm('Stop all mails from Zivyaa Status and erase this address?')) return;
    try { await call('unsubscribe'); $('m-form').hidden = true; lead('Done — no more mails, and your address has been erased. You can subscribe again on the status page at any time.'); }
    catch (err) { say(err.message); }
  });
  start();
})();
