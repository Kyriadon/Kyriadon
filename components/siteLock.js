// ============================================================================
// siteLock.js
// The lock screen. While an admin lock is active (@lock:site for the whole site, @lock:page for
// one page, see pages/api/commands.js) everyone who is not staff sees the page blurred behind
// a frosted, translucent screen with the admin's message drawn on it in gradients. The message uses
// the markup of the announcements (components/announcementMarkup.js, used as it is), and the
// author (coloured by their role, or hidden, or "Anonymous", see privacy: in lib/commandRegistry.js)
// and the time left are shown under it. Staff, managers, admins and developers are never
// locked: the server tells each visitor whether they are exempt (pages/api/lock.js).
//
//   <SiteLock>{page}</SiteLock>   wraps the page in pages/_app.js. While locked the page is
//   inert (no clicks, no keys, hidden from screen readers) and cannot be scrolled. When the lock
//   ends while a visitor is on the page, the screen slides up and away.
//
// All locks are asked for at once, so going to another page is judged straight away, and again
// when the tab is shown, on every page change and once a minute. Styles: styles/lockStyles.css.
// This is a screen lock: it keeps people out of the page on screen, it is not a server wall.
// ============================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { signIn, useSession } from 'next-auth/react';
import dynamic from 'next/dynamic';
import { activeLockFor, formatDuration, lockAuthorTone, normalizePath } from '../lib/lockShared';

// The announcement markup is only loaded when a lock is shown, so no other page pays for it
const AnnoMarkup = dynamic(() => import('./announcementMarkup').then((module) => module.AnnoMarkup), { ssr: false });

const POLL_MS = 60 * 1000;
const LEAVE_MS = 620; // how long the screen slides up when a lock ends (--motion-lay, as in lockStyles.css)

// The time left, counting down every second. It tells its parent when the lock has ended.
function Countdown({ until, offset, onDone }) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(timer);
  }, [offset]);
  const left = until - now;
  const over = left <= 0;
  useEffect(() => {
    if (over) onDone();
  }, [over, onDone]);
  return <time dateTime={new Date(until).toISOString()}>{formatDuration(left)}</time>;
}

// The screen itself
function LockScreen({ lock, leaving, offset, signedOut, onDone }) {
  const sheetRef = useRef(null);
  const isSite = lock.scope === 'site';

  // The page behind cannot scroll, and the keyboard starts on the lock screen
  useEffect(() => {
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      document.documentElement.style.overflow = previous;
    };
  }, []);

  const until = new Date(lock.until).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="lockVeil" role="alertdialog" aria-modal="true" aria-labelledby="lockTitle" aria-describedby="lockMessage" data-scope={lock.scope} data-leaving={leaving ? 'true' : undefined}>
      <div className="lockGlass" aria-hidden="true" />
      <div className="lockSheet" ref={sheetRef} tabIndex={-1}>
        <section className="lockCard">
          {/* The "Locked by staff" pill is one SVG: the outline, the lock and the label (the label is
              pinned to its width with textLength, so the pill is the same in every font) */}
          <svg className="lockKicker" viewBox="0 0 140 28" role="img" aria-label="Locked by staff">
            <rect className="lockKickerPill" x="0.5" y="0.5" width="139" height="27" rx="13.5" />
            <g className="lockKickerIcon" transform="translate(14 6) scale(0.6667)" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="5" y="11" width="14" height="9" rx="2.5" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </g>
            <text className="lockKickerText" x="38" y="18" textLength="88" lengthAdjust="spacing">Locked by staff</text>
          </svg>
          <h1 className="lockTitle" id="lockTitle">
            {isSite ? 'Site locked' : 'Page locked'}
          </h1>
          <div className="lockMessage" id="lockMessage">
            <AnnoMarkup text={lock.message} />
          </div>
          <div className="lockFoot">
            {lock.author && (
              <p className="lockAuthor">
                Locked by <strong className="lockAuthorName" data-tone={lockAuthorTone(lock)}>{lock.author}</strong>
              </p>
            )}
            <p className="lockTime">
              <span className="lockCountdown">
                Unlocks in <Countdown until={lock.until} offset={offset} onDone={onDone} />
              </span>{' '}
              <span className="lockUntil">(until {until})</span>
            </p>
          </div>
          {signedOut && (
            <button type="button" className="btn btnPrimary lockLogin" onClick={() => signIn('discord')}>
              Staff? Log in with Discord
            </button>
          )}
        </section>
      </div>
    </div>
  );
}

export default function SiteLock({ children }) {
  const router = useRouter();
  const { status } = useSession();
  const [state, setState] = useState({ locks: [], exempt: false, offset: 0 });
  const [tick, setTick] = useState(0);
  const [view, setView] = useState(null); // { lock, leaving }: the screen that is shown (or fading out)
  const sequence = useRef(0);

  // The address of this page, the way the lock stores it
  const path = String(router.asPath).split(/[?#]/)[0];
  const normalized = normalizePath(path);
  const key = normalized.ok ? normalized.value : path.toLowerCase();

  // Asks the server for the active locks. Only the newest answer counts, and a failed
  // request keeps what is known (a visitor is never unlocked by a network error).
  const load = useCallback(async () => {
    const mine = (sequence.current += 1);
    try {
      const response = await fetch('/api/lock', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (mine !== sequence.current) return;
      setState({ locks: Array.isArray(data.locks) ? data.locks : [], exempt: Boolean(data.exempt), offset: Number(data.serverNow) - Date.now() || 0 });
    } catch {
      /* offline: keep the last answer */
    }
  }, []);

  useEffect(() => {
    load();
    const wake = () => {
      if (document.visibilityState === 'visible') load();
    };
    const timer = setInterval(wake, POLL_MS);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    router.events.on('routeChangeComplete', load);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      router.events.off('routeChangeComplete', load);
    };
  }, [load, router.events]);

  // The lock this visitor sees on this page: none for staff
  const active = useMemo(
    () => (state.exempt ? null : activeLockFor(state.locks, key, Date.now() + state.offset)),
    // tick makes the lock go away by itself when its time is over
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, key, tick],
  );
  const activeKey = active ? `${active.scope}|${active.path || ''}|${active.at}` : '';

  // Show the screen when a lock starts, fade it out when it ends
  useEffect(() => {
    if (active) {
      setView({ lock: active, leaving: false });
      return undefined;
    }
    setView((current) => (current && !current.leaving ? { ...current, leaving: true } : current));
    const timer = setTimeout(() => setView(null), LEAVE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  // The countdown reached zero: look again, and judge again without waiting for the answer
  const ended = useCallback(() => {
    setTick((value) => value + 1);
    load();
  }, [load]);

  return (
    <>
      {/* inert: while locked nothing in the page can be clicked, focused or read out */}
      <div className="lockGate" inert={active ? '' : undefined}>
        {children}
      </div>
      {view && <LockScreen lock={view.lock} leaving={view.leaving} offset={state.offset} signedOut={status === 'unauthenticated'} onDone={ended} />}
    </>
  );
}
