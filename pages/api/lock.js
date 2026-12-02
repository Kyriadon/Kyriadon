// ============================================================================
// /api/lock
//   GET  the locks that are active right now, and whether the viewer is exempt from them.
//        { locks: [{ scope, path, message, author, role, at, until }], exempt, serverNow }
// Anyone may read it: the lock screen of every visitor (components/siteLock.js) asks for it.
// A lock is set and ended by admins with @lock:site, @lock:page and @lock:unlock (see
// pages/api/commands.js). Staff, managers, admins and developers are exempt: that is checked
// here with their Discord roles, never in the browser, and only when a lock is active. Nothing
// that identifies the admin who set a lock is sent: only the author the lock shows (none, or
// "Anonymous", when the lock was set with privacy:hide or privacy:anonymous) and the role it was
// written under, which colours the author's name on the lock screen. A failed read answers 500, and the browser
// keeps what it knew. It is not written to the logs, because every visitor asks every minute.
// ============================================================================
import { getServerSession } from 'next-auth/next';
import { authOptions } from './auth/[...nextauth]';
import { getViewerRoles, rateLimited } from '../../lib/logServer';
import { hasCommandAccess } from '../../lib/commandRegistry';
import { listLocks } from '../../lib/lockServer';
import { lockPublicAuthor } from '../../lib/lockShared';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    if (rateLimited(`lock:${ip}`, 300, 60 * 1000)) return res.status(429).json({ error: 'Too many requests' });

    const locks = await listLocks();
    let exempt = false;
    if (locks.length) {
      const session = await getServerSession(req, res, authOptions);
      const userId = session?.user?.id || null;
      if (userId) exempt = hasCommandAccess(await getViewerRoles(userId));
    }
    return res.status(200).json({
      locks: locks.map((lock) => ({ scope: lock.scope, path: lock.path, message: lock.message, ...lockPublicAuthor(lock), at: lock.at, until: lock.until })),
      exempt,
      serverNow: Date.now(),
    });
  } catch {
    return res.status(500).json({ error: 'Could not read the locks' });
  }
}
