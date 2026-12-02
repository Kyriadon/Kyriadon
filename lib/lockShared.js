// ============================================================================
// lockShared.js
// Pure helpers of the site lock, shared by the browser (components/siteLock.js) and the
// server (lib/lockServer.js, pages/api/lock.js, pages/api/commands.js): the limits, the time
// parser, the page address normalizer and the rule that picks which lock a page shows.
// No React and no Node modules, so it can run in both places.
// ============================================================================

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Limits (the server checks every one of them again)
export const LOCK_LIMITS = {
  pageMaxMs: DAY, // one page: 24 hours at most
  siteMaxMs: 7 * DAY, // the whole site: 7 days at most
  minMs: MINUTE,
  defaultMs: HOUR, // when the time is left out
  message: 500, // characters of the message
  author: 40, // characters of the author name
  path: 120, // characters of a page address
  pages: 30, // page locks at the same time
};

// "90m", "2h", "1d", "1h30m", "1d12h" to { ok: true, ms }, or { ok: false, error }
export function parseDuration(raw) {
  const text = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '');
  const match = /^(?:(\d{1,4})d)?(?:(\d{1,4})h)?(?:(\d{1,4})m)?$/.exec(text);
  if (!text || !match) return { ok: false, error: 'Write the time like 30m, 2h, 1d or 1h30m.' };
  const [, days = 0, hours = 0, minutes = 0] = match;
  const ms = (Number(days) * 24 + Number(hours)) * HOUR + Number(minutes) * MINUTE;
  if (ms <= 0) return { ok: false, error: 'The time must be more than zero, for example 30m.' };
  return { ok: true, ms };
}

// The role a lock is written under: the highest role of the admin who set it (a viewer as built by
// getViewerRoles in lib/logServer.js). Stored with the lock, so the lock screen can colour the author.
export const LOCK_ROLES = ['developer', 'admin', 'manager', 'staff'];
export const lockRoleOf = (viewer) => LOCK_ROLES.find((role) => viewer?.[role]) || '';

// Privacy of the author (the privacy: option of @lock:site and @lock:page): "hide" shows no author,
// "anonymous" shows "Anonymous" instead of the name. A lock without it shows its author.
export const LOCK_PRIVACY = ['hide', 'anonymous'];

// The author and role of a lock as visitors may see them. pages/api/lock.js sends only this, so the
// real name and role of a private lock never leave the server.
export function lockPublicAuthor(lock) {
  if (lock?.privacy === 'hide') return { author: '', role: '' };
  if (lock?.privacy === 'anonymous') return { author: 'Anonymous', role: '' };
  return { author: String(lock?.author ?? ''), role: String(lock?.role ?? '') };
}

// The tone of the author's name on the lock screen (styles/lockStyles.css, .lockAuthorName):
// Kyriadon himself gets the azure Owner gradient of the footer credit, a developer the Developer
// gradient, and everyone else the Staff grey. The site has no Admin or Manager colour of its own
// (lib/siteDesign.js roles), so those two use the Staff grey too.
export function lockAuthorTone(lock) {
  if (String(lock?.author ?? '').trim().toLowerCase() === 'kyriadon') return 'owner';
  return lock?.role === 'developer' ? 'developer' : 'staff';
}

// 45 s, 12 min, 2 h 14 min, 1 d 3 h
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days) return hours ? `${days} d ${hours} h` : `${days} d`;
  if (hours) return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
  if (minutes) return `${minutes} min`;
  return `${total} s`;
}

// The address of a page as the lock stores it: "/rules", "rules/", "https://site/Rules?x=1" all
// become "/rules". Returns { ok: true, value } or { ok: false, error }.
export function normalizePath(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return { ok: false, error: 'Write the page address, for example /rules.' };
  value = value.replace(/^https?:\/\/[^\/]*/i, '').split(/[?#]/)[0].toLowerCase();
  if (!value.startsWith('/')) value = `/${value}`;
  value = value.replace(/\/{2,}/g, '/');
  if (value.length > 1) value = value.replace(/\/+$/, '');
  if (value.length > LOCK_LIMITS.path || !/^\/[a-z0-9\-._~%\/]*$/.test(value)) {
    return { ok: false, error: 'That is not a page address. Use letters, numbers and - . _ / only, for example /rules/punishments.' };
  }
  if (value === '/api' || value.startsWith('/api/') || value.startsWith('/_next')) {
    return { ok: false, error: 'Only pages can be locked, not /api or /_next addresses. Lock the whole site with @lock:site instead.' };
  }
  return { ok: true, value };
}

// Which lock does this page show? The whole-site lock comes first, then the lock of the page.
// locks: [{ scope, path, until, ... }], path: a normalized address, now: milliseconds.
export function activeLockFor(locks, path, now) {
  const live = (Array.isArray(locks) ? locks : []).filter((lock) => Number(lock?.until) > now);
  return live.find((lock) => lock.scope === 'site') || live.find((lock) => lock.scope === 'page' && lock.path === path) || null;
}
