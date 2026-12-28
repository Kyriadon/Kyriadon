// ============================================================================
// kvStore.js
// Small key-value layer for accounts, staff sessions, approvals and rate limits.
// It talks to Upstash Redis through its REST API (the same KV_REST_API_URL and
// KV_REST_API_TOKEN variables the debug logs already use, no package needed).
// Without those variables (for example locally) everything runs in memory with
// exactly the same behaviour, so the rest of the code never has to care.
//
// Every operation below maps to one atomic Redis command, which is what makes
// "only once" rules (cooldowns, one decision per approval) safe when several
// requests arrive at the same moment.
// ============================================================================

import { blobConfigured, blobDelete, blobHas, blobRead, blobWrite } from './blobStore';
import { RedisUnavailable, redisDown, redisPipeline, underPressure } from './redisMeter';

const REDIS_URL = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const useRedis = Boolean(REDIS_URL && REDIS_TOKEN);

// 'redis' keeps data between requests and between serverless instances; 'memory' does not
export const storageKind = useRedis ? 'redis' : 'memory';

// On Vercel every request can land on a different instance, so memory is not shared and
// anything that must be reliable (staff sessions, approvals, bans) has to refuse to run.
export const isVolatileHost = () => !useRedis && Boolean(process.env.VERCEL);

// ----------------------------------------------------------------------------
// In-memory fallback: a tiny interpreter for the handful of commands used below.
// Values are always strings, like in Redis.
// ----------------------------------------------------------------------------
const shared = globalThis;
if (!shared.__kyriadonKv) shared.__kyriadonKv = { strings: new Map(), hashes: new Map() };
const mem = shared.__kyriadonKv;

function liveEntry(key) {
  const entry = mem.strings.get(key);
  if (!entry) return null;
  if (entry.exp && entry.exp <= Date.now()) {
    mem.strings.delete(key);
    return null;
  }
  return entry;
}

function hashOf(key, create) {
  let hash = mem.hashes.get(key);
  if (!hash && create) {
    hash = new Map();
    mem.hashes.set(key, hash);
  }
  return hash || null;
}

// Runs one Redis-style command in memory (also used by the tests as a fake Redis)
export function memoryExec(command) {
  const [name, key, ...rest] = command;
  switch (String(name).toUpperCase()) {
    case 'GET':
      return liveEntry(key)?.value ?? null;
    case 'SET': {
      const [value, ...options] = rest;
      let px = 0;
      let nx = false;
      for (let i = 0; i < options.length; i += 1) {
        const option = String(options[i]).toUpperCase();
        if (option === 'PX') px = Number(options[(i += 1)]);
        else if (option === 'EX') px = Number(options[(i += 1)]) * 1000;
        else if (option === 'NX') nx = true;
      }
      if (nx && liveEntry(key)) return null;
      mem.strings.set(key, { value: String(value), exp: px > 0 ? Date.now() + px : 0 });
      return 'OK';
    }
    case 'DEL': {
      let removed = 0;
      [key, ...rest].forEach((item) => {
        if (liveEntry(item)) removed += 1;
        mem.strings.delete(item);
        if (mem.hashes.delete(item)) removed += 1;
      });
      return removed;
    }
    case 'PTTL': {
      const entry = liveEntry(key);
      if (!entry) return -2;
      return entry.exp ? Math.max(1, entry.exp - Date.now()) : -1;
    }
    case 'PEXPIRE': {
      const entry = liveEntry(key);
      if (!entry) return 0;
      entry.exp = Date.now() + Number(rest[0]);
      return 1;
    }
    case 'INCR': {
      const entry = liveEntry(key);
      const next = (entry ? Number(entry.value) || 0 : 0) + 1;
      mem.strings.set(key, { value: String(next), exp: entry ? entry.exp : 0 });
      return next;
    }
    case 'HSET': {
      const hash = hashOf(key, true);
      const isNew = !hash.has(String(rest[0]));
      hash.set(String(rest[0]), String(rest[1]));
      return isNew ? 1 : 0;
    }
    case 'HSETNX': {
      const hash = hashOf(key, true);
      if (hash.has(String(rest[0]))) return 0;
      hash.set(String(rest[0]), String(rest[1]));
      return 1;
    }
    case 'HGET':
      return hashOf(key, false)?.get(String(rest[0])) ?? null;
    case 'HGETALL': {
      const hash = hashOf(key, false);
      return hash ? [...hash.entries()].flat() : [];
    }
    case 'HDEL': {
      const hash = hashOf(key, false);
      if (!hash) return 0;
      return rest.reduce((count, field) => count + (hash.delete(String(field)) ? 1 : 0), 0);
    }
    case 'HLEN':
      return hashOf(key, false)?.size || 0;
    default:
      throw new Error(`Unsupported command ${name}`);
  }
}

