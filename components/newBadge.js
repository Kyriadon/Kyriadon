// ============================================================================
// newBadge.js
// The "New" badge on announcements this browser has not viewed yet. It sits where
// the type pill goes. Hovering (mouse) or clicking / tapping the announcement
// marks it viewed: the badge springs open into the type pill.
// Viewed ids are kept in localStorage. Styles: styles/announcementStyles.css.
// ============================================================================
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

const KEY = 'kyriadon:seen-announcements';
const listeners = new Set();
let seen = null;

function read() {
  if (seen) return seen;
  try {
    seen = new Set(JSON.parse(window.localStorage.getItem(KEY) || '[]'));
  } catch {
    seen = new Set();
  }
  return seen;
}

export function markSeen(id) {
  // The manager preview is not a real announcement
  if (typeof window === 'undefined' || !id || id === 'preview' || read().has(id)) return;
  seen.add(id);
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...seen].slice(-1000)));
  } catch {
    /* storage can be unavailable, the badge still clears for this visit */
  }
  listeners.forEach((notify) => notify());
}

// Put these on the element that holds the announcement
export const seenHandlers = (id) => ({
  onClick: () => markSeen(id),
  // Mouse only, so scrolling past on a phone does not count
  onPointerEnter: (event) => {
    if (event.pointerType === 'mouse') markSeen(id);
  },
});

function subscribe(notify) {
  listeners.add(notify);
  // Another tab viewed something
  const sync = (event) => {
    if (event.key !== KEY) return;
    seen = null;
    notify();
  };
  window.addEventListener('storage', sync);
  return () => {
    listeners.delete(notify);
    window.removeEventListener('storage', sync);
  };
}

const SPRING = 'cubic-bezier(0.34, 1.36, 0.42, 1)';
const GLIDE = 'cubic-bezier(0.16, 1, 0.3, 1)';

// One capsule does the whole change: the red badge squeezes, springs open to the
// pill's size while "New" rolls up and out, and the pill rises into its place.
function morph(slot) {
  const [pill, badge] = slot.children;
  const width = slot.offsetWidth;
  const height = slot.offsetHeight;
  const run = (element, frames, duration, delay, easing) =>
    element.animate(frames, { duration, delay, easing, fill: 'both' });

  return [
    // The longest one stays first: its end removes the wrapper
    run(slot, [
      { width: `${width}px`, height: `${height}px`, borderRadius: '0.3rem' },
      { width: `${pill.offsetWidth}px`, height: `${pill.offsetHeight}px`, borderRadius: `${pill.offsetHeight / 2}px` },
    ], 560, 60, SPRING),
    run(slot, [
      { transform: 'scale(1)' },
      { transform: 'scale(0.88)', offset: 0.35 },
      { transform: 'scale(1)' },
    ], 260, 0, 'ease-out'),
    run(badge.firstElementChild, [
      { transform: 'translateY(0)', opacity: 1, filter: 'blur(0px)' },
      { transform: 'translateY(-130%)', opacity: 0, filter: 'blur(3px)' },
    ], 200, 40, 'cubic-bezier(0.5, 0, 0.75, 0)'),
    run(badge, [{ opacity: 1 }, { opacity: 0 }], 260, 110, 'ease-in-out'),
    run(pill, [
      { opacity: 0, transform: 'translateY(70%)', filter: 'blur(4px)' },
      { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' },
    ], 420, 140, GLIDE),
  ];
}

// Wraps a type pill (children)
export function UnseenBadge({ id, children }) {
  const unseen = useSyncExternalStore(subscribe, () => id !== 'preview' && !read().has(id), () => false);
  const [mounted, setMounted] = useState(unseen);
  const slot = useRef(null);

  useEffect(() => {
    if (unseen) setMounted(true);
  }, [unseen]);

  // Runs before the browser paints, so there is no flash on the first frame
  useLayoutEffect(() => {
    if (unseen || !mounted || !slot.current) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMounted(false);
      return undefined;
    }
    const animations = morph(slot.current);
    animations[0].onfinish = () => setMounted(false);
    return () => animations.forEach((animation) => animation.cancel());
  }, [unseen, mounted]);

  // Viewed: just the normal pill
  if (!unseen && !mounted) return children;

  return (
    <span className="annoNewSlot" ref={slot}>
      <span className="annoNewType">{children}</span>
      <span className="annoNew" aria-hidden={!unseen}>
        <strong>New</strong>
      </span>
    </span>
  );
}
