// ============================================================================
// newBadge.js
// The "New" badge on announcements this browser has not viewed yet. It sits where
// the type pill goes. Hovering (mouse) or clicking / tapping the announcement
// marks it viewed: the badge widens into the type pill.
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

const EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';
const sizeOf = (element, side) => getComputedStyle(element)[side];

// The red badge widens into the pill while "New" slides out and the pill slides in.
// No overshoot, scaling or blur, and the height never changes, so nothing shakes.
function morph(slot) {
  const [pill, badge] = slot.children;
  const run = (element, frames, duration, delay = 0) =>
    element.animate(frames, { duration, delay, easing: EASE, fill: 'both' });

  return [
    // The first one's end removes the wrapper
    run(slot, [
      { width: sizeOf(slot, 'width'), borderRadius: '0.3rem' },
      { width: sizeOf(pill, 'width'), borderRadius: `${slot.offsetHeight / 2}px` },
    ], 380),
    run(badge.firstElementChild, [
      { transform: 'translate3d(0, 0, 0)', opacity: 1 },
      { transform: 'translate3d(0, -100%, 0)', opacity: 0 },
    ], 170),
    run(badge, [{ opacity: 1 }, { opacity: 0 }], 220, 60),
    run(pill, [
      { opacity: 0, transform: 'translate3d(0, 6px, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ], 300, 80),
  ];
}

// Wraps a type pill (children)
export function UnseenBadge({ id, children }) {
  const unseen = useSyncExternalStore(subscribe, () => id !== 'preview' && !read().has(id), () => false);
  const [mounted, setMounted] = useState(unseen);
  const slot = useRef(null);

  // Same height as the pill from the start
  useLayoutEffect(() => {
    const node = slot.current;
    if (node) node.style.height = sizeOf(node.firstElementChild, 'height');
  }, [mounted]);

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
