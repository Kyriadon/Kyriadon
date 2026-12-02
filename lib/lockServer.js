// ============================================================================
// lockServer.js
// Server side of the site lock: the locks an admin sets with @lock:site and @lock:page (see
// pages/api/commands.js). They live in one Redis hash through lib/kvStore.js (the same Upstash
// variables as the logs), field "site" for the whole site and "page:/rules" for one page, so a
// change to one lock never touches another. Every lock carries its own end time, and an ended
// lock is never returned (and is removed the next time the locks are listed with prune).
// Without Redis the locks live in memory, which is only reliable on a single server, so on Vercel
// without Redis new locks are refused (see locksAvailable).
// The roles are checked by the callers: pages/api/commands.js (admins set and end locks) and
// pages/api/lock.js (everyone may read the active locks; staff are told they are exempt).
// ============================================================================
import { isVolatileHost, kv } from './kvStore';
import { LOCK_LIMITS, LOCK_PRIVACY, LOCK_ROLES } from './lockShared';

const HASH = 'kyriadon:locks';
const CACHE_MS = 2000; // /api/lock is polled by every visitor, so a read is shared for a moment

// Shared between requests on one server instance
const shared = globalThis;
if (!shared.__kyriadonLocks) shared.__kyriadonLocks = { at: 0, value: null };
const cache = shared.__kyriadonLocks;

// Can locks be stored reliably here?
export const locksAvailable = () => !isVolatileHost();

// The hash field of a lock
export const fieldOf = (lock) => (lock.scope === 'site' ? 'site' : `page:${lock.path}`);

// One stored lock, checked. Anything that does not look right is ignored.
function readRecord(field, raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const scope = data.scope === 'site' || data.scope === 'page' ? data.scope : '';
  const at = Number(data.at);
  const until = Number(data.until);
  if (!scope || !Number.isFinite(at) || !Number.isFinite(until)) return null;
  const record = {
    scope,
    path: scope === 'page' ? String(data.path || '') : null,
    message: String(data.message || '').slice(0, LOCK_LIMITS.message),
    author: String(data.author || '').slice(0, LOCK_LIMITS.author),
    by: String(data.by || '').slice(0, 60),
    role: LOCK_ROLES.includes(data.role) ? data.role : '',
    privacy: LOCK_PRIVACY.includes(data.privacy) ? data.privacy : '',
    at,
    until,
  };
  return field === fieldOf(record) ? record : null;
}

// The locks that have not ended yet: the whole-site lock first, then the pages by end time.
// With prune, the ended ones are also removed from the store.
export async function listLocks({ prune = false } = {}) {
  const now = Date.now();
  if (!prune && cache.value && now - cache.at < CACHE_MS) return cache.value;
  const stored = await kv.hgetall(HASH);
  const live = [];
  const ended = [];
  Object.entries(stored).forEach(([field, raw]) => {
    const record = readRecord(field, raw);
    if (record && record.until > now) live.push(record);
    else ended.push(field);
  });
  if (prune && ended.length) await kv.hdel(HASH, ...ended);
  live.sort((a, b) => (a.scope === b.scope ? a.until - b.until : a.scope === 'site' ? -1 : 1));
  cache.value = live;
  cache.at = now;
  return live;
}

// Starts a lock (it replaces the lock of the same site or page)
export async function setLock(record) {
  await kv.hset(HASH, fieldOf(record), JSON.stringify(record));
  cache.at = 0;
}

// Ends locks early: the list of locks to end (as returned by listLocks)
export async function removeLocks(records) {
  if (!records.length) return 0;
  const removed = await kv.hdel(HASH, ...records.map(fieldOf));
  cache.at = 0;
  return removed;
}
