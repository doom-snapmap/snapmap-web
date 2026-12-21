// The one site shell: document head, global header (navigation, account slot and
// sign-in dialog) and footer. Every Worker-rendered page uses it, and the static
// site's _includes/header.html and _includes/footer.html reproduce the same
// markup; tests/site_shell_test.mjs keeps the two in step.
import { escapeHtml as e } from './markdown.js';

export const SITE = 'https://www.snapmapplus.com';
export const FONTS =
  'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600;700&family=Barlow:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap';
export const LOGO = 'https://github.com/doom-snapmap.png?size=64';

// Lucide icons (ISC, see site/assets/lucide-license.txt), drawn at 16px with a 1.8 stroke.
const ICONS = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/>',
  sort: '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
  download:
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  subscribe:
    '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M12 7v6"/><path d="M15 10H9"/>',
  subscribed: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="m9 10 2 2 4-4"/>',
  tag: '<path d="M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1"/>',
  reply: '<path d="m9 17-5-5 5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  'thumbs-up':
    '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
  heart:
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  shield:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  'external-link':
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  'log-out':
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  'log-in':
    '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  layers:
    '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  pin: '<path d="M12 17v5"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  calendar:
    '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  package:
    '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  'hard-drive':
    '<path d="M22 12H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><path d="M6 16h.01"/><path d="M10 16h.01"/>',
  history:
    '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  alert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  pencil:
    '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  image:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  globe:
    '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  lightbulb:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  sparkles:
    '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  laptop:
    '<path d="M18 5a2 2 0 0 1 2 2v8.53a2 2 0 0 0 .21.9l1.16 2.32A1 1 0 0 1 20.47 20H3.53a1 1 0 0 1-.9-1.45l1.16-2.32a2 2 0 0 0 .21-.9V7a2 2 0 0 1 2-2z"/><path d="M20.05 15.95H3.95"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  unlink:
    '<path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71"/><path d="M8 2v3"/><path d="M2 8h3"/><path d="M16 22v-3"/><path d="M22 16h-3"/>',
  palette:
    '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  'eye-off':
    '<path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="m2 2 20 20"/>',
  settings:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  'shield-check':
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  'at-sign': '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>'
};

// Monochrome brand marks (Simple Icons, CC0), filled with currentColor on a 24px grid.
const BRANDS = {
  google:
    'M12.48 10.92v3.28h7.84c-.24 1.84-.85 3.19-1.79 4.13-1.15 1.15-2.93 2.4-6.05 2.4-4.83 0-8.6-3.89-8.6-8.72s3.77-8.72 8.6-8.72c2.6 0 4.51 1.03 5.91 2.35l2.31-2.31C18.75 1.44 16.13 0 12.48 0 5.87 0 .31 5.39.31 12s5.56 12 12.17 12c3.57 0 6.27-1.17 8.37-3.36 2.16-2.16 2.84-5.21 2.84-7.67 0-.76-.05-1.47-.17-2.05H12.48z',
  steam:
    'M11.98 0C5.68 0 .51 4.86.02 11.04l6.43 2.66a3.4 3.4 0 0 1 2.1-.58l2.86-4.14V8.91a4.52 4.52 0 1 1 4.52 4.52h-.1l-4.08 2.91v.16a3.39 3.39 0 0 1-6.72.67L.44 15.27A11.99 11.99 0 0 0 11.98 24c6.63 0 12-5.37 12-12S18.61 0 11.98 0zM7.54 18.21l-1.47-.61a2.55 2.55 0 0 0 4.65-.12 2.55 2.55 0 0 0-1.37-3.33 2.54 2.54 0 0 0-1.88-.03l1.52.63a1.88 1.88 0 0 1-1.44 3.47zm11.42-9.3a3.02 3.02 0 1 0-6.04 0 3.02 3.02 0 0 0 6.04 0zm-5.28 0a2.27 2.27 0 1 1 4.53 0 2.27 2.27 0 0 1-4.53 0z',
  discord:
    'M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.61 1.25a18.27 18.27 0 0 0-5.49 0 12.64 12.64 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .09-.03c.46-.63.87-1.3 1.22-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13c.13-.09.25-.19.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01c.12.1.25.2.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.36 1.22 1.99a.08.08 0 0 0 .09.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03zM8.02 15.33c-1.18 0-2.16-1.09-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.33-.96 2.42-2.16 2.42zm7.97 0c-1.18 0-2.15-1.09-2.15-2.42s.95-2.42 2.15-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.33-.94 2.42-2.16 2.42z',
  github:
    'M12 .3a12 12 0 0 0-3.8 23.38c.6.12.83-.26.83-.57L9 21.07c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.08-.74.09-.73.09-.73 1.2.09 1.83 1.24 1.83 1.24 1.08 1.83 2.81 1.3 3.5 1 .1-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.64 1.66.24 2.88.12 3.18a4.65 4.65 0 0 1 1.23 3.22c0 4.61-2.8 5.63-5.48 5.92.42.36.81 1.1.81 2.22l-.01 3.29c0 .31.2.69.82.57A12 12 0 0 0 12 .3'
};

