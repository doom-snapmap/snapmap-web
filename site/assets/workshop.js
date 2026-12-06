'use strict';
(async function () {
  const status = document.getElementById('ws-status');
  function say(text) {
    if (status) status.textContent = text;
  }

  // Catalog: the sort menu applies on change. Without JS the Search button submits the form.
  const sort = document.querySelector('.wk-toolbar select[name=sort]');
  if (sort && sort.form)
    sort.addEventListener('change', function () {
      sort.form.requestSubmit();
    });

  // Dates are rendered as absolute text on the server. Recent ones read better as relative.
  const rtf = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;
  if (rtf)
    document.querySelectorAll('time[data-rel]').forEach(function (node) {
      const then = Date.parse(node.getAttribute('datetime'));
      if (Number.isNaN(then)) return;
      const seconds = (then - Date.now()) / 1000;
      const units = [
        ['day', 86400, 30],
        ['hour', 3600, 24],
        ['minute', 60, 60]
      ];
      node.title = node.textContent;
      if (seconds > 0 || seconds < -30 * 86400) return;
      for (const [unit, span] of units) {
        if (Math.abs(seconds) >= span) {
          node.textContent = rtf.format(Math.round(seconds / span), unit);
          return;
        }
      }
      node.textContent = 'just now';
    });

  // Gallery: thumbnails swap the large image. Without JS they open the image itself.
  const shot = document.getElementById('ws-shot');
  document.querySelectorAll('[data-shot]').forEach(function (thumb) {
    thumb.addEventListener('click', function (event) {
      if (!shot) return;
      event.preventDefault();
      shot.src = thumb.getAttribute('href');
      const n = thumb.querySelector('img');
      if (n) shot.alt = n.alt.replace('Show screenshot', 'Screenshot');
      document.querySelectorAll('[data-shot]').forEach(function (other) {
        if (other === thumb) other.setAttribute('aria-current', 'true');
        else other.removeAttribute('aria-current');
      });
    });
  });

  async function request(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', ...options });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The request failed.');
    return data;
  }
  function post(url, value) {
    return request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value)
    });
  }

  // Report dialog: opens from the rail, closes on Cancel, the close button, Escape and a backdrop click.
  const dialog = document.getElementById('ws-report');
  if (dialog) {
    const form = dialog.querySelector('form');
    const note = form.querySelector('[role=status]');
    const opener = document.querySelector('[data-report-open]');
    if (opener)
      opener.addEventListener('click', function () {
        note.textContent = '';
        dialog.showModal();
        form.elements.reason.focus();
      });
    dialog.querySelectorAll('[data-report-close]').forEach(function (button) {
      button.addEventListener('click', function () {
        dialog.close();
      });
    });
    // A click that lands on the dialog element itself is on the backdrop: the form fills the box.
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) dialog.close();
    });
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        await post('/workshop/mods/' + form.dataset.report + '/report', { reason: form.elements.reason.value });
        form.reset();
        dialog.close();
        say('Report submitted.');
      } catch (error) {
        note.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
  }

  // Subscribe toggle. The label and aria-pressed carry the state; studio.css and workshop.css
  // draw the pressed look and swap the two pre-rendered icons.
  const subscribe = document.querySelector('[data-subscribe]');
  if (!subscribe) return;
  const label = subscribe.querySelector('[data-sub-label]') || subscribe;
  let active = false;
  function refresh(subscriptions) {
    active = subscriptions.some((s) => s.mod === subscribe.dataset.subscribe && s.state === 'subscribed');
    label.textContent = active ? 'Unsubscribe' : 'Subscribe';
    subscribe.setAttribute('aria-pressed', String(active));
  }
  subscribe.disabled = true;
  try {
    refresh((await request('/account/subscriptions')).subscriptions);
  } catch (error) {
    say(error.message);
  } finally {
    subscribe.disabled = false;
  }
  subscribe.addEventListener('click', async function () {
    subscribe.disabled = true;
    try {
      const result = await post('/account/subscriptions', {
        subscriptions: [
          { mod: subscribe.dataset.subscribe, state: active ? 'unsubscribed' : 'subscribed', changed_at: Date.now() }
        ]
      });
      refresh(result.subscriptions);
      say(active ? 'Subscribed.' : 'Unsubscribed.');
    } catch (error) {
      say(error.message);
    } finally {
      subscribe.disabled = false;
    }
  });
})();