// ----------------------------------------------------------------------------
// Redis with Vercel Blob behind it (lib/redisMeter.js, lib/blobStore.js)
//   images, videos and avatars   close to the quota they are written to and read from Blob
//   public data (SNAPSHOT_KEYS)  also kept as a backup in Blob, read when Redis is down
//   rate limits and view counts  kept in memory while Redis is down
//   everything else              is refused while Redis is down, so nothing is half saved
// ----------------------------------------------------------------------------
const MEDIA_KEY = /^kyriadon:(avatar:\d+|ann:media:[iv][0-9a-f]{24}:\d+)$/;
const AVATAR_KEY = /^kyriadon:avatar:/;
const MEDIA_NAMES = ['GET', 'SET', 'DEL', 'PTTL'];
const READ_NAMES = ['GET', 'HGET', 'HGETALL', 'HLEN', 'PTTL'];
const SNAPSHOT_KEYS = new Set(['kyriadon:ann:items', 'kyriadon:ann:slugs', 'kyriadon:ann:media', 'kyriadon:locks']);
const EPHEMERAL_KEY = /:(rl|seen|views|attempts|attempts-ip):|:(purge|media)-lock$/;
const HOUSEKEEPING_LOCK = /:(purge|media)-lock$/;

if (!shared.__kyriadonSnapshots) shared.__kyriadonSnapshots = new Map();
const snapshots = shared.__kyriadonSnapshots; // key to { flat, at, fromBlob, savedAt }

const nameOf = (command) => String(command[0]).toUpperCase();
const isMedia = (command) => blobConfigured && MEDIA_NAMES.includes(nameOf(command)) && command.slice(1, nameOf(command) === 'DEL' ? undefined : 2).some((key) => MEDIA_KEY.test(key));
const isSnapshotRead = (command) => blobConfigured && SNAPSHOT_KEYS.has(command[1]) && ['HGET', 'HGETALL', 'HLEN'].includes(nameOf(command));

function fromFlat(flat, command) {
  const name = nameOf(command);
  if (name === 'HGETALL') return flat;
  if (name === 'HLEN') return flat.length / 2;
  for (let i = 0; i < flat.length; i += 2) if (flat[i] === String(command[2])) return flat[i + 1];
  return null;
}

async function backupFlat(key) {
  const held = snapshots.get(key);
  if (held?.fromBlob && Date.now() - held.at < 5 * 60 * 1000) return held.flat;
  try {
    const raw = await blobRead(key, { mutable: true });
    if (raw) {
      const flat = JSON.parse(raw);
      snapshots.set(key, { ...held, flat, at: Date.now(), fromBlob: true });
      return flat;
    }
  } catch {
    /* an unreadable backup is skipped */
  }
  return held?.flat || [];
}

async function withoutRedis(command, error) {
  const [, key] = command;
  const name = nameOf(command);
  if (isSnapshotRead(command)) return fromFlat(await backupFlat(key), command);
  if (name === 'GET' && key === 'kyriadon:ann:seeded') return '1';
  if (EPHEMERAL_KEY.test(key)) return HOUSEKEEPING_LOCK.test(key) && name === 'SET' ? null : memoryExec(command);
  if (READ_NAMES.includes(name)) return memoryExec(command);
  throw error;
}

async function redisSafe(commands) {
  try {
    return await redisPipeline(commands);
  } catch (error) {
    if (!(error instanceof RedisUnavailable)) throw error;
    const results = [];
    for (const command of commands) results.push(await withoutRedis(command, error));
    return results;
  }
}

const one = async (command) => (await redisSafe([command]))[0];

async function mediaCommand(command) {
  const [, key, ...rest] = command;
  const name = nameOf(command);
  const mutable = AVATAR_KEY.test(key);
  if (name === 'GET') {
    if (underPressure()) {
      const moved = await blobRead(key, { mutable });
      if (moved !== null) return moved;
      const value = await one(command);
      // Copied, not moved: Redis keeps its own until the file is changed or removed
      if (value !== null) await blobWrite(key, value).catch(() => {});
      return value;
    }
    return (await one(command)) ?? (await blobRead(key, { mutable }));
  }
  if (name === 'SET') {
    if (redisDown()) throw new RedisUnavailable('Storage is unavailable right now');
    // A harmless write first: if Redis refuses writes, this throws before Blob is touched
    await one(['DEL', 'kyriadon:write-probe']);
    if (underPressure()) {
      const inBlob = await blobWrite(key, rest[0]).then(
        () => true,
        (error) => {
          console.warn(`[BLOB_FALLBACK] Kept in Redis: ${error?.message || error}`);
          return false;
        },
      );
      if (inBlob) {
        await one(['DEL', key]);
        return 'OK';
      }
    }
    // An old avatar must not stay in Blob, or it would come back later
    if (mutable) await blobDelete([key]);
    return one(command);
  }
  if (name === 'PTTL') {
    const ttl = await one(command);
    return ttl === -2 && (await blobHas(key)) ? -1 : ttl;
  }
  const keys = command.slice(1);
  const media = keys.filter((item) => MEDIA_KEY.test(item));
  if (media.some((item) => AVATAR_KEY.test(item))) await blobDelete(media);
  else await blobDelete(media).catch(() => {});
  return one(command);
}

