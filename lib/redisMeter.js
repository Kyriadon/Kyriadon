// ============================================================================
// redisMeter.js (server only)
// The one gate to the Upstash REST endpoint. It counts commands and traffic, knows
// how close the monthly quota is, stops calling for a moment when Upstash cannot
// answer, and keeps the events shown in the Server category of the debug logs.
// The Upstash management API is not available to databases made through Vercel, so
// usage is counted here. INFO is free and is only used for the stored size.
// Optional environment variables:
//   REDIS_OFFLOAD_AT                 share of the quota that starts the offload (0.8)
//   UPSTASH_MONTHLY_COMMAND_LIMIT    500000
//   UPSTASH_MONTHLY_BANDWIDTH_GB     10
//   UPSTASH_STORAGE_LIMIT_MB         256
//   UPSTASH_RESET_DAY                day of the month the quota resets, UTC (1)
//   UPSTASH_USAGE_SEED               commands used before counting began, "2026-12:350000"
// ============================================================================
const REDIS_URL = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';

const positive = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
const LIMITS = {
  commands: positive(process.env.UPSTASH_MONTHLY_COMMAND_LIMIT, 500000),
  bandwidth: positive(process.env.UPSTASH_MONTHLY_BANDWIDTH_GB, 10) * 1024 ** 3,
  storage: positive(process.env.UPSTASH_STORAGE_LIMIT_MB, 256) * 1024 ** 2,
};
const OFFLOAD_AT = Math.min(Math.max(positive(process.env.REDIS_OFFLOAD_AT, 0.8), 0.5), 0.95);
const RESET_DAY = Math.min(Math.max(Math.floor(positive(process.env.UPSTASH_RESET_DAY, 1)), 1), 28);

export class RedisUnavailable extends Error {}

const periodOf = (now) => {
  const date = new Date(now);
  if (date.getUTCDate() < RESET_DAY) date.setUTCMonth(date.getUTCMonth() - 1, 1);
  return date.toISOString().slice(0, 7);
};

const fresh = (period) => ({
  period,
  total: { commands: 0, bytes: 0 },
  pending: { commands: 0, bytes: 0 },
  synced: false,
  flushedAt: 0,
  storage: 0,
  infoAt: 0,
  downUntil: 0,
  reason: '',
  failed: false,
  quotaHit: 0,
  seedSpent: false,
  clearShared: false,
  lastError: null,
  offloadSince: 0,
  events: [],
});

const shared = globalThis;
if (!shared.__kyriadonMeter) shared.__kyriadonMeter = fresh(periodOf(Date.now()));

function current() {
  const period = periodOf(Date.now());
  const state = shared.__kyriadonMeter;
  if (state.period !== period) {
    shared.__kyriadonMeter = { ...fresh(period), storage: state.storage };
    note('UPSTASH_PERIOD', 'info', `A new quota period started (${period}).`);
  }
  return shared.__kyriadonMeter;
}

function note(code, level, reason) {
  const state = shared.__kyriadonMeter;
  state.events.unshift({ id: `upstash-${code}-${Date.now()}`, code, level, reason, time: new Date().toISOString() });
  state.events.length = Math.min(state.events.length, 8);
  if (level !== 'info') console.warn(`[${code}] ${reason}`);
}

function usage() {
  const state = current();
  const [seedPeriod, seedCount] = String(process.env.UPSTASH_USAGE_SEED || '').split(':');
  const seed = !state.seedSpent && seedPeriod === state.period ? Number(seedCount) || 0 : 0;
  const commands = Math.max(state.total.commands + state.pending.commands + seed, state.quotaHit);
  const bytes = state.total.bytes + state.pending.bytes;
  const pressure = Math.max(commands / LIMITS.commands, bytes / LIMITS.bandwidth, state.storage / LIMITS.storage);
  return { commands, bytes, storage: state.storage, pressure };
}

export const underPressure = () => usage().pressure >= OFFLOAD_AT;
export const redisDown = () => Date.now() < current().downUntil;

