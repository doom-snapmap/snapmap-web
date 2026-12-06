// The signed-in /account page: a Studio "Account settings" hub. renderAccountPage returns the
// inner HTML of <main>; the caller (accounts.js) loads and sanitizes every input. Every dynamic
// value goes through escapeHtml, and the page works without script (account.js only enhances).
import { escapeHtml as e } from './markdown.js';
import { PROVIDERS, avatar, brandIcon, icon } from './site_shell.js';

const NOTICES = {
  profile_saved: 'Profile saved.',
  avatar_saved: 'Profile photo updated.',
  avatar_removed: 'Profile photo removed.',
  provider_linked: 'Sign-in method connected.',
  provider_already_linked: 'That sign-in method was already connected to your account.',
  provider_unlinked: 'Sign-in method disconnected.',
  signed_out_others: 'Signed out of every other browser.',
  unsubscribed: 'Unsubscribed from that mod.',
  device_unlinked: 'PC unlinked. It will stop syncing until you link it again.'
};
const ERRORS = {
  provider_in_use: 'That sign-in is already connected to a different Snapmap+ account.',
  provider_slot_taken:
    'A different account from that provider is already connected to this Snapmap+ account. Disconnect it first to connect another.',
  link_session:
    'You were signed out or switched accounts while connecting that sign-in. Please try connecting it again.',
  link_failed: 'We could not connect that sign-in method. Please try again.',
  provider_unconfigured: 'That sign-in method is not available right now.',
  cannot_unlink_last_provider: 'You need at least one sign-in method. Connect another before disconnecting this one.',
  handle_invalid:
    'Usernames are 3 to 32 characters: letters, numbers, underscores and hyphens, starting with a letter or number.',
  handle_reserved: 'That username is reserved. Please choose another.',
  handle_taken: 'That username is already taken.',
  display_invalid: 'Display names can be at most 48 characters.',
  bio_invalid: 'Bios can be at most 300 characters.',
  avatar_type: 'Profile photos must be PNG, JPEG or WebP images.',
  avatar_size: 'That photo is too large. Profile photos can be up to 2 MB.',
  rate: 'You are doing that too quickly. Wait a moment and try again.'
};

