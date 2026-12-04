/* The subscriber's own page (manage.html): confirm, choose systems, or stop — zivyaa.co.in/api/status. */
(() => {
  'use strict';
  const API = 'https://zivyaa.co.in/api/status';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const p = new URLSearchParams(location.hash.slice(1));
  const id = p.get('id'), t = p.get('t');
  const lead = (text) => { $('m-lead').textContent = text; };
  const say = (text, ok) => { $('m-msg').textContent = text; $('m-msg').className = `msg ${ok ? 'ok' : 'err'}`; };

  async function call(action, extra = {}) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id, t, ...extra }) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'That did not work just now. Please try again in a few minutes.');
    return out;
  }

  async function start() {
    if (!id || !t) return lead('This page opens from the link in a mail from Zivyaa Status.');
    try {
      let confirmedNow = false;
      if (p.get('confirm') === '1') { await call('confirm'); confirmedNow = true; }
      const me = await call('get');
      const all = !me.components.length;
      $('m-systems').innerHTML = me.systems.map((s) => `<label><input type="checkbox" value="${esc(s.slug)}" ${all || me.components.includes(s.slug) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('');
      lead(`${confirmedNow ? 'Subscription confirmed. ' : ''}Mails go to ${me.email}.`);
      $('m-form').hidden = false;
    } catch (e) {
      lead(e.message);
    }
  }

  $('m-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const components = [...document.querySelectorAll('#m-systems input:checked')].map((i) => i.value);
    if (!components.length) return say('Tick at least one system — or use "Stop all mails".');
    $('m-save').disabled = true;
    try { await call('update', { components }); say('Saved.', true); } catch (err) { say(err.message); } finally { $('m-save').disabled = false; }
  });
  $('m-stop').addEventListener('click', async () => {
    if (!window.confirm('Stop all mails from Zivyaa Status and erase this address?')) return;
    try {
      await call('unsubscribe');
      $('m-form').hidden = true;
      lead('Done — no more mails, and your address has been erased. You can subscribe again on the status page at any time.');
    } catch (err) { say(err.message); }
  });
  start();
})();
