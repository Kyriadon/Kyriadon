// ============================================================================
// _app.js
// Global shell: session provider, fonts, design tokens and the global stylesheet.
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { SessionProvider } from 'next-auth/react';
import { Analytics } from '@vercel/analytics/next';
import { buildCssVariables, fonts } from '../lib/siteDesign';
import { AccountProvider } from '../lib/accountClient';
import TextSelection from '../components/textSelection';
import SiteTooltip from '../components/siteTooltip';
import SiteLock from '../components/siteLock';

// Global CSS must be imported here (Next.js pages router rule)
import '../styles/homeStyles.css';

// About page styles (guides, server panel, mention chips)
import '../styles/aboutStyles.css';

// Debug logs page styles (/debug-logs)
import '../styles/debugStyles.css';

// Rules page styles (/rules)
import '../styles/rulesStyles.css';

// Punishments page styles (/rules/punishments)
import '../styles/punishmentsStyles.css';

// Account modal and staff login review styles
import '../styles/accountStyles.css';

// Experiments modal styles (flowing purple, dark purple, dark baby blue and teal surface)
import '../styles/experimentsStyles.css';

// Staff controls: menu item, opening scene and the Staff Controls modal
import '../styles/staffControlsStyles.css';

// Announcements page, cards, manager and custom markup styles
import '../styles/announcementStyles.css';

// Resources page styles (/resources)
import '../styles/resourcesStyles.css';

// Command panel of the debug logs (developers)
import '../styles/commandStyles.css';

// Staff notes board of the debug logs (sticky notes)
import '../styles/notesStyles.css';

// Profile showcase (/api/preview/profile/effects/display)
import '../styles/profileEffects.css';

// Lock screen (blurred glass and message, shown to non-staff while an admin lock is active)
import '../styles/lockStyles.css';

// Tooltips, site-wide: the look of every title="..." (the dark surface of the site in a small text box)
import '../styles/tooltipStyles.css';

// Video player, site-wide: the custom controls of every announcement video
import '../styles/videoStyles.css';

// Text selection, site-wide: the blue twin of the purple == highlight (loaded last on purpose)
import '../styles/selectionStyles.css';

// Design tokens become CSS variables once, at module load
const tokenCss = buildCssVariables();

// ----------------------------------------------------------------------------
// Page transitions: when you go to another page the old one fades out with a slight blur, and
// the new one fades in from a slight blur. The motion is in the CSS below. Going to a hash on the
// same page (or changing only the query) does not animate, and people who asked their device for
// less motion get no animation at all.
// ----------------------------------------------------------------------------
const transitionCss = `
@keyframes kyriadonPageIn {
  from { opacity: 0; filter: blur(5px); transform: translateY(6px); }
  to { opacity: 1; filter: blur(0); transform: translateY(0); }
}
.pageTransition {
  min-height: 100dvh;
  animation: kyriadonPageIn 420ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.pageTransition[data-leaving='true'] {
  opacity: 0;
  filter: blur(5px);
  transform: translateY(-4px);
  pointer-events: none;
  transition: opacity 180ms ease-in, filter 180ms ease-in, transform 180ms ease-in;
}
@media (prefers-reduced-motion: reduce) {
  .pageTransition,
  .pageTransition[data-leaving='true'] {
    animation: none;
    transition: none;
    filter: none;
    transform: none;
  }
}
`;

// The path of an address without its query and hash
const pathOf = (url) => String(url).split(/[?#]/)[0];

export default function App({ Component, pageProps: { session, ...pageProps } }) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const currentPath = useRef(pathOf(router.asPath));
  currentPath.current = pathOf(router.asPath);

  // The old page fades out while the next one loads, and the fade ends when the new page is there
  useEffect(() => {
    const start = (url, { shallow } = {}) => {
      if (!shallow && pathOf(url) !== currentPath.current) setLeaving(true);
    };
    const end = () => setLeaving(false);
    router.events.on('routeChangeStart', start);
    router.events.on('routeChangeComplete', end);
    router.events.on('routeChangeError', end);
    return () => {
      router.events.off('routeChangeStart', start);
      router.events.off('routeChangeComplete', end);
      router.events.off('routeChangeError', end);
    };
  }, [router.events]);

  return (
    // Makes the Discord session available to every page
    <SessionProvider session={session}>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#040507" />
        {/* Fonts come from the central font definition in siteDesign.js */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={fonts.googleUrl} />
        {/* Design tokens as :root variables */}
        <style id="siteTokens" dangerouslySetInnerHTML={{ __html: tokenCss }} />
        {/* The page transition (fade and slight blur) */}
        <style id="pageTransitions" dangerouslySetInnerHTML={{ __html: transitionCss }} />
      </Head>
      {/* Site-wide text selection: draws the blue pill highlight with the flowing gradient letters */}
      <TextSelection />
      {/* Site-wide tooltips: every title="..." is shown in the site's own dark text box instead of the browser's bubble */}
      <SiteTooltip />
      {/* Profile, roles and staff login state of the signed-in user */}
      <AccountProvider>
        {/* The site lock: while an admin lock is active (@lock:site, @lock:page) the page is blurred and blocked for everyone who is not staff */}
        <SiteLock>
          {/* Keyed by the page, so each page starts its fade in fresh */}
          <div key={pathOf(router.asPath)} className="pageTransition" data-leaving={leaving ? 'true' : undefined}>
            <Component {...pageProps} />
          </div>
        </SiteLock>
      </AccountProvider>
      <Analytics />
    </SessionProvider>
  );
}