const has = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
const day = (seconds) => {
  const date = new Date(Number(seconds) * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
};
const time = (seconds) => {
  const value = day(seconds);
  return value ? '<time datetime="' + value + '">' + value + '</time>' : '';
};

const NOTICE_SECTION = {
  profile_saved: 'profile',
  avatar_saved: 'profile',
  avatar_removed: 'profile',
  unsubscribed: 'subscriptions',
  device_unlinked: 'devices',
  provider_linked: 'sign-in',
  provider_already_linked: 'sign-in',
  provider_unlinked: 'sign-in',
  signed_out_others: 'sessions'
};
const ERROR_SECTION = {
  handle_invalid: 'profile',
  handle_reserved: 'profile',
  handle_taken: 'profile',
  display_invalid: 'profile',
  bio_invalid: 'profile',
  avatar_type: 'profile',
  avatar_size: 'profile',
  provider_in_use: 'sign-in',
  provider_slot_taken: 'sign-in',
  link_session: 'sign-in',
  link_failed: 'sign-in',
  provider_unconfigured: 'sign-in',
  cannot_unlink_last_provider: 'sign-in'
};

function bannerTarget(notice, error) {
  if (has(ERRORS, error)) return ERROR_SECTION[error] || 'top';
  if (has(NOTICES, notice)) return NOTICE_SECTION[notice] || 'top';
  return '';
}

function banner(notice, error) {
  if (has(ERRORS, error))
    return (
      '<div class="st-banner st-banner-danger acct-notice" data-error="' +
      e(error) +
      '" role="alert">' +
      icon('alert') +
      '<span class="acct-notice-text">' +
      e(ERRORS[error]) +
      '</span></div>'
    );
  if (has(NOTICES, notice))
    return (
      '<div class="st-banner acct-notice acct-notice-ok" data-notice="' +
      e(notice) +
      '" role="status">' +
      icon('check-circle') +
      '<span class="acct-notice-text">' +
      e(NOTICES[notice]) +
      '</span></div>'
    );
  return '';
}

function sectionHead(id, title, subtitle, count) {
  return (
    '<div class="acct-section-head"><div class="acct-section-title"><h2 class="st-h2" id="' +
    id +
    '-title">' +
    title +
    '</h2>' +
    (count === undefined ? '' : '<span class="st-count acct-count" id="' + id + '-count">' + count + '</span>') +
    '</div>' +
    (subtitle ? '<p class="acct-section-sub">' + subtitle + '</p>' : '') +
    '</div>'
  );
}

function profileSection(account, noticeHtml = '') {
  const uploaded = Boolean(account.avatar_key);
  const hasAvatar = Boolean(account.avatar);
  const bio = String(account.bio || '');
  return (
    '<section class="acct-section" id="profile" aria-labelledby="profile-title">' +
    sectionHead('profile', 'Profile', 'How you appear to other people on the Workshop and in Community.') +
    noticeHtml +
    '<div class="st-panel acct-box">' +
    '<div class="acct-photo"><div class="acct-avatar-preview" data-acct-preview>' +
    avatar(account, 'xl') +
    '</div><div class="acct-photo-side"><div class="acct-photo-actions">' +
    '<form id="avatar-form" class="acct-inline-form" method="post" action="/account/avatar" enctype="multipart/form-data">' +
    '<input class="acct-file" type="file" id="avatar-input" name="avatar" accept="image/png,image/jpeg,image/webp">' +
    '<label class="st-btn st-btn-secondary acct-file-label" for="avatar-input">Upload photo</label>' +
    '<button class="st-btn st-btn-secondary acct-nojs" type="submit">Save photo</button></form>' +
    '<form id="avatar-remove-form" class="acct-inline-form" method="post" action="/account/avatar/delete">' +
    '<button class="st-btn st-btn-ghost acct-btn-danger-ghost" type="submit" id="avatar-remove"' +
    (hasAvatar ? '' : ' disabled') +
    '>Remove photo</button></form></div>' +
    '<p class="st-hint acct-photo-hint" id="avatar-hint">PNG, JPEG or WebP, up to 2 MB.' +
    (hasAvatar && !uploaded ? ' Currently showing the photo from your sign-in account.' : '') +
    '</p><p class="st-status acct-status" id="avatar-status" role="status" aria-live="polite"></p></div></div>' +
    '<form class="acct-profile-form" id="profile-form" method="post" action="/account/profile">' +
    '<div class="acct-fields">' +
    '<div class="st-field acct-field"><label class="st-label" for="profile-handle">Username</label>' +
    '<div class="acct-input-group"><span class="acct-prefix" aria-hidden="true">@</span>' +
    '<input class="st-input acct-handle-input" id="profile-handle" name="handle" type="text" value="' +
    e(account.handle) +
    '" minlength="3" maxlength="32" required autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="handle-hint handle-error"></div>' +
    '<span class="st-hint" id="handle-hint">3 to 32 letters, numbers, hyphens or underscores.</span>' +
    '<span class="acct-error" id="handle-error" hidden></span></div>' +
    '<div class="st-field acct-field"><label class="st-label" for="profile-display">Display name</label>' +
    '<input class="st-input" id="profile-display" name="display" type="text" value="' +
    e(account.display) +
    '" maxlength="48" placeholder="' + e(account.handle) + '" autocomplete="nickname" aria-describedby="display-hint display-error">' +
    '<span class="st-hint" id="display-hint">Shown on your posts and mods. Leave blank to use your username.</span>' +
    '<span class="acct-error" id="display-error" hidden></span></div>' +
    '<div class="st-field acct-field"><div class="acct-label-row"><label class="st-label" for="profile-bio">Bio</label>' +
    '<span class="st-count acct-bio-count" id="bio-count">' +
    bio.length +
    ' / 300</span></div>' +
    '<textarea class="st-textarea acct-bio" id="profile-bio" name="bio" rows="4" maxlength="300" aria-describedby="bio-hint bio-error">' +
    e(bio) +
    '</textarea><span class="st-hint" id="bio-hint">A short line about you, shown on your public profile.</span>' +
    '<span class="acct-error" id="bio-error" hidden></span></div></div>' +
    '<div class="acct-box-foot"><button class="st-btn st-btn-primary" type="submit">Save profile</button>' +
    '<p class="st-status acct-status" id="profile-status" role="status" aria-live="polite"></p>' +
    '<p class="st-hint acct-privacy-line">Your sign-in providers, email and real name are never shown publicly.</p></div></form>' +
    '</div>' +
    '</section>'
  );
}

const NUMBER = new Intl.NumberFormat('en');
function modThumb(cover) {
  return cover
    ? '<span class="acct-mod-thumb"><img src="' + e(cover) + '" alt="" loading="lazy" width="48" height="27"></span>'
    : '<span class="acct-mod-thumb acct-mod-ph" aria-hidden="true">' + icon('package', 'ic-sm') + '</span>';
}
function modsSection(mods) {
  const stateBadge = (state) => {
    if (state === 'unlisted') return '<span class="st-badge">Unlisted</span>';
    if (state === 'unpublished') return '<span class="st-badge st-badge-warn">Unpublished</span>';
    if (state === 'removed') return '<span class="st-badge st-badge-danger">Removed</span>';
    return '';
  };
  const rows = mods
    .map((m) => {
      const removed = m.state === 'removed';
      const subsCount = Number(m.subscribers) || 0;
      const subsLabel = NUMBER.format(subsCount) + ' subscriber' + (subsCount === 1 ? '' : 's');
      return (
        '<li class="acct-row" data-mod-row="' +
        e(m.id) +
        '">' +
        modThumb(m.cover) +
        '<div class="acct-row-main"><div class="acct-row-head">' +
        (removed
          ? '<span class="acct-row-title">' + e(m.name) + '</span>'
          : '<a class="acct-row-title" href="/workshop/' + e(m.slug) + '">' + e(m.name) + '</a>') +
        stateBadge(m.state) +
        '</div><div class="st-meta">' +
        (m.head_seq ? '<span class="mono">v' + Number(m.head_seq) + '</span><span class="st-sep" aria-hidden="true"></span>' : '') +
        '<span>' +
        subsLabel +
        '</span></div></div><div class="acct-row-side">' +
        (removed
          ? ''
          : '<a class="st-btn st-btn-secondary st-btn-sm" href="/workshop/' + e(m.slug) + '">Manage</a>') +
        '</div></li>'
      );
    })
    .join('');
  return (
    '<section class="acct-section" id="mods" aria-labelledby="mods-title">' +
    sectionHead('mods', 'Your Mods', 'Workshop mods published under your account.', mods.length) +
    (rows
      ? '<ul class="st-panel acct-list" id="mods-list">' + rows + '</ul>'
      : '<div class="st-empty acct-empty" id="mods-empty"><span class="st-empty-icon">' +
        icon('package') +
        '</span><h3>No mods published yet</h3><p>Mods you publish from Snapmap+ appear here so you can manage screenshots, descriptions and visibility.</p><div class="st-actions"><a class="st-btn st-btn-secondary" href="/snapmap-plus-guide.html#publishing-a-map-that-uses-mods">Read the publishing guide</a></div></div>') +
    '</section>'
  );
}

function subscriptionsSection(subs, noticeHtml = '') {
  const rows = subs
    .map((m) => {
      const live = ['listed', 'unlisted'].includes(m.state);
      return (
        '<li class="acct-row" data-sub-row="' +
        e(m.id) +
        '">' +
        (m.cover ? modThumb(m.cover) : '') +
        '<div class="acct-row-main">' +
        (live
          ? '<a class="acct-row-title" href="/workshop/' + e(m.slug) + '">' + e(m.name) + '</a>'
          : '<span class="acct-row-title">' + e(m.name) + '</span>') +
        (m.summary ? '<p class="acct-row-sub">' + e(m.summary) + '</p>' : '') +
        '</div><div class="acct-row-side">' +
        (live ? '' : '<span class="st-badge st-badge-warn">Unavailable</span>') +
        '<form class="acct-inline-form" method="post" action="/account/subscriptions/' +
        e(m.id) +
        '/unsubscribe"><button class="st-btn st-btn-secondary st-btn-sm" type="submit" data-unsubscribe="' +
        e(m.id) +
        '" data-name="' +
        e(m.name) +
        '">Unsubscribe</button></form></div></li>'
      );
    })
    .join('');
  return (
    '<section class="acct-section" id="subscriptions" aria-labelledby="subscriptions-title">' +
    sectionHead(
      'subscriptions',
      'Mod Subscriptions',
      'Free Workshop mods synced automatically to your linked PCs by Snapmap+.',
      subs.length
    ) +
    noticeHtml +
    '<ul class="st-panel acct-list" id="subs-list"' +
    (rows ? '' : ' hidden') +
    '>' +
    rows +
    '</ul><div class="st-empty acct-empty" id="subs-empty"' +
    (rows ? ' hidden' : '') +
    '><span class="st-empty-icon">' +
    icon('layers') +
    '</span><h3>No subscriptions yet</h3><p>Subscribe to a mod in the Workshop and it appears here, ready for Snapmap+ to install on every linked PC.</p><div class="st-actions"><a class="st-btn st-btn-secondary" href="/workshop">Browse the Workshop</a></div></div>' +
    '<p class="st-status acct-status" id="subs-status" role="status" aria-live="polite"></p></section>'
  );
}

function devicesSection(devices, noticeHtml = '') {
  const active = devices.filter((d) => d.revoked === null || d.revoked === undefined).length;
  const rows = devices
    .map((d) => {
      const revoked = d.revoked !== null && d.revoked !== undefined;
      const key = String(d.key);
      return (
        '<li class="acct-row" data-device-row="' +
        e(key) +
        '"><div class="acct-row-main"><span class="acct-row-title">' +
        e(d.name) +
        '</span><div class="st-meta"><span>Linked ' +
        time(d.linked) +
        '</span><span class="st-sep" aria-hidden="true"></span><code class="acct-fp" title="' +
        e(key) +
        '">' +
        e(key.slice(0, 12)) +
        '</code></div></div><div class="acct-row-side">' +
        (revoked
          ? '<span class="st-badge st-badge-danger">Revoked</span>'
          : '<form class="acct-inline-form" method="post" action="/account/device/unlink"><input type="hidden" name="key" value="' +
            e(key) +
            '"><button class="st-btn st-btn-danger st-btn-sm" type="submit" data-unlink="' +
            e(key) +
            '" data-name="' +
            e(d.name) +
            '">Unlink</button></form>') +
        '</div></li>'
      );
    })
    .join('');
  return (
    '<section class="acct-section" id="devices" aria-labelledby="devices-title">' +
    sectionHead('devices', 'Linked PCs', 'Computers running Snapmap+ that sync your subscriptions and can publish as you.', active) +
    noticeHtml +
    '<ul class="st-panel acct-list" id="devices-list"' +
    (rows ? '' : ' hidden') +
    '>' +
    rows +
    '</ul><div class="st-empty acct-empty" id="devices-empty"' +
    (rows ? ' hidden' : '') +
    '><span class="st-empty-icon">' +
    icon('monitor') +
    '</span><h3>No PCs linked</h3><p>Link a PC to sync subscriptions and publish from Snapmap+.</p><ol class="st-steps"><li>Open the Mods tab in Snapmap+ on your PC and press Link this PC.</li><li>Enter the 8-character code below (or open the page Snapmap+ launches).</li><li>Confirm the PC while signed in.</li></ol></div>' +
    '<form class="st-panel acct-box acct-link-card" method="get" action="/link"><div class="acct-link-head"><label class="st-label" for="account-link-code">Link a PC with a code</label>' +
    '<span class="st-hint">Enter the code shown in Snapmap+ (for example K7QM-4XHD).</span></div>' +
    '<div class="acct-link-row"><input class="st-input acct-code-input acct-code-inline" id="account-link-code" name="code" type="text" maxlength="9" required placeholder="XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
    '<button class="st-btn st-btn-secondary" type="submit">Continue</button></div></form>' +
    '<p class="st-status acct-status" id="device-status" role="status" aria-live="polite"></p></section>'
  );
}

function signInSection(identities, providers, noticeHtml = '') {
  const linked = new Map();
  for (const row of identities) if (!linked.has(row.provider)) linked.set(row.provider, row);
  const only = linked.size === 1;
  const rows = PROVIDERS.filter(([id]) => linked.has(id) || providers.includes(id))
    .map(([id, label]) => {
      const row = linked.get(id);
      const main =
        '<span class="acct-tile acct-tile-brand" aria-hidden="true">' +
        brandIcon(id) +
        '</span><div class="acct-row-main"><span class="acct-row-title">' +
        e(label) +
        '</span>';
      if (!row)
        return (
          '<li class="acct-row" data-provider-row="' +
          id +
          '">' +
          main +
          '<div class="st-meta"><span>Not connected</span></div></div><div class="acct-row-side"><a class="st-btn st-btn-secondary st-btn-sm" href="/auth/link/' +
          id +
          '">Connect</a></div></li>'
        );
      return (
        '<li class="acct-row" data-provider-row="' +
        id +
        '" data-connected>' +
        main +
        '<div class="st-meta"><span>' +
        (day(row.created) ? 'Connected ' + time(row.created) : 'Connected') +
        '</span></div>' +
        (only ? '<p class="acct-row-sub acct-lock-hint">Your only sign-in method. Connect another before disconnecting it.</p>' : '') +
        '</div><div class="acct-row-side"><form class="acct-inline-form" method="post" action="/account/identities/' +
        id +
        '/unlink"><button class="st-btn st-btn-danger st-btn-sm" type="submit" data-disconnect="' +
        id +
        '" data-name="' +
        e(label) +
        '"' +
        (only
          ? ' disabled title="You need at least one sign-in method. Connect another before disconnecting this one."'
          : '') +
        '>Disconnect</button></form></div></li>'
      );
    })
    .join('');
  return (
    '<section class="acct-section" id="sign-in" aria-labelledby="sign-in-title">' +
    sectionHead(
      'sign-in',
      'Sign-in methods',
      'Connect more ways to sign in to this same account. These are private and never shown on your profile.'
    ) +
    noticeHtml +
    '<ul class="st-panel acct-list" id="signin-list">' +
    rows +
    '</ul><p class="st-status acct-status" id="signin-status" role="status" aria-live="polite"></p></section>'
  );
}

function settingsSection(sessionsNoticeHtml = '') {
  const opt = (value, label, glyph, checked) =>
    '<label class="acct-seg-opt"><input type="radio" name="theme" value="' +
    value +
    '"' +
    (checked ? ' checked' : '') +
    '><span class="acct-seg-face">' +
    icon(glyph) +
    label +
    '</span></label>';
  return (
    '<section class="acct-section" id="settings" aria-labelledby="settings-title">' +
    sectionHead('settings', 'Appearance and sessions', 'How Snapmap+ looks in this browser, and where you are signed in.') +
    '<div class="st-panel acct-list acct-settings-card" id="appearance"><div class="acct-row acct-row-wrap"><div class="acct-row-main"><h3 class="acct-row-title">Appearance</h3>' +
    '<p class="acct-row-sub acct-row-sub-full" id="theme-hint">Saved in this browser. System follows your device setting.</p></div>' +
    '<fieldset class="acct-seg" data-theme-picker aria-describedby="theme-hint"><legend class="sr-only">Theme</legend><div class="acct-seg-track">' +
    opt('system', 'System', 'laptop', true) +
    opt('dark', 'Dark', 'moon', false) +
    opt('light', 'Light', 'sun', false) +
    '</div></fieldset></div></div>' +
    '<div class="acct-subsection" id="sessions">' +
    sessionsNoticeHtml +
    '<div class="st-panel acct-list acct-settings-card">' +
    '<div class="acct-row"><div class="acct-row-main"><h3 class="acct-row-title">Sign out</h3><p class="acct-row-sub acct-row-sub-full">End your session in this browser.</p></div>' +
    '<div class="acct-row-side"><form class="acct-inline-form" method="post" action="/auth/logout"><input type="hidden" name="return" value="/"><button class="st-btn st-btn-secondary" type="submit">Sign out</button></form></div></div>' +
    '<div class="acct-row"><div class="acct-row-main"><h3 class="acct-row-title">Sign out other browsers</h3><p class="acct-row-sub acct-row-sub-full">Ends every other signed-in session for this account, such as on a shared or lost computer. Your linked PCs stay linked.</p></div>' +
    '<div class="acct-row-side"><form class="acct-inline-form" method="post" action="/account/sessions/revoke-others"><button class="st-btn st-btn-danger" type="submit">Sign out other browsers</button></form></div></div></div></div>' +
    '</section>'
  );
}

const RAIL = [
  ['profile', 'Profile', 'user'],
  ['mods', 'Your Mods', 'package'],
  ['subscriptions', 'Mod Subscriptions', 'layers'],
  ['devices', 'Linked PCs', 'monitor'],
  ['sign-in', 'Sign-in methods', 'key'],
  ['settings', 'Appearance and sessions', 'settings']
];

export function renderAccountPage({ account, identities = [], providers = [], mods = [], subs = [], devices = [], notice = null, error = null }) {
  const mod = ['mod', 'admin'].includes(account.role) ? '<span class="st-badge st-badge-accent acct-mod">MOD</span>' : '';
  const since = day(account.created);
  const noteHtml = banner(notice, error);
  const target = bannerTarget(notice, error);
  const noteFor = (section) => (target === section ? noteHtml : '');
  return (
    '<div class="st-wrap acct-page">' +
    noteFor('top') +
    '<header class="acct-head"><span class="acct-head-avatar" data-acct-head-avatar>' +
    avatar(account, 'lg') +
    '</span><div class="acct-head-id"><h1 class="acct-name"><span data-acct-name>' +
    e(account.display || account.handle) +
    '</span>' +
    mod +
    '</h1><div class="st-meta acct-head-meta"><span class="mono acct-handle" data-acct-handle>@' +
    e(account.handle) +
    '</span>' +
    (since ? '<span class="st-sep" aria-hidden="true"></span><span>Member since ' + time(account.created) + '</span>' : '') +
    '</div></div></header>' +
    '<div class="acct-layout"><nav class="acct-rail" aria-label="Account settings"><ul class="acct-rail-list">' +
    RAIL.map(
      ([id, label, glyph]) =>
        '<li><a class="acct-rail-link" href="#' + id + '" data-rail="' + id + '">' + icon(glyph) + '<span>' + label + '</span></a></li>'
    ).join('') +
    '</ul></nav><div class="acct-content">' +
    profileSection(account, noteFor('profile')) +
    modsSection(mods) +
    subscriptionsSection(subs, noteFor('subscriptions')) +
    devicesSection(devices, noteFor('devices')) +
    signInSection(identities, providers, noteFor('sign-in')) +
    settingsSection(noteFor('sessions')) +
    '</div></div></div>'
  );
}
