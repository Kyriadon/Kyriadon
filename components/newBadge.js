// ============================================================================
// newBadge.js
// The "New" badge on announcements this browser has not viewed yet. It sits where
// the type pill goes. Hovering (mouse) or clicking / tapping the announcement
// marks it viewed: the badge fades up and away and the type pill fades up in.
// Viewed ids are kept in localStorage. Styles: styles/announcementStyles.css.
// ============================================================================
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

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

// Wraps a type pill (children)
export function UnseenBadge({ id, children }) {
  const unseen = useSyncExternalStore(subscribe, () => id !== 'preview' && !read().has(id), () => false);
  const [wasNew, setWasNew] = useState(unseen);
  const [size, setSize] = useState(null);
  const pill = useRef(null);

  useEffect(() => {
    if (unseen) {
      setWasNew(true);
      setSize(null);
    } else if (pill.current) {
      // Grow from the square to the exact size of the pill
      setSize({ width: pill.current.offsetWidth, height: pill.current.offsetHeight });
    }
  }, [unseen]);

  // Already viewed before: just the normal pill
  if (!unseen && !wasNew) return children;

  return (
    <span className="annoNewSlot" data-seen={!unseen} style={size || undefined}>
      <span className="annoNew" aria-hidden={!unseen}>
        <strong>New</strong>
      </span>
      <span className="annoNewType" ref={pill}>{children}</span>
    </span>
  );
}
