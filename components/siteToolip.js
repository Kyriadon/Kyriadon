// ============================================================================
// siteTooltip.js
// Site-wide tooltips. The browser's own bubble for title="..." cannot be styled, so this takes
// it over: while the pointer rests on an element that has a title, the title is lifted off the
// element (so the browser shows nothing) and the same text is drawn in the site's own tooltip: the
// dark surface of the site in a small text box. When the pointer leaves, the title is given back.
//
// So the rule for the whole site is simple: write title="..." on any element and it gets this
// look. Nothing else is needed. The look itself is the --tooltip-* tokens (lib/siteDesign.js,
// tooltipTokens), drawn by styles/tooltipStyles.css. Timing and distances are behavior.tooltip.
//
// Shown for a mouse or pen resting on the element, and for keyboard focus. Touch screens have no
// hover, so they get nothing (the same as the browser's own bubble). Hidden on click, scroll,
// Escape, and when the pointer leaves. An empty title="" means "no tooltip", like in the browser.
// ============================================================================
import { useEffect, useRef } from 'react';
import { behavior } from '../lib/siteDesign';

// ----------------------------------------------------------------------------
// Settings (lib/siteDesign.js, behavior.tooltip)
// ----------------------------------------------------------------------------
const { showDelayMs, warmMs, offset, edge } = behavior.tooltip;

// How often a visible tooltip checks that its element is still there and still where it was
const WATCH_MS = 250;

