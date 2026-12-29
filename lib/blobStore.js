// ============================================================================
// blobStore.js (server only)
// Private Vercel Blob storage used as the offload and fallback of Redis (lib/kvStore.js).
// Blob has its own monthly limits, so reads are cached and capped, and after an error
// reading pauses for ten minutes instead of using up operations.
// ============================================================================
import { del, get, head, put } from '@vercel/blob';

export const blobConfigured = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

const CACHE_BYTES = 24 * 1024 * 1024;
const MISS_MS = 10 * 60 * 1000;
const READS_PER_MINUTE = 120;

const shared = globalThis;
if (!shared.__kyriadonBlob) shared.__kyriadonBlob = { cache: new Map(), size: 0, misses: new Map(), downUntil: 0, windowAt: 0, reads: 0 };
const state = shared.__kyriadonBlob;

const pathOf = (key) => `redis-offload/${key.replace(/:/g, '/')}`;

function forget(key) {
  const old = state.cache.get(key);
  if (old !== undefined) state.size -= old.length;
  state.cache.delete(key);
  state.misses.delete(key);
}

function remember(key, value) {
  forget(key);
  if (value.length > CACHE_BYTES / 4) return;
  state.cache.set(key, value);
  state.size += value.length;
  for (const oldest of state.cache.keys()) {
    if (state.size <= CACHE_BYTES) break;
    forget(oldest);
  }
}

function paused(error) {
  state.downUntil = Date.now() + 10 * 60 * 1000;
  console.warn(`[BLOB_ERROR] ${error?.message || error}`);
}

// mutable: the value can change under the same key, so it is never served from a cache
export async function blobRead(key, { mutable = false } = {}) {
  if (!blobConfigured || Date.now() < state.downUntil) return null;
  if (!mutable && state.cache.has(key)) return state.cache.get(key);
  if (Date.now() - (state.misses.get(key) || 0) < MISS_MS) return null;
  if (Date.now() - state.windowAt > 60 * 1000) {
    state.windowAt = Date.now();
    state.reads = 0;
  }
  state.reads += 1;
  if (state.reads > READS_PER_MINUTE) return null;
  try {
    const found = await get(pathOf(key), { access: 'private', useCache: !mutable });
    if (!found || found.statusCode !== 200) {
      if (state.misses.size > 2000) state.misses.clear();
      state.misses.set(key, Date.now());
      return null;
    }
    const value = await new Response(found.stream).text();
    if (!mutable) remember(key, value);
    return value;
  } catch (error) {
    paused(error);
    return null;
  }
}

export async function blobWrite(key, value) {
  if (Date.now() < state.downUntil) throw new Error('Blob storage is paused after an error');
  try {
    await put(pathOf(key), String(value), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'text/plain' });
    forget(key);
  } catch (error) {
    paused(error);
    throw error;
  }
}

export async function blobDelete(keys) {
  if (!blobConfigured || !keys.length) return;
  keys.forEach(forget);
  await del(keys.map(pathOf));
}

export async function blobHas(key) {
  if (!blobConfigured || Date.now() < state.downUntil) return false;
  try {
    await head(pathOf(key));
    return true;
  } catch {
    return false;
  }
}