// Sign-in order everywhere: Google, Steam, Discord, GitHub.
export const PROVIDERS = [
  ['google', 'Google', 'GOOGLE'],
  ['steam', 'Steam', null],
  ['discord', 'Discord', 'DISCORD'],
  ['github', 'GitHub', 'GITHUB']
];
// Strip accidental UTF-8 BOM, surrounding whitespace or outer quotes from piped secrets and vars.
export function cleanCredential(value) {
  if (typeof value !== 'string') return '';
  let cleaned = value.replace(/^[\s\uFEFF]+|[\s\uFEFF]+$/g, '');
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).replace(/^[\s\uFEFF]+|[\s\uFEFF]+$/g, '');
  }
  return cleaned;
}
// Steam OpenID needs no client registration. OAuth providers need both halves of their client.
export function enabledProviders(env = {}) {
  return PROVIDERS.filter(
    ([, , key]) => !key || Boolean(cleanCredential(env[key + '_CLIENT_ID']) && cleanCredential(env[key + '_CLIENT_SECRET']))
  ).map(([id]) => id);
}

const NAV_LINKS = [
  ['home', '/', 'Home'],
  ['changelog', '/changelog', 'Changelog']
];
const NAV_DROPDOWNS = [
  [
    'guides',
    [
      ['player-guide', '/guides/player', 'Player Guide'],
      ['modding-guide', '/guides/modding', 'Modding Guide']
    ]
  ],
  [
    'community',
    [
      ['workshop', '/workshop', 'Workshop'],
      ['discussions', '/discussions', 'Discussions']
    ]
  ]
];
// The asset tones of the Studio Assets tab, used for category, tag and avatar tints.
export const TONES = ['gold', 'violet', 'blue', 'teal', 'green', 'rust', 'module'];
export function tone(seed) {
  let h = 0;
  for (const c of String(seed ?? '')) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

export function icon(name, cls = '') {
  return (
    '<svg class="ic' +
    (cls ? ' ' + cls : '') +
    '" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    ICONS[name] +
    '</svg>'
  );
}
export function brandIcon(name) {
  return (
    '<svg class="ic ic-brand" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="' +
    BRANDS[name] +
    '"/></svg>'
  );
}
// An uploaded profile picture is served by the Worker itself (accounts.js); any other
// picture must be an https URL. The same test lives in site.js.
export const AVATAR_PATH = /^\/account\/avatar\/[0-9a-f]{32}\.(?:png|jpg|webp)$/;
export function avatarSrc(src) {
  const value = String(src || '');
  return /^https:\/\//.test(value) || AVATAR_PATH.test(value) ? value : '';
}
// Avatars fall back to a toned initial; site.js drops an image that fails to load. The tone
// is seeded by the public username, never by the private account id.
export function avatar(person, size = 'sm') {
  const name = String(person?.display || person?.name || person?.handle || '?');
  const initial = e(([...name.trim()][0] || '?').toUpperCase());
  const src = avatarSrc(person?.avatar || person?.avatarUrl);
  const img = src ? '<img src="' + e(src) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '';
  return (
    '<span class="avatar avatar-' +
    size +
    ' tone-' +
    tone(person?.handle || person?.login || name) +
    '" aria-hidden="true">' +
    initial +
    img +
    '</span>'
  );
}
export function returnOf(url) {
  return url ? url.pathname + url.search : '/';
}
export function providerButtons(providers, returnTo) {
  const back = encodeURIComponent(returnTo || '/');
  return (
    '<div class="provider-list">' +
    PROVIDERS.map(
      ([id, label]) =>
        '<a class="provider-btn provider-' +
        id +
        '" data-provider="' +
        id +
        '" href="/auth/login/' +
        id +
        '?return=' +
        back +
        '"' +
        (providers.includes(id) ? '' : ' hidden') +
        '>' +
        brandIcon(id) +
        '<span>Continue with ' +
        label +
        '</span></a>'
    ).join('') +
    '</div>'
  );
}
function roleBadge(account) {
  return ['mod', 'admin'].includes(account.role) ? '<span class="role-badge">MOD</span>' : '';
}
// Signed in, the account control is a plain link to the account page, which holds sign-out.
function accountLink(account, current) {
  return (
    '<a class="account-link" href="/account"' +
    (current === 'account' ? ' aria-current="page"' : '') +
    ' title="Your account">' +
    avatar(account, 'sm') +
    '<span class="account-name">' +
    e(account.display || account.handle) +
    '</span>' +
    roleBadge(account) +
    '</a>'
  );
}
export function signinDialog(providers, returnTo) {
  return (
    '<dialog class="signin-dialog" id="signin-dialog" aria-labelledby="signin-title"><form class="signin-close-form" method="dialog"><button class="signin-close" type="submit" aria-label="Close">' +
    icon('x') +
    '</button></form><div class="signin-body"><img class="signin-logo" src="' +
    LOGO +
    '" alt="" width="40" height="40"><h2 class="signin-title" id="signin-title">Sign in to Snapmap+</h2><p class="signin-lede">Subscribe to Workshop mods, post in Discussions and link your PCs.</p>' +
    providerButtons(providers, returnTo) +
    '<p class="signin-fine">How you sign in is never shown publicly. <a href="/privacy">Privacy policy</a></p></div></dialog>'
  );
}
// hydrate marks the static pages, whose account slot site.js fills from GET /auth/me.
export function siteHeader({ current = '', account = null, returnTo = '/', providers = [], hydrate = false } = {}) {
  const cur = current === 'guide' ? 'player-guide' : current === 'community' ? 'discussions' : current;
  const isSignin = cur === 'signin';
  const links =
    NAV_LINKS.map(
      ([key, href, label]) => '<a href="' + href + '"' + (key === cur ? ' aria-current="page"' : '') + '>' + label + '</a>'
    ).join('') +
    NAV_DROPDOWNS.map(([group, items]) => {
      const active = items.find(([key]) => key === cur);
      const triggerLabel = (active || items[0])[2];
      return (
        '<details class="nav-drop' +
        (active ? ' is-active' : '') +
        '" data-nav-drop="' +
        group +
        '"><summary class="nav-drop-btn"><span class="nav-drop-label">' +
        triggerLabel +
        '</span>' +
        icon('chevron-down', 'nav-drop-caret') +
        '</summary><div class="nav-drop-menu">' +
        items
          .map(
            ([key, href, label]) =>
              '<a href="' +
              href +
              '" data-nav-pick="' +
              key +
              '"' +
              (key === cur ? ' aria-current="page"' : '') +
              '>' +
              label +
              '</a>'
          )
          .join('') +
        '</div></details>'
      );
    }).join('');
  const slot = account
    ? accountLink(account, cur)
    : isSignin
      ? ''
      : '<a class="account-signin" href="/auth/signin?return=' +
        encodeURIComponent(returnTo) +
        '" data-signin-open aria-haspopup="dialog" aria-label="Sign in" title="Sign in">' +
        icon('log-in', 'ic-signin-desktop') +
        icon('user', 'ic-signin-mobile') +
        '<span>Sign in</span></a>';
  return (
    '<header class="site-header"><div class="wrap header-bar"><a class="wordmark" href="/"><img class="wordmark-logo" src="' +
    LOGO +
    '" alt="" width="22" height="22">Snapmap<span class="plus">+</span></a><div class="nav-menu" id="nav-menu"><nav class="site-nav" aria-label="Site"><div class="navlinks">' +
    links +
    '</div></nav><a class="btn-nav" data-dl href="https://github.com/doom-snapmap/snapmap-plus/releases">' +
    icon('download') +
    '<span>Download</span></a></div><div class="account-slot" data-account-slot' +
    (hydrate ? ' data-hydrate' : '') +
    '>' +
    slot +
    '</div><button class="nav-toggle" type="button" aria-label="Menu" aria-controls="nav-menu" aria-expanded="false"><span class="nav-toggle-lines" aria-hidden="true"></span></button></div></header>' +
    (account || isSignin ? '' : signinDialog(providers, returnTo))
  );
}
export function siteFooter() {
  return (
    '<footer class="site-footer"><div class="wrap"><div class="footer-links"><a href="/">Home</a><a href="/changelog">Changelog</a><a href="/guides/player">Player Guide</a><a href="/guides/modding">Modding Guide</a><a href="/workshop">Workshop</a><a href="/discussions">Discussions</a><a href="https://github.com/doom-snapmap/snapmap-plus">Source on GitHub</a><a href="https://discord.gg/QEcFfxSF24" rel="noopener">Discord</a><a href="https://github.com/doom-snapmap/snapmap-plus/blob/main/LICENSE">MIT License</a><a href="/privacy">Privacy policy</a><a href="/#release-provenance">Release provenance</a></div>' +
    '<p class="footer-note">Snapmap+ is an open-source recreation, built from our own research, of the original SnapHak tool. Not affiliated with id Software or Bethesda. DOOM is a trademark of id Software LLC.</p></div></footer>'
  );
}
// A complete Worker-rendered document. main is trusted HTML built by the caller with escapeHtml.
export function renderPage({
  title,
  description = '',
  canonical = '',
  ogType = 'website',
  image = SITE + '/images/mods-tab-dark.png',
  twitterCard = 'summary_large_image',
  robots = '',
  styles = [],
  scripts = [],
  head = '',
  bodyClass = '',
  current = '',
  account = null,
  url = null,
  env = {},
  main
}) {
  const full = e(title) + ' | Snapmap+';
  const meta =
    (description ? '<meta name="description" content="' + e(description) + '">' : '') +
    (robots ? '<meta name="robots" content="' + e(robots) + '">' : '') +
    (canonical
      ? '<link rel="canonical" href="' +
        e(canonical) +
        '"><meta property="og:type" content="' +
        e(ogType) +
        '"><meta property="og:site_name" content="Snapmap+"><meta property="og:title" content="' +
        e(title) +
        '"><meta property="og:description" content="' +
        e(description) +
        '"><meta property="og:url" content="' +
        e(canonical) +
        '"><meta property="og:image" content="' +
        e(image) +
        '"><meta name="twitter:card" content="' +
        e(twitterCard) +
        '"><meta name="twitter:title" content="' +
        e(title) +
        '"><meta name="twitter:description" content="' +
        e(description) +
        '"><meta name="twitter:image" content="' +
        e(image) +
        '">'
      : '');
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    full +
    '</title>' +
    meta +
    '<link rel="icon" type="image/png" href="' +
    LOGO +
    '"><script src="/assets/theme.js"></script><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="' +
    FONTS +
    '"><link rel="stylesheet" href="/assets/site.css"><link rel="stylesheet" href="/assets/studio.css">' +
    styles.map((s) => '<link rel="stylesheet" href="' + e(s) + '">').join('') +
    '<script defer src="/assets/site.js"></script>' +
    scripts.map((s) => '<script defer src="' + e(s) + '"></script>').join('') +
    head +
    '</head><body class="studio' +
    (bodyClass ? ' ' + e(bodyClass) : '') +
    '">' +
    siteHeader({ current, account, returnTo: returnOf(url), providers: enabledProviders(env) }) +
    '<main class="st-main" id="main">' +
    main +
    '</main>' +
    siteFooter() +
    '</body></html>'
  );
}
export function htmlResponse(html, { status = 200, cache = 'private, no-store', vary = 'Cookie' } = {}) {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache, ...(vary ? { Vary: vary } : {}) }
  });
}