// ----------------------------------------------------------------------------
// The component: mounted once in pages/_app.js. It draws one hidden box that is filled and moved
// by the code below, so showing a tooltip never re-renders React.
// ----------------------------------------------------------------------------
export default function SiteTooltip() {
  const tipRef = useRef(null);

  useEffect(() => {
    const tip = tipRef.current;
    if (!tip) return undefined;

    // The element the tooltip belongs to, its text, whether its title is lifted off, and where the
    // pointer entered it (null for keyboard focus)
    let current = null;
    let text = '';
    let stripped = false;
    let anchorX = null;

    // Timers, and when the last tooltip went away (a neighbour then shows at once)
    let showTimer = 0;
    let watchTimer = 0;
    let lastHide = 0;

    // ------------------------------------------------------------------------
    // Puts the box next to the element: above it when there is room, otherwise below, centred on the
    // pointer (kept inside the element) or on the element, and always inside the screen
    // ------------------------------------------------------------------------
    const place = () => {
      if (!current) return;
      const rect = current.getBoundingClientRect();
      const viewWidth = document.documentElement.clientWidth;
      const viewHeight = document.documentElement.clientHeight;
      const width = tip.offsetWidth;
      const height = tip.offsetHeight;

      // Horizontal: centred on the pointer (inside the element) or on the element, kept on screen
      const centre = anchorX === null ? rect.left + rect.width / 2 : Math.min(Math.max(anchorX, rect.left), rect.right);
      const left = Math.max(edge, Math.min(centre - width / 2, viewWidth - width - edge));

      // Vertical: above, else below, else pinned inside the screen
      let top = rect.top - height - offset;
      if (top < edge) top = rect.bottom + offset;
      if (top + height > viewHeight - edge) top = Math.max(edge, viewHeight - height - edge);

      tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    };

    // ------------------------------------------------------------------------
    // While a tooltip is visible: if its element was removed or hidden, the tooltip goes; if the
    // element moved, the tooltip follows
    // ------------------------------------------------------------------------
    const watch = () => {
      if (!current || !current.isConnected) {
        end();
        return;
      }
      const rect = current.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        end();
        return;
      }
      place();
    };

    // ------------------------------------------------------------------------
    // If the page writes a new title on the element while it is hovered (a "Copy link" that turns
    // into "Copied"), the new text replaces the old one and the title is lifted off again
    // ------------------------------------------------------------------------
    const observer = new MutationObserver(() => {
      if (!current || !current.hasAttribute('title')) return;
      const next = current.getAttribute('title');
      current.removeAttribute('title');
      if (!next || !next.trim()) {
        end();
        return;
      }
      text = next;
      if (!tip.hidden) {
        tip.textContent = text;
        place();
      }
    });

    // Lifts the title off the element so the browser's own bubble never shows
    const strip = () => {
      if (!current || stripped) return;
      current.removeAttribute('title');
      observer.observe(current, { attributes: true, attributeFilter: ['title'] });
      stripped = true;
    };

    // ------------------------------------------------------------------------
    // Hides the box but keeps the element's title lifted off, so the browser's own bubble does not
    // jump in while the pointer is still on the element (after a click, a scroll or Escape)
    // ------------------------------------------------------------------------
    const hideBox = () => {
      window.clearTimeout(showTimer);
      window.clearInterval(watchTimer);
      showTimer = 0;
      watchTimer = 0;
      if (!tip.hidden) lastHide = performance.now();
      tip.removeAttribute('data-open');
      tip.hidden = true;
    };

    // ------------------------------------------------------------------------
    // Ends everything: hides the box and gives the title back (unless the page already wrote a
    // newer one)
    // ------------------------------------------------------------------------
    function end() {
      hideBox();
      observer.disconnect();
      if (current && stripped && current.isConnected && !current.hasAttribute('title')) {
        current.setAttribute('title', text);
      }
      current = null;
      stripped = false;
    }

    // ------------------------------------------------------------------------
    // Shows the box: fills it, places it, then fades it in on the next frame
    // ------------------------------------------------------------------------
    const reveal = () => {
      showTimer = 0;
      if (!current || !current.isConnected) {
        end();
        return;
      }
      tip.textContent = text;
      tip.hidden = false;
      place();
      window.requestAnimationFrame(() => {
        if (current && !tip.hidden) tip.setAttribute('data-open', 'true');
      });
      window.clearInterval(watchTimer);
      watchTimer = window.setInterval(watch, WATCH_MS);
    };

    // ------------------------------------------------------------------------
    // Starts a tooltip for an element. A pointer waits a moment first (unless another tooltip was
    // just shown); keyboard focus shows it at once.
    // ------------------------------------------------------------------------
    const begin = (element, title, x, byPointer) => {
      end();
      current = element;
      text = title;
      anchorX = x;
      if (byPointer) strip();
      const warm = performance.now() - lastHide < warmMs;
      showTimer = window.setTimeout(reveal, byPointer && !warm ? showDelayMs : 0);
    };

    // ------------------------------------------------------------------------
    // The pointer moved onto something: finds the element whose title applies (the innermost one,
    // like the browser does) and starts, keeps or ends the tooltip
    // ------------------------------------------------------------------------
    const onOver = (event) => {
      if (event.pointerType === 'touch') return;
      const hit = event.target instanceof Element ? event.target : null;
      if (!hit) return;
      const found = hit.closest('[title]');

      // Still inside the current element: only an element with its own title, deeper inside, takes over
      if (current && current.contains(hit)) {
        if (found && found !== current && current.contains(found) && found.getAttribute('title').trim()) {
          begin(found, found.getAttribute('title'), event.clientX, true);
        } else if (found === current) {
          strip();
        }
        return;
      }

      // Nothing with a title here (or an empty title, which means "no tooltip")
      const title = found ? found.getAttribute('title') : '';
      if (!found || !title || !title.trim()) {
        if (current) end();
        return;
      }

      begin(found, title, event.clientX, true);
    };

    // The pointer left the current element (moving between its own children does not count)
    const onOut = (event) => {
      if (!current || !(event.target instanceof Node) || !current.contains(event.target)) return;
      if (event.relatedTarget instanceof Node && current.contains(event.relatedTarget)) return;
      end();
    };

    // A press (click, tap, drag) hides the tooltip, like the browser's own
    const onDown = () => {
      if (current) hideBox();
    };

    // Escape hides it too
    const onKey = (event) => {
      if (event.key === 'Escape' && current) hideBox();
    };

    // Scrolling anywhere (the page, a panel, a dialog) moves elements away from it, so it hides
    const onScroll = () => {
      if (current && !tip.hidden) hideBox();
    };

    // The window changed size: the box is placed again
    const onResize = () => {
      if (!tip.hidden) place();
    };

    // Keyboard focus on an element with a title shows its tooltip (only when focus came from the keyboard)
    const onFocusIn = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      let visible = false;
      try {
        visible = target.matches(':focus-visible');
      } catch {
        visible = false;
      }
      if (!visible) return;
      const found = target.closest('[title]');
      const title = found ? found.getAttribute('title') : '';
      if (!found || !title || !title.trim()) return;
      if (found !== current) begin(found, title, null, false);
    };

    // Focus left: a tooltip that came from focus goes with it (one from the pointer stays until the pointer leaves)
    const onFocusOut = (event) => {
      if (current && !stripped && event.target instanceof Node && current.contains(event.target)) end();
    };

    // The window lost focus or the tab was hidden: no tooltip stays behind
    const onAway = () => {
      if (current) end();
    };
    const onVisibility = () => {
      if (document.hidden) onAway();
    };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onAway);

    // Stops everything and gives any lifted title back
    return () => {
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onAway);
      end();
    };
  }, []);

  // The one box. It is hidden until a tooltip is shown, and it never takes the pointer.
  return <div id="siteTooltip" className="siteTooltip" role="tooltip" ref={tipRef} hidden />;
}
