'use strict';
(async function () {
  const status = document.getElementById('ws-status');
  function say(text) {
    if (status) status.textContent = text;
  }

  function makeSvg(paths, cls) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', cls || 'ic ic-sm');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    paths.forEach(function (d) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    });
    return svg;
  }

  // Dates are rendered as absolute text on the server. Recent ones read better as relative.
  const rtf = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;
  function formatRelativeDates(root) {
    if (!rtf || !root) return;
    root.querySelectorAll('time[data-rel]').forEach(function (node) {
      const then = Date.parse(node.getAttribute('datetime'));
      if (Number.isNaN(then)) return;
      const seconds = (then - Date.now()) / 1000;
      const units = [
        ['day', 86400, 30],
        ['hour', 3600, 24],
        ['minute', 60, 60]
      ];
      if (!node.title) node.title = node.textContent;
      if (seconds > 0 || seconds < -30 * 86400) return;
      for (const [unit, span] of units) {
        if (Math.abs(seconds) >= span) {
          node.textContent = rtf.format(Math.round(seconds / span), unit);
          return;
        }
      }
      node.textContent = 'just now';
    });
  }
  formatRelativeDates(document);

  // Catalog: sort menu, clear search button, and multi-select tag filter dropdown.
  const catalogForm = document.getElementById('ws-catalog-form') || document.querySelector('.wk-toolbar');
  const sort = catalogForm ? catalogForm.querySelector('select[name=sort]') : null;
  if (sort && sort.form)
    sort.addEventListener('change', function () {
      sort.form.requestSubmit();
    });
  const search = document.querySelector('.wk-q input');
  if (search) {
    const clear = document.querySelector('.wk-clear');
    const syncClear = () => { clear.hidden = !search.value; };
    search.parentElement.classList.add('wk-enhanced');
    search.addEventListener('input', syncClear);
    window.addEventListener('pageshow', syncClear);
    clear.addEventListener('click', function () {
      search.value = '';
      syncClear();
      search.focus();
    });
    syncClear();
  }

  const filterEl = document.getElementById('ws-filter');
  if (filterEl && catalogForm) {
    const summaryBtn = filterEl.querySelector('.wk-filter-btn');
    const countBadge = document.getElementById('ws-filter-count');
    const allBtn = filterEl.querySelector('[data-filter-all]');
    const boxes = Array.from(filterEl.querySelectorAll('.wk-filter-cb'));
    let filterAbort = null;
    let filterTimer = 0;

    function syncFilterSummary() {
      const active = boxes.filter((cb) => cb.checked).map((cb) => cb.value);
      const customCount = catalogForm.querySelectorAll('[data-custom-tag]').length;
      const count = active.length;
      if (summaryBtn) {
        summaryBtn.classList.toggle('is-active', count > 0);
        const title = count ? 'Filter by tag (' + active.join(', ') + ')' : 'Filter by tag';
        summaryBtn.title = title;
        summaryBtn.setAttribute('aria-label', title);
      }
      if (countBadge) {
        countBadge.hidden = count === 0;
        countBadge.textContent = String(count);
      }
      if (allBtn) {
        allBtn.setAttribute('aria-pressed', count === 0 && customCount === 0 ? 'true' : 'false');
      }
    }

    function buildCatalogUrl() {
      const params = new URLSearchParams();
      const qVal = search ? search.value.trim() : '';
      if (qVal) params.set('q', qVal);
      boxes.forEach(function (cb) {
        if (cb.checked) params.append('tag', cb.value);
      });
      catalogForm.querySelectorAll('[data-custom-tag]').forEach(function (inp) {
        if (inp.value) params.append('tag', inp.value);
      });
      if (sort && sort.value) params.set('sort', sort.value);
      return '/workshop' + (params.size ? '?' + params.toString() : '');
    }

    async function refreshCatalogResults() {
      const resultsEl = document.getElementById('ws-catalog-results');
      const nextUrl = buildCatalogUrl();
      if (!resultsEl || typeof DOMParser === 'undefined') {
        window.location.assign(nextUrl);
        return;
      }
      if (filterAbort) filterAbort.abort();
      const controller = new AbortController();
      filterAbort = controller;
      try {
        const res = await fetch(nextUrl, { credentials: 'same-origin', signal: controller.signal });
        if (!res.ok) return;
        const html = await res.text();
        if (controller.signal.aborted) return;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const nextResults = doc.getElementById('ws-catalog-results');
        if (!nextResults) return;
        resultsEl.replaceWith(nextResults);
        const nextSort = doc.querySelector('.wk-toolbar select[name=sort]');
        if (sort && nextSort) {
          sort.replaceChildren(...Array.from(nextSort.children));
        }
        formatRelativeDates(nextResults);
        window.history.replaceState(null, '', nextUrl);
      } catch (err) {
        if (!err || err.name !== 'AbortError') window.location.assign(nextUrl);
      }
    }

    function scheduleCatalogRefresh() {
      window.clearTimeout(filterTimer);
      filterTimer = window.setTimeout(refreshCatalogResults, 90);
    }

    boxes.forEach(function (cb) {
      cb.addEventListener('change', function () {
        syncFilterSummary();
        scheduleCatalogRefresh();
      });
    });

    if (allBtn) {
      allBtn.addEventListener('click', function () {
        boxes.forEach(function (cb) { cb.checked = false; });
        catalogForm.querySelectorAll('[data-custom-tag]').forEach(function (inp) { inp.remove(); });
        syncFilterSummary();
        scheduleCatalogRefresh();
      });
    }

    document.addEventListener('pointerdown', function (event) {
      if (filterEl.open && (!event.target || !filterEl.contains(event.target))) {
        filterEl.open = false;
      }
    });
    filterEl.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && filterEl.open) {
        event.preventDefault();
        filterEl.open = false;
        if (summaryBtn) summaryBtn.focus();
      }
    });
    syncFilterSummary();
  }

  // Hide no-script fallback submit buttons when script runs.
  document.querySelectorAll('.wk-nojs').forEach(function (node) {
    node.hidden = true;
  });

  // Gallery: thumbnails, prev/next chevrons, keyboard arrows, and full-screen lightbox viewer.
  const galleryEl = document.getElementById('ws-gallery');
  let lightboxDlg = null;
  let lightboxImg = null;
  let lightboxCap = null;
  let lightboxPrev = null;
  let lightboxNext = null;
  let lightboxCount = null;

  function galleryShotList() {
    if (!galleryEl) return [];
    const thumbs = Array.from(galleryEl.querySelectorAll('[data-shot]'));
    if (thumbs.length) return thumbs.map((el) => el.getAttribute('href'));
    const shot = document.getElementById('ws-shot');
    return shot && shot.getAttribute('src') ? [shot.getAttribute('src')] : [];
  }

  function syncLightbox() {
    if (!lightboxDlg || !lightboxDlg.open) return;
    const urls = galleryShotList();
    if (!urls.length) {
      lightboxDlg.close();
      return;
    }
    const idx = Math.min(urls.length - 1, Math.max(0, currentShotIndex()));
    const modName = (galleryEl && galleryEl.dataset.modName) || 'Mod';
    lightboxImg.src = urls[idx];
    lightboxImg.alt = 'Screenshot ' + (idx + 1) + ' of ' + modName;
    lightboxCap.textContent = modName;
    const multi = urls.length > 1;
    lightboxPrev.hidden = !multi;
    lightboxNext.hidden = !multi;
    lightboxCount.hidden = !multi;
    lightboxCount.textContent = idx + 1 + ' / ' + urls.length;
  }

  function ensureLightbox() {
    if (lightboxDlg || typeof HTMLDialogElement === 'undefined') return lightboxDlg;
    const dlg = document.createElement('dialog');
    dlg.className = 'lightbox wk-lightbox';
    dlg.setAttribute('aria-label', 'Image viewer');

    const fig = document.createElement('figure');
    const stage = document.createElement('div');
    stage.className = 'wk-lightbox-stage';
    lightboxImg = document.createElement('img');
    lightboxImg.alt = '';
    stage.appendChild(lightboxImg);

    lightboxPrev = document.createElement('button');
    lightboxPrev.type = 'button';
    lightboxPrev.className = 'wk-shot-nav wk-shot-prev';
    lightboxPrev.setAttribute('aria-label', 'Previous screenshot');
    lightboxPrev.appendChild(makeSvg(['m15 18-6-6 6-6'], 'ic'));
    lightboxPrev.addEventListener('click', function () {
      selectShot(currentShotIndex() - 1);
    });
    stage.appendChild(lightboxPrev);

    lightboxNext = document.createElement('button');
    lightboxNext.type = 'button';
    lightboxNext.className = 'wk-shot-nav wk-shot-next';
    lightboxNext.setAttribute('aria-label', 'Next screenshot');
    lightboxNext.appendChild(makeSvg(['m9 18 6-6-6-6'], 'ic'));
    lightboxNext.addEventListener('click', function () {
      selectShot(currentShotIndex() + 1);
    });
    stage.appendChild(lightboxNext);

    fig.appendChild(stage);

    const capWrap = document.createElement('figcaption');
    lightboxCap = document.createElement('span');
    lightboxCount = document.createElement('span');
    lightboxCount.setAttribute('aria-live', 'polite');
    capWrap.appendChild(lightboxCap);
    capWrap.appendChild(lightboxCount);
    fig.appendChild(capWrap);
    dlg.appendChild(fig);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lightbox-close';
    closeBtn.setAttribute('aria-label', 'Close image viewer');
    closeBtn.appendChild(makeSvg(['M18 6 6 18', 'm6 6 12 12'], 'ic'));
    closeBtn.addEventListener('click', function () { dlg.close(); });
    dlg.appendChild(closeBtn);

    dlg.addEventListener('click', function (event) {
      if (event.target === dlg) dlg.close();
    });
    dlg.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        selectShot(currentShotIndex() - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        selectShot(currentShotIndex() + 1);
      }
    });

    let touchStartX = null;
    let touchStartY = null;
    stage.addEventListener('touchstart', function (event) {
      if (event.touches && event.touches.length === 1) {
        touchStartX = event.touches[0].clientX;
        touchStartY = event.touches[0].clientY;
      }
    }, { passive: true });
    stage.addEventListener('touchend', function (event) {
      if (touchStartX === null || !event.changedTouches || !event.changedTouches.length) return;
      const dx = event.changedTouches[0].clientX - touchStartX;
      const dy = event.changedTouches[0].clientY - touchStartY;
      touchStartX = null;
      touchStartY = null;
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        selectShot(currentShotIndex() + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });

    document.body.appendChild(dlg);
    lightboxDlg = dlg;
    return dlg;
  }

  function openLightbox() {
    const dlg = ensureLightbox();
    if (!dlg || !galleryShotList().length) return;
    if (!dlg.open) dlg.showModal();
    syncLightbox();
  }

  function selectShot(index) {
    if (!galleryEl) return;
    const thumbs = Array.from(galleryEl.querySelectorAll('[data-shot]'));
    const shot = document.getElementById('ws-shot');
    if (!shot) return;
    if (thumbs.length) {
      const next = ((index % thumbs.length) + thumbs.length) % thumbs.length;
      const thumb = thumbs[next];
      shot.src = thumb.getAttribute('href');
      shot.alt = 'Screenshot ' + (next + 1) + ' of ' + galleryEl.dataset.modName;
      thumbs.forEach(function (other, i) {
        if (i === next) other.setAttribute('aria-current', 'true');
        else other.removeAttribute('aria-current');
      });
      const counter = document.getElementById('ws-shot-count');
      if (counter) counter.textContent = next + 1 + ' / ' + thumbs.length;
    }
    syncLightbox();
  }
  function currentShotIndex() {
    if (!galleryEl) return 0;
    const thumbs = Array.from(galleryEl.querySelectorAll('[data-shot]'));
    const idx = thumbs.findIndex((el) => el.getAttribute('aria-current') === 'true');
    return idx >= 0 ? idx : 0;
  }
  if (galleryEl) {
    galleryEl.addEventListener('click', function (event) {
      if (event.target.closest && event.target.closest('[data-shot-prev]')) {
        event.preventDefault();
        selectShot(currentShotIndex() - 1);
        return;
      }
      if (event.target.closest && event.target.closest('[data-shot-next]')) {
        event.preventDefault();
        selectShot(currentShotIndex() + 1);
        return;
      }
      if (event.target && event.target.id === 'ws-shot') {
        event.preventDefault();
        openLightbox();
        return;
      }
      const thumb = event.target.closest ? event.target.closest('[data-shot]') : null;
      if (!thumb || !galleryEl.contains(thumb)) return;
      event.preventDefault();
      const thumbs = Array.from(galleryEl.querySelectorAll('[data-shot]'));
      const idx = thumbs.indexOf(thumb);
      if (idx >= 0) selectShot(idx);
    });
    galleryEl.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        selectShot(currentShotIndex() - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        selectShot(currentShotIndex() + 1);
      } else if ((event.key === 'Enter' || event.key === ' ') && event.target && event.target.classList && event.target.classList.contains('wk-shot')) {
        event.preventDefault();
        openLightbox();
      }
    });
  }

  async function request(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(data.error || 'The request failed.');
      err.status = response.status;
      err.code = data.error || '';
      throw err;
    }
    return data;
  }
  function post(url, value) {
    return request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(value)
    });
  }

  const editor = document.getElementById('ws-editor');
  if (editor) {
    const form = document.getElementById('ws-details-form');
    const hero = document.querySelector('.wk-hero');
    const picks = document.getElementById('ws-picks');
    const categories = Array.from(picks.children);
    const field = form.elements.tag;
    const note = form.querySelector('[role=status]');
    const selected = new Set();
    function feedback(message, error = false) {
      note.textContent = message;
      note.classList.toggle('is-error', error);
    }
    function refreshTags() {
      for (const button of categories) button.setAttribute('aria-pressed', selected.has(button.dataset.tag));
      picks.querySelectorAll('[data-custom]').forEach((button) => button.remove());
      for (const tag of selected) {
        if (categories.some((button) => button.dataset.tag === tag)) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'st-chip';
        button.dataset.tag = tag;
        button.dataset.custom = '';
        button.setAttribute('aria-pressed', 'true');
        button.title = 'Remove tag';
        button.textContent = tag;
        picks.append(button);
      }
      feedback('');
    }
    function resetDetails() {
      form.reset();
      selected.clear();
      hero.querySelectorAll('.wk-tags a').forEach((link) => selected.add(link.textContent));
      refreshTags();
    }
    function addTags(values) {
      const tags = values.map((value) => value.trim().toLowerCase()).filter(Boolean);
      if (tags.some((tag) => tag.length > 40)) {
        feedback('Use 40 characters or fewer per tag.', true);
        return false;
      }
      if (new Set([...selected, ...tags]).size > 12) {
        feedback('Remove a tag before adding more. You can use up to 12.', true);
        return false;
      }
      tags.forEach((tag) => selected.add(tag));
      refreshTags();
      return true;
    }
    function addCustom() {
      if (!addTags(field.value.split(','))) return false;
      field.value = '';
      return true;
    }
    function cancel() {
      if (form.querySelector('[type=submit]').disabled) return;
      resetDetails();
      editor.open = false;
      editor.querySelector('summary').focus();
    }
    function showDetails({ name, summary, tags, updated }) {
      form.elements.name.value = form.elements.name.defaultValue = name;
      form.elements.summary.value = form.elements.summary.defaultValue = summary;
      hero.querySelector('.wk-title').textContent = name;
      document.querySelector('.st-crumbs [aria-current]').textContent = name;
      document.title = name + ' | Mod Workshop | Snapmap+';
      const time = hero.querySelector('time');
      time.dateTime = new Date(updated).toISOString();
      time.title = new Date(updated).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
      time.textContent = 'just now';
      hero.querySelectorAll('.wk-lead, .wk-tags').forEach((node) => node.remove());
      if (summary) {
        const lead = document.createElement('p');
        lead.className = 'wk-lead';
        lead.textContent = summary;
        hero.append(lead);
      }
      if (tags.length) {
        const list = document.createElement('ul');
        list.className = 'st-pills wk-tags';
        for (const tag of tags) {
          const item = document.createElement('li');
          const link = document.createElement('a');
          link.className = 'st-pill';
          link.href = '/workshop?tag=' + encodeURIComponent(tag);
          link.textContent = tag;
          item.append(link);
          list.append(item);
        }
        hero.append(list);
      }
      galleryEl.dataset.modName = name;
      const shot = document.getElementById('ws-shot');
      if (shot) shot.alt = 'Screenshot ' + (currentShotIndex() + 1) + ' of ' + name;
    }
    resetDetails();
    editor.hidden = false;
    form.addEventListener('input', () => feedback(''));
    picks.addEventListener('click', function (event) {
      const button = event.target.closest('[data-tag]');
      if (!button) return;
      const tag = button.dataset.tag;
      if (selected.delete(tag)) {
        refreshTags();
        if (button.hasAttribute('data-custom')) field.focus();
      } else addTags([tag]);
    });
    form.querySelector('[data-add-tag]').addEventListener('click', function () {
      addCustom();
      field.focus();
    });
    form.querySelector('[data-cancel]').addEventListener('click', cancel);
    form.addEventListener('keydown', function (event) {
      if (event.isComposing) return;
      if (event.key === 'Escape') cancel();
      if (event.target === field && (event.key === 'Enter' || event.key === ',')) {
        event.preventDefault();
        addCustom();
      }
    });
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const name = form.elements.name.value.trim();
      if (!name) {
        feedback('Enter a title.', true);
        form.elements.name.focus();
        return;
      }
      if (!addCustom()) {
        field.focus();
        return;
      }
      const controls = Array.from(form.elements);
      controls.forEach((control) => { control.disabled = true; });
      feedback('Saving...');
      try {
        const result = await request('/workshop/mods/' + form.dataset.modId, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, summary: form.elements.summary.value, tags: [...selected] })
        });
        showDetails(result);
        feedback('Listing saved.');
      } catch (err) {
        feedback(err.message || 'Could not save listing.', true);
      } finally {
        controls.forEach((control) => { control.disabled = false; });
      }
    });
  }

  // Author Screenshots Manager: upload, reorder, set cover, and delete without page reloads.
  const mgr = document.getElementById('ws-media-mgr');
  if (mgr) {
    const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
    const modId = mgr.dataset.modId;
    const maxMedia = Number(mgr.dataset.max) || 8;
    const input = document.getElementById('ws-media-input');
    const addLabel = document.getElementById('ws-media-add-label');
    const countEl = document.getElementById('ws-media-count');
    const statusEl = document.getElementById('ws-media-status');
    const listEl = document.getElementById('ws-media-list');
    const MEDIA_ERRORS = {
      media_type: 'Screenshots must be PNG, JPEG or WebP images.',
      media_size: 'That image is too large. Screenshots can be up to 4 MB each.',
      media_limit: 'Limit of ' + maxMedia + ' screenshots reached. Remove one before adding another.',
      rate: 'You are doing that too quickly. Wait a moment and try again.'
    };
    let busy = false;
    let items = Array.from(listEl ? listEl.querySelectorAll('[data-media-key]') : []).map(function (el, idx) {
      return { key: el.dataset.mediaKey, url: el.dataset.mediaUrl, position: idx };
    });

    function mediaSay(text, tone) {
      if (!statusEl) return;
      statusEl.textContent = text || '';
      if (tone) statusEl.setAttribute('data-tone', tone);
      else statusEl.removeAttribute('data-tone');
    }

    function mediaErrorMessage(err, fallback) {
      if (err && err.code && Object.prototype.hasOwnProperty.call(MEDIA_ERRORS, err.code)) return MEDIA_ERRORS[err.code];
      if (err && err.status === 401) return 'You were signed out. Sign in again and retry.';
      if (err && err.status === 403) return 'You do not have permission to manage screenshots for this mod.';
      if (err && err.status === 429) return MEDIA_ERRORS.rate;
      return fallback;
    }

    function makeChevron(dir) {
      return makeSvg([dir === 'left' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'], 'ic ic-sm');
    }
    function makeClose() {
      return makeSvg(['M18 6 6 18', 'm6 6 12 12'], 'ic ic-sm');
    }

    function sniffFile(file) {
      return new Promise(function (resolve) {
        const reader = new FileReader();
        reader.onload = function () {
          const b = new Uint8Array(reader.result);
          let type = '';
          if (
            b.length >= 8 &&
            b[0] === 0x89 &&
            b[1] === 0x50 &&
            b[2] === 0x4e &&
            b[3] === 0x47 &&
            b[4] === 0x0d &&
            b[5] === 0x0a &&
            b[6] === 0x1a &&
            b[7] === 0x0a
          )
            type = 'image/png';
          else if (file.size >= 4 && b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
            type = 'image/jpeg';
          else if (
            file.size >= 16 &&
            b.length >= 12 &&
            b[0] === 0x52 &&
            b[1] === 0x49 &&
            b[2] === 0x46 &&
            b[3] === 0x46 &&
            b[8] === 0x57 &&
            b[9] === 0x45 &&
            b[10] === 0x42 &&
            b[11] === 0x50
          )
            type = 'image/webp';
          resolve(type);
        };
        reader.onerror = function () {
          resolve('');
        };
        reader.readAsArrayBuffer(file.slice(0, 12));
      });
    }

    function syncControls() {
      const full = items.length >= maxMedia;
      if (input) {
        input.multiple = true;
        input.disabled = busy || full;
      }
      if (countEl) countEl.textContent = items.length + ' / ' + maxMedia;
      if (addLabel) {
        addLabel.hidden = full;
        addLabel.classList.toggle('is-disabled', busy || full);
        if (busy || full) addLabel.setAttribute('aria-disabled', 'true');
        else addLabel.removeAttribute('aria-disabled');
      }
      if (listEl) {
        listEl.querySelectorAll('button').forEach(function (btn) {
          if (busy) btn.disabled = true;
        });
      }
    }

    function renderGallery(preferredUrl) {
      if (!galleryEl) return;
      while (galleryEl.firstChild) galleryEl.removeChild(galleryEl.firstChild);
      if (!items.length) {
        galleryEl.hidden = true;
        return;
      }
      galleryEl.hidden = false;
      let activeIndex = preferredUrl ? items.findIndex((x) => x.url === preferredUrl) : 0;
      if (activeIndex < 0) activeIndex = 0;
      const active = items[activeIndex];
      const shotWrap = document.createElement('div');
      shotWrap.className = 'wk-shot';
      shotWrap.tabIndex = 0;
      const img = document.createElement('img');
      img.id = 'ws-shot';
      img.src = active.url;
      img.alt = 'Screenshot ' + (activeIndex + 1) + ' of ' + galleryEl.dataset.modName;
      img.width = 1280;
      img.height = 720;
      shotWrap.appendChild(img);
      if (items.length > 1) {
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'wk-shot-nav wk-shot-prev';
        prevBtn.setAttribute('data-shot-prev', '');
        prevBtn.setAttribute('aria-label', 'Previous screenshot');
        prevBtn.appendChild(makeSvg(['m15 18-6-6 6-6'], 'ic'));
        shotWrap.appendChild(prevBtn);

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'wk-shot-nav wk-shot-next';
        nextBtn.setAttribute('data-shot-next', '');
        nextBtn.setAttribute('aria-label', 'Next screenshot');
        nextBtn.appendChild(makeSvg(['m9 18 6-6-6-6'], 'ic'));
        shotWrap.appendChild(nextBtn);

        const counter = document.createElement('span');
        counter.className = 'wk-shot-count';
        counter.id = 'ws-shot-count';
        counter.setAttribute('aria-live', 'polite');
        counter.textContent = activeIndex + 1 + ' / ' + items.length;
        shotWrap.appendChild(counter);
      }
      galleryEl.appendChild(shotWrap);
      if (items.length > 1) {
        const ul = document.createElement('ul');
        ul.className = 'wk-thumbs';
        items.forEach(function (item, i) {
          const li = document.createElement('li');
          const a = document.createElement('a');
          a.className = 'wk-thumb';
          a.setAttribute('data-shot', '');
          a.setAttribute('data-shot-index', String(i));
          a.href = item.url;
          a.target = '_blank';
          a.rel = 'noopener';
          if (i === activeIndex) a.setAttribute('aria-current', 'true');
          const thumbImg = document.createElement('img');
          thumbImg.src = item.url;
          thumbImg.alt = 'Show screenshot ' + (i + 1);
          thumbImg.loading = 'lazy';
          thumbImg.width = 160;
          thumbImg.height = 90;
          a.appendChild(thumbImg);
          li.appendChild(a);
          ul.appendChild(li);
        });
        galleryEl.appendChild(ul);
      }
    }

    function renderManagerList() {
      if (!listEl) return;
      while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
      listEl.hidden = items.length === 0;
      items.forEach(function (item, i) {
        const index = i + 1;
        const filename = item.key.split('/').pop();
        const li = document.createElement('li');
        li.className = 'wk-mgr-item';
        li.dataset.mediaKey = item.key;
        li.dataset.mediaUrl = item.url;

        const thumb = document.createElement('div');
        thumb.className = 'wk-mgr-thumb';
        const img = document.createElement('img');
        img.src = item.url;
        img.alt = 'Screenshot ' + index;
        img.loading = 'lazy';
        img.width = 160;
        img.height = 90;
        thumb.appendChild(img);

        const form = document.createElement('form');
        form.className = 'wk-mgr-remove-form';
        form.method = 'post';
        form.action = '/workshop/mods/' + modId + '/media/' + encodeURIComponent(filename) + '/delete';
        const removeBtn = document.createElement('button');
        removeBtn.type = 'submit';
        removeBtn.className = 'wk-mgr-x';
        removeBtn.setAttribute('data-media-remove', '');
        removeBtn.setAttribute('aria-label', 'Remove screenshot ' + index);
        removeBtn.title = 'Remove';
        removeBtn.disabled = busy;
        removeBtn.appendChild(makeClose());
        form.appendChild(removeBtn);
        thumb.appendChild(form);

        const moveWrap = document.createElement('div');
        moveWrap.className = 'wk-mgr-move';
        const leftBtn = document.createElement('button');
        leftBtn.type = 'button';
        leftBtn.className = 'wk-mgr-step';
        leftBtn.setAttribute('data-media-left', '');
        leftBtn.setAttribute('aria-label', 'Move screenshot ' + index + ' left');
        leftBtn.title = 'Move left';
        leftBtn.disabled = busy || i === 0;
        leftBtn.appendChild(makeChevron('left'));
        moveWrap.appendChild(leftBtn);

        const rightBtn = document.createElement('button');
        rightBtn.type = 'button';
        rightBtn.className = 'wk-mgr-step';
        rightBtn.setAttribute('data-media-right', '');
        rightBtn.setAttribute('aria-label', 'Move screenshot ' + index + ' right');
        rightBtn.title = 'Move right';
        rightBtn.disabled = busy || i === items.length - 1;
        rightBtn.appendChild(makeChevron('right'));
        moveWrap.appendChild(rightBtn);
        thumb.appendChild(moveWrap);

        li.appendChild(thumb);

        const foot = document.createElement('div');
        foot.className = 'wk-mgr-foot';
        if (i === 0) {
          const cap = document.createElement('span');
          cap.className = 'wk-mgr-caption';
          cap.textContent = 'Cover';
          foot.appendChild(cap);
        } else {
          const coverBtn = document.createElement('button');
          coverBtn.type = 'button';
          coverBtn.className = 'wk-mgr-promote';
          coverBtn.setAttribute('data-media-cover', '');
          coverBtn.textContent = 'Set as cover';
          coverBtn.disabled = busy;
          foot.appendChild(coverBtn);
        }
        li.appendChild(foot);
        listEl.appendChild(li);
      });
    }

    function applyMedia(nextMedia, preferredUrl) {
      items = Array.isArray(nextMedia) ? nextMedia : [];
      renderManagerList();
      renderGallery(preferredUrl);
      syncControls();
    }

    async function saveOrder(keys, message, preferredUrl) {
      if (busy) return;
      busy = true;
      syncControls();
      mediaSay('Saving order...', '');
      try {
        const result = await request('/workshop/mods/' + modId + '/media/order', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ keys })
        });
        busy = false;
        applyMedia(result.media, preferredUrl);
        mediaSay(message, 'ok');
      } catch (err) {
        busy = false;
        renderManagerList();
        syncControls();
        mediaSay(mediaErrorMessage(err, 'Could not update screenshot order.'), 'error');
      }
    }

    async function removeItem(key) {
      if (busy) return;
      const filename = key.split('/').pop();
      const currentShot = document.getElementById('ws-shot');
      const currentUrl = currentShot ? currentShot.getAttribute('src') : '';
      busy = true;
      syncControls();
      mediaSay('Removing screenshot...', '');
      try {
        const result = await request('/workshop/mods/' + modId + '/media/' + encodeURIComponent(filename), {
          method: 'DELETE',
          headers: { Accept: 'application/json' }
        });
        busy = false;
        applyMedia(result.media, currentUrl);
        mediaSay('Screenshot removed.', 'ok');
      } catch (err) {
        busy = false;
        renderManagerList();
        syncControls();
        mediaSay(mediaErrorMessage(err, 'Could not remove screenshot.'), 'error');
      }
    }

    if (listEl) {
      listEl.addEventListener('click', function (event) {
        const target = event.target.closest ? event.target.closest('button') : null;
        if (!target || !listEl.contains(target) || busy) return;
        const row = target.closest('[data-media-key]');
        if (!row) return;
        const key = row.dataset.mediaKey;
        const idx = items.findIndex((x) => x.key === key);
        if (idx < 0) return;
        if (target.hasAttribute('data-media-cover')) {
          if (idx === 0) return;
          const next = items.map((x) => x.key);
          next.splice(idx, 1);
          next.unshift(key);
          saveOrder(next, 'Cover updated.', items[idx].url);
        } else if (target.hasAttribute('data-media-left')) {
          if (idx <= 0) return;
          const next = items.map((x) => x.key);
          const tmp = next[idx - 1];
          next[idx - 1] = next[idx];
          next[idx] = tmp;
          saveOrder(next, 'Order updated.', items[idx].url);
        } else if (target.hasAttribute('data-media-right')) {
          if (idx >= items.length - 1) return;
          const next = items.map((x) => x.key);
          const tmp = next[idx + 1];
          next[idx + 1] = next[idx];
          next[idx] = tmp;
          saveOrder(next, 'Order updated.', items[idx].url);
        } else if (target.hasAttribute('data-media-remove')) {
          event.preventDefault();
          removeItem(key);
        }
      });
      listEl.addEventListener('submit', function (event) {
        const row = event.target.closest ? event.target.closest('[data-media-key]') : null;
        if (!row) return;
        event.preventDefault();
        removeItem(row.dataset.mediaKey);
      });
    }

    if (input) {
      input.addEventListener('change', async function () {
        const chosen = Array.from(input.files || []);
        input.value = '';
        if (!chosen.length || busy) return;
        const remaining = maxMedia - items.length;
        if (remaining <= 0) {
          mediaSay(MEDIA_ERRORS.media_limit, 'error');
          return;
        }
        const batch = chosen.slice(0, remaining);
        const skippedCount = chosen.length - batch.length;
        busy = true;
        syncControls();
        let added = 0;
        let lastUrl = '';
        let lastError = '';
        try {
          for (let i = 0; i < batch.length; i++) {
            const file = batch[i];
            if (file.size > MAX_MEDIA_BYTES) {
              lastError = MEDIA_ERRORS.media_size;
              continue;
            }
            const detected = await sniffFile(file);
            if (!detected) {
              lastError = MEDIA_ERRORS.media_type;
              continue;
            }
            mediaSay('Uploading ' + (i + 1) + ' of ' + batch.length + '...', '');
            const result = await request('/workshop/mods/' + modId + '/media', {
              method: 'POST',
              headers: { 'Content-Type': detected, Accept: 'application/json' },
              body: file
            });
            added++;
            lastUrl = result.url;
            items = Array.isArray(result.media) ? result.media : items;
            renderManagerList();
            renderGallery(lastUrl);
            syncControls();
          }
        } catch (err) {
          lastError = mediaErrorMessage(err, 'Could not upload screenshot.');
        } finally {
          busy = false;
          renderManagerList();
          syncControls();
        }
        if (added && !lastError) {
          const note =
            (added === 1 ? 'Screenshot added.' : added + ' screenshots added.') +
            (skippedCount ? ' ' + skippedCount + ' skipped (limit ' + maxMedia + ').' : '');
          mediaSay(note, 'ok');
        } else if (added && lastError) {
          mediaSay((added === 1 ? '1 screenshot added. ' : added + ' screenshots added. ') + lastError, 'error');
        } else if (lastError) {
          mediaSay(lastError, 'error');
        }
      });
    }
  }

  // Other listing settings never submit an old copy of the inline editor fields.
  const manageDlg = document.getElementById('ws-manage');
  if (manageDlg) {
    const editForm = document.getElementById('ws-edit-form');
    const manageStatus = document.getElementById('ws-manage-status');
    const manageOpener = document.querySelector('[data-manage-open]');
    const unpubBtn = manageDlg.querySelector('[data-unpublish]');
    let unpubArmed = false;
    let unpubTimer = 0;

    function setManageStatus(text, tone) {
      if (!manageStatus) return;
      manageStatus.textContent = text || '';
      if (tone) manageStatus.setAttribute('data-tone', tone);
      else manageStatus.removeAttribute('data-tone');
    }
    function disarmUnpublish() {
      unpubArmed = false;
      window.clearTimeout(unpubTimer);
      if (unpubBtn) {
        unpubBtn.removeAttribute('data-armed');
        unpubBtn.textContent = 'Unpublish mod';
      }
    }
    if (manageOpener) {
      manageOpener.addEventListener('click', function () {
        setManageStatus('', '');
        disarmUnpublish();
        manageDlg.showModal();
        editForm.elements.homepage.focus();
      });
    }
    manageDlg.querySelectorAll('[data-manage-close]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        disarmUnpublish();
        manageDlg.close();
      });
    });
    manageDlg.addEventListener('click', function (event) {
      if (event.target === manageDlg) {
        disarmUnpublish();
        manageDlg.close();
      }
    });
    manageDlg.addEventListener('close', disarmUnpublish);

    if (editForm) {
      editForm.addEventListener('submit', async function (event) {
        event.preventDefault();
        const modId = editForm.dataset.manageMod;
        const submit = editForm.querySelector('[type=submit]');
        const payload = {
          homepage: editForm.elements.homepage.value.trim(),
          body_md: editForm.elements.body_md.value
        };
        if (editForm.elements.state) payload.state = editForm.elements.state.value;
        submit.disabled = true;
        setManageStatus('Saving changes...', '');
        try {
          const updated = await request('/workshop/mods/' + modId, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(payload)
          });
          setManageStatus('Listing saved.', 'ok');
          window.location.assign('/workshop/' + encodeURIComponent(updated.slug));
        } catch (err) {
          setManageStatus(err.message || 'Could not save listing.', 'error');
          submit.disabled = false;
        }
      });
    }

    if (unpubBtn && editForm) {
      unpubBtn.addEventListener('click', async function () {
        if (!unpubArmed) {
          unpubArmed = true;
          unpubBtn.setAttribute('data-armed', '');
          unpubBtn.textContent = 'Click again to unpublish';
          setManageStatus('This deletes the listing, releases, screenshots, subscriptions, ratings and comments. Publishing again starts at v1.', '');
          unpubTimer = window.setTimeout(disarmUnpublish, 5000);
          return;
        }
        disarmUnpublish();
        unpubBtn.disabled = true;
        setManageStatus('Unpublishing...', '');
        try {
          const updated = await request('/workshop/mods/' + editForm.dataset.manageMod, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ state: 'unpublished' })
          });
          if (updated.deleted || updated.state === 'unpublished') window.location.replace('/account#mods');
        } catch (err) {
          setManageStatus(err.message || 'Could not unpublish mod.', 'error');
          unpubBtn.disabled = false;
        }
      });
    }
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

  // Subscribe toggle. The label and aria-pressed carry the state; advance changed_at past any
  // clock-skewed linked-PC timestamp and verify the server response before reporting success.
  const subscribe = document.querySelector('[data-subscribe]');
  if (subscribe) {
    const label = subscribe.querySelector('[data-sub-label]') || subscribe;
    let active = false;
    let lastChangedAt = 0;
    function refresh(subscriptions) {
      const row = (subscriptions || []).find((s) => s.mod === subscribe.dataset.subscribe);
      active = Boolean(row && row.state === 'subscribed');
      if (row && Number.isFinite(row.changed_at)) lastChangedAt = Math.max(lastChangedAt, row.changed_at);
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
      const wantActive = !active;
      const wantState = wantActive ? 'subscribed' : 'unsubscribed';
      try {
        const result = await post('/account/subscriptions', {
          subscriptions: [
            {
              mod: subscribe.dataset.subscribe,
              state: wantState,
              changed_at: Math.max(Date.now(), lastChangedAt + 1)
            }
          ]
        });
        refresh(result.subscriptions);
        if (active === wantActive) say(active ? 'Subscribed.' : 'Unsubscribed.');
        else say('Could not update subscription right now. Try again.');
      } catch (error) {
        say(error.message);
      } finally {
        subscribe.disabled = false;
      }
    });
  }
})();
