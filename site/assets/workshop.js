'use strict';
(async function () {
  const subscribe = document.querySelector('[data-subscribe]');
  const status = document.getElementById('ws-status');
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
  const dialog = document.getElementById('ws-report');
  if (dialog) {
    document.querySelector('[data-report-open]').addEventListener('click', () => dialog.showModal());
    document.querySelector('[data-report-close]').addEventListener('click', () => dialog.close());
    const form = dialog.querySelector('form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('button');
      submit.disabled = true;
      try {
        await post('/workshop/mods/' + form.dataset.report + '/report', { reason: form.elements.reason.value });
        form.reset();
        dialog.close();
        status.textContent = 'Report submitted.';
      } catch (error) {
        form.querySelector('[role=status]').textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
  }
  if (!subscribe) return;
  let active = false;
  function refresh(subscriptions) {
    active = subscriptions.some((s) => s.mod === subscribe.dataset.subscribe && s.state === 'subscribed');
    subscribe.textContent = active ? 'Unsubscribe' : 'Subscribe';
    subscribe.setAttribute('aria-pressed', String(active));
  }
  subscribe.disabled = true;
  try {
    refresh((await request('/account/subscriptions')).subscriptions);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    subscribe.disabled = false;
  }
  subscribe.addEventListener('click', async () => {
    subscribe.disabled = true;
    try {
      const result = await post('/account/subscriptions', {
        subscriptions: [
          { mod: subscribe.dataset.subscribe, state: active ? 'unsubscribed' : 'subscribed', changed_at: Date.now() }
        ]
      });
      refresh(result.subscriptions);
      status.textContent = active ? 'Subscribed.' : 'Unsubscribed.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      subscribe.disabled = false;
    }
  });
})();