const post = (path, body) =>
  fetch(`${REDIS_URL}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });

async function refreshStorage(state) {
  if (Date.now() - state.infoAt < 10 * 60 * 1000) return;
  state.infoAt = Date.now();
  try {
    const text = String((await (await post('', JSON.stringify(['INFO']))).json()).result || '');
    const match = /total_data_size:(\d+)/.exec(text) || /used_memory:(\d+)/.exec(text);
    if (match) state.storage = Number(match[1]);
  } catch {
    /* the size is only extra information */
  }
}

function failure(state, message, waitMs) {
  const quota = /max requests limit/i.test(message);
  if (quota) state.quotaHit = Math.max(Number(/Usage:\s*(\d+)/i.exec(message)?.[1]) || 0, LIMITS.commands);
  state.failed = true;
  state.reason = String(message).slice(0, 300);
  state.downUntil = Date.now() + (quota ? 60 * 1000 : waitMs);
  state.lastError = { reason: state.reason, time: new Date().toISOString(), unsent: true };
  note('UPSTASH_ERROR', 'error', `Upstash cannot be used, the site is running on its fallbacks: ${state.reason}`);
  return new RedisUnavailable(state.reason);
}

const isOutage = (status, message) => status >= 500 || status === 429 || status === 401 || /max requests limit|bandwidth limit|capacity quota|suspended/i.test(message);

// Runs the commands in one pipeline and gives back their results. Throws RedisUnavailable
// when Upstash cannot answer, and an ordinary Error when a command itself is wrong.
export async function redisPipeline(commands) {
  const state = current();
  if (Date.now() < state.downUntil) throw new RedisUnavailable(state.reason);
  await refreshStorage(state);

  const usageKey = `kyriadon:usage:${state.period}`;
  const flush = !state.synced || state.pending.commands >= 25 || (state.pending.commands > 0 && Date.now() - state.flushedAt > 30 * 1000);
  const taken = { ...state.pending };
  const extra = [];
  const clearing = state.clearShared;
  if (flush) {
    if (clearing) extra.push(['DEL', usageKey]);
    if (state.lastError?.unsent && !state.failed) extra.push(['HSET', usageKey, 'lastError', JSON.stringify({ reason: state.lastError.reason, time: state.lastError.time })]);
    if (underPressure()) extra.push(['HSETNX', usageKey, 'offloadSince', String(Date.now())]);
    extra.push(['HINCRBY', usageKey, 'commands', taken.commands], ['HINCRBY', usageKey, 'bytes', Math.round(taken.bytes)], ['HGETALL', usageKey]);
    state.pending = { commands: 0, bytes: 0 };
    state.flushedAt = Date.now();
    state.clearShared = false;
  }
  const restore = () => {
    if (!flush) return;
    state.pending.commands += taken.commands;
    state.pending.bytes += taken.bytes;
    state.clearShared = clearing;
  };

  const body = JSON.stringify([...commands, ...extra]);
  let response;
  let text;
  try {
    response = await post('/pipeline', body);
    text = await response.text();
  } catch (error) {
    restore();
    throw failure(state, `No answer from Upstash (${error?.name || 'network error'})`, 10 * 1000);
  }

  let results = null;
  try {
    results = JSON.parse(text);
  } catch {
    results = null;
  }
  if (!response.ok || !Array.isArray(results)) {
    restore();
    const message = results?.error || `Upstash responded with ${response.status}`;
    if (isOutage(response.status, message) || response.ok) throw failure(state, message, 15 * 1000);
    throw new Error(`Redis error: ${message}`);
  }
  const failed = results.slice(0, commands.length).find((item) => item.error);
  if (failed) {
    restore();
    if (isOutage(200, failed.error)) throw failure(state, failed.error, 15 * 1000);
  }

  state.pending.commands += commands.length + extra.length;
  state.pending.bytes += body.length + text.length;
  if (state.failed) {
    state.failed = false;
    state.downUntil = 0;
    if (state.quotaHit) {
      // It answers again after a used up quota: the quota was reset or raised, so count from zero
      state.quotaHit = 0;
      state.seedSpent = true;
      state.total = { commands: 0, bytes: 0 };
      state.clearShared = true;
    }
    note('UPSTASH_RECOVERED', 'info', 'Upstash answers again. The site is back on Redis.');
  }
  if (flush && !failed) {
    const flat = results[results.length - 1]?.result;
    if (Array.isArray(flat)) {
      const stored = {};
      for (let i = 0; i < flat.length; i += 2) stored[flat[i]] = flat[i + 1];
      const wasUnder = underPressure();
      state.total = { commands: Number(stored.commands) || 0, bytes: Number(stored.bytes) || 0 };
      state.offloadSince = Number(stored.offloadSince) || 0;
      try {
        if (stored.lastError && !state.lastError) state.lastError = JSON.parse(stored.lastError);
      } catch {
        /* an unreadable old error is skipped */
      }
      if (state.lastError) state.lastError.unsent = false;
      state.synced = true;
      if (!wasUnder && underPressure()) note('UPSTASH_THRESHOLD', 'warning', `Usage passed ${Math.round(OFFLOAD_AT * 100)}%. Images, videos and avatars now go to Vercel Blob.`);
    }
  }
  if (failed) throw new Error(`Redis error: ${failed.error}`);
  return results.slice(0, commands.length).map((item) => item.result);
}

// The entries for the Server category of the debug logs. They are built when asked for
export function upstashLogs(release) {
  if (!REDIS_URL || !REDIS_TOKEN) return [];
  const state = current();
  const { commands, bytes, storage, pressure } = usage();
  const down = state.failed;
  const percent = (value, max) => `${((value / max) * 100).toFixed(1)}%`;
  const mb = (value) => `${(value / 1024 ** 2).toFixed(1)} MB`;
  const entry = ({ id, code, level, reason, time, meta = {} }) => ({ id, code, level, reason, time, fix: level === 'error' ? 'Check the usage tab of the database in the Upstash console, or upgrade the plan.' : '', user: null, path: '/api', release: release.sha, meta, staffOnly: true });
  const status = entry({
    id: 'upstash-status',
    code: 'UPSTASH_STATUS',
    level: down || pressure >= 0.95 ? 'error' : pressure >= OFFLOAD_AT ? 'warning' : 'info',
    reason: `${down ? 'Down, fallbacks active.' : pressure >= OFFLOAD_AT ? 'Offloading media to Vercel Blob.' : 'Healthy.'} Commands ${commands} of ${LIMITS.commands} (${percent(commands, LIMITS.commands)}), traffic ${mb(bytes)} (${percent(bytes, LIMITS.bandwidth)}), stored ${mb(storage)} (${percent(storage, LIMITS.storage)}). Counted by the site, so the Upstash console is the exact number.`,
    time: new Date().toISOString(),
    meta: { period: state.period, offloadAt: `${Math.round(OFFLOAD_AT * 100)}%`, offloadSince: state.offloadSince ? new Date(state.offloadSince).toISOString() : 'not this period' },
  });
  const events = state.events.map(entry);
  if (state.lastError && !events.some((event) => event.code === 'UPSTASH_ERROR')) {
    events.push(entry({ id: 'upstash-last-error', code: 'UPSTASH_ERROR', level: 'error', reason: `Last error: ${state.lastError.reason}`, time: state.lastError.time }));
  }
  return [status, ...events];
}