async function saveSnapshot(key, flat) {
  try {
    await blobWrite(key, JSON.stringify(flat));
  } catch {
    /* the next change or read tries again */
  }
}

// Reads of public data: a short cache close to the quota, and a backup at most once a day
async function snapshotCommand(command) {
  const [, key] = command;
  const held = snapshots.get(key);
  // Never for HGET: a change is checked against it, so it has to be the newest
  if (nameOf(command) !== 'HGET' && held && !held.fromBlob && underPressure() && Date.now() - held.at < 30 * 1000) return fromFlat(held.flat, command);
  if (nameOf(command) !== 'HGETALL') return one(command);
  const flat = await one(command);
  if (redisDown()) return flat;
  const next = { flat, at: Date.now(), fromBlob: false, savedAt: held?.savedAt || 0 };
  snapshots.set(key, next);
  if (Date.now() - next.savedAt > 60 * 60 * 1000) {
    next.savedAt = Date.now();
    if ((await one(['SET', `kyriadon:snapshot-lock:${key}`, '1', 'NX', 'PX', 24 * 60 * 60 * 1000])) === 'OK') await saveSnapshot(key, flat);
  }
  return flat;
}

export async function run(commands) {
  if (!useRedis) return commands.map((command) => memoryExec(command));
  if (commands.some((command) => isMedia(command) || isSnapshotRead(command))) {
    const results = [];
    for (const command of commands) {
      if (isMedia(command)) results.push(await mediaCommand(command));
      else if (isSnapshotRead(command)) results.push(await snapshotCommand(command));
      else results.push(await one(command));
    }
    return results;
  }
  const results = await redisSafe(commands);
  // A change to public data is backed up at once, so an old lock or announcement cannot come back
  const changed = new Set(commands.filter((command) => !READ_NAMES.includes(nameOf(command)) && SNAPSHOT_KEYS.has(command[1])).map((command) => command[1]));
  for (const key of changed) {
    snapshots.delete(key);
    if (blobConfigured && !redisDown()) await saveSnapshot(key, await one(['HGETALL', key]));
  }
  return results;
}

export const pairsToObject = (flat) => {
  const out = {};
  for (let i = 0; i < (flat || []).length; i += 2) out[flat[i]] = flat[i + 1];
  return out;
};

// ----------------------------------------------------------------------------
// The operations the rest of the code uses
// ----------------------------------------------------------------------------
export const kv = {
  get: async (key) => (await run([['GET', key]]))[0],

  // Returns true when the value was written. With nx it is only written if the key is free,
  // so exactly one of several simultaneous callers gets true.
  set: async (key, value, { px, nx } = {}) => {
    const command = ['SET', key, String(value)];
    if (px) command.push('PX', Math.max(1, Math.round(px)));
    if (nx) command.push('NX');
    return (await run([command]))[0] === 'OK';
  },

  del: async (...keys) => (await run([['DEL', ...keys]]))[0],

  // Remaining lifetime in milliseconds, or a negative number when there is none
  pttl: async (key) => (await run([['PTTL', key]]))[0],

  incr: async (key) => (await run([['INCR', key]]))[0],

  hset: async (hash, field, value) => (await run([['HSET', hash, field, String(value)]]))[0],

  // True for the first caller only: this is what makes a decision final
  hsetnx: async (hash, field, value) => (await run([['HSETNX', hash, field, String(value)]]))[0] === 1,

  hget: async (hash, field) => (await run([['HGET', hash, field]]))[0],

  hgetall: async (hash) => pairsToObject((await run([['HGETALL', hash]]))[0]),

  hdel: async (hash, ...fields) => (fields.length ? (await run([['HDEL', hash, ...fields]]))[0] : 0),

  hlen: async (hash) => (await run([['HLEN', hash]]))[0],

  // Several reads in one round trip: [[hash], ...] to [object, ...]
  hgetallMany: async (hashes) => (await run(hashes.map((hash) => ['HGETALL', hash]))).map(pairsToObject),
};

// ----------------------------------------------------------------------------
// Fixed-window counter: how many times has this key been used in the last
// windowMs? The counter starts on the first use and resets by itself.
// ----------------------------------------------------------------------------
export async function countInWindow(key, windowMs) {
  const [, count, ttl] = await run([['SET', key, '0', 'PX', windowMs, 'NX'], ['INCR', key], ['PTTL', key]]);
  let retryMs = ttl > 0 ? ttl : windowMs;
  // A counter without an expiry would block someone forever, so one is always guaranteed
  if (ttl === -1) {
    await run([['PEXPIRE', key, windowMs]]);
    retryMs = windowMs;
  }
  return { count, retryMs };
}
