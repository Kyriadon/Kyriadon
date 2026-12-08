// ============================================================================
// videoPlayer.js
// The site's own video player. It replaces the browser's native controls for every video on the
// announcements pages (the gallery of an announcement, a video inside its text, and the lock
// screen message), so all of them look and behave the same, in the style of the site.
//
// What it has:
//   - an optional thumbnail (poster) that fades away when the video starts
//   - a big play button, a spinner while the video buffers, and a replay state at the end
//   - a glass control bar: play and pause, volume (the slider opens on hover), the time, the
//     playback speed and full screen, with a progress bar you can click and drag (it shows the
//     time under the pointer and how much is loaded)
//   - controls that fade away while the video plays and come back when you move or tap
//   - the keyboard: Space or K, arrows, J and L, M, F, the number keys, Home and End
//   - one video at a time: starting a video pauses the one that was playing
//   - the volume is remembered between videos
//
// The look is the --video-* tokens (lib/siteDesign.js, videoTokens) drawn by styles/videoStyles.css;
// the keyboard steps, the hide delay and the speeds are behavior.video in the same file.
// Props: src (the video), poster (the thumbnail, optional), label (its name, for screen readers),
// className (added to the root, e.g. "annoVideo").
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { behavior } from '../lib/siteDesign';

// ----------------------------------------------------------------------------
// Settings (lib/siteDesign.js, behavior.video)
// ----------------------------------------------------------------------------
const { hideControlsMs, seekSeconds, bigSeekSeconds, volumeStep, speeds } = behavior.video;

// Where the volume is remembered
const VOLUME_KEY = 'kyriadon:videoVolume';

// Only one video plays at a time: the pause function of the video that is playing now
let pauseActive = null;

// ----------------------------------------------------------------------------
// Icons: the same 24 grid and 1.75 stroke as the rest of the site's icons
// ----------------------------------------------------------------------------
const iconBase = (size) => ({
  viewBox: '0 0 24 24',
  width: size,
  height: size,
  'aria-hidden': 'true',
  focusable: 'false',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
});

// Play: a filled triangle with softly rounded corners
function IconPlay({ size = 20 }) {
  return (
    <svg {...iconBase(size)}>
      <path d="M8.5 5.6v12.8L19 12 8.5 5.6Z" fill="currentColor" />
    </svg>
  );
}

// Pause: two filled bars
function IconPause({ size = 20 }) {
  return (
    <svg {...iconBase(size)}>
      <rect x="6.6" y="5.2" width="3.7" height="13.6" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="13.7" y="5.2" width="3.7" height="13.6" rx="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

// Replay: an arrow that goes round
function IconReplay({ size = 20 }) {
  return (
    <svg {...iconBase(size)}>
      <path d="M4.6 12a7.4 7.4 0 1 0 2.3-5.4" />
      <path d="M4.4 4.6v4.2h4.2" />
    </svg>
  );
}

// Volume: the speaker is always there; the two sound waves and the cross fade in and out by level
function IconVolume({ size = 20 }) {
  return (
    <svg {...iconBase(size)}>
      <path d="M4 9.6h2.8l4.2-3.6a.6.6 0 0 1 1 .46v11.08a.6.6 0 0 1-1 .46L6.8 14.4H4a1 1 0 0 1-1-1v-2.8a1 1 0 0 1 1-1Z" fill="currentColor" />
      <path className="vpWave" data-wave="1" d="M15.4 9.4a3.7 3.7 0 0 1 0 5.2" />
      <path className="vpWave" data-wave="2" d="M18.1 6.7a7.5 7.5 0 0 1 0 10.6" />
      <path className="vpCross" d="m16 9.6 5 4.8M21 9.6l-5 4.8" />
    </svg>
  );
}

// Full screen: corners pointing out (enter) and corners pointing in (exit)
function IconEnterFull({ size = 20 }) {
  return (
    <svg {...iconBase(size)}>
      <path d="M4 9V5.8A1.8 1.8 0 0 1 5.8 4H9M15 4h3.2A1.8 1.8 0 0 1 20 5.8V9M20 15v3.2a1.8 1.8 0 0 1-1.8 1.8H15M9 20H5.8A1.8 1.8 0 0 1 4 18.2V15" />
    </svg>
  );
}

function IconExitFull({ size = 20 }) {
  return (
    <svg {...iconBase(size)}>
      <path d="M9 4v3.2A1.8 1.8 0 0 1 7.2 9H4M20 9h-3.2A1.8 1.8 0 0 1 15 7.2V4M15 20v-3.2a1.8 1.8 0 0 1 1.8-1.8H20M4 15h3.2A1.8 1.8 0 0 1 9 16.8V20" />
    </svg>
  );
}

// Warning triangle, for a video that cannot be played
function IconProblem({ size = 28 }) {
  return (
    <svg {...iconBase(size)}>
      <path d="M12 4.5 3.5 19h17L12 4.5Z" />
      <path d="M12 10v4M12 16.8h.01" />
    </svg>
  );
}

// ----------------------------------------------------------------------------
// Two icons in one place: the first is shown until "second" is true, then it turns and fades
// out while the second turns and fades in (a smooth swap instead of a jump)
// ----------------------------------------------------------------------------
function IconSwap({ first, second, showSecond }) {
  return (
    <span className="vpSwap" data-second={showSecond ? 'true' : 'false'}>
      <span className="vpSwapFirst">{first}</span>
      <span className="vpSwapSecond">{second}</span>
    </span>
  );
}

// ----------------------------------------------------------------------------
// 83 seconds becomes 1:23, 3725 seconds becomes 1:02:05
// ----------------------------------------------------------------------------
function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

// 1 becomes "1×", 0.75 becomes "0.75×"
const rateLabel = (rate) => `${rate}×`;

// ----------------------------------------------------------------------------
// The player
// ----------------------------------------------------------------------------
export default function VideoPlayer({ src, poster = '', label = 'Video', className = '' }) {
  // The elements the code talks to directly
  const rootRef = useRef(null);
  const videoRef = useRef(null);
  const trackRef = useRef(null);
  const tipRef = useRef(null);
  const menuRef = useRef(null);
  const speedRef = useRef(null);

  // What the screen shows (these re-render the player)
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [shown, setShown] = useState(true);
  const [ratio, setRatio] = useState('');

  // What only the code needs to know (these never re-render the player)
  const hideTimer = useRef(0);
  const scrubbing = useRef(false);
  const resumeAfterScrub = useRef(false);
  const overBar = useRef(false);
  const menuOpenRef = useRef(false);
  const pointerKind = useRef('mouse');
  const pauseSelf = useRef(() => {});

  // --------------------------------------------------------------------------
  // The progress bar is drawn with two CSS variables on the root, updated without re-rendering
  // --------------------------------------------------------------------------
  const setVar = useCallback((name, value) => {
    if (rootRef.current) rootRef.current.style.setProperty(name, String(value));
  }, []);

  // How much has been played (0 to 1)
  const syncPlayed = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const total = video.duration;
    setVar('--vp-played', total > 0 && Number.isFinite(total) ? Math.min(1, video.currentTime / total) : 0);
  }, [setVar]);

  // How much is loaded after the current position (0 to 1)
  const syncLoaded = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const total = video.duration;
    if (!(total > 0) || !Number.isFinite(total)) {
      setVar('--vp-loaded', 0);
      return;
    }
    let end = 0;
    const ranges = video.buffered;
    for (let index = 0; index < ranges.length; index += 1) {
      if (ranges.start(index) <= video.currentTime + 0.25 && ranges.end(index) > end) end = ranges.end(index);
    }
    setVar('--vp-loaded', Math.min(1, end / total));
  }, [setVar]);

  // --------------------------------------------------------------------------
  // The controls fade away a moment after the last move while the video plays
  // --------------------------------------------------------------------------
  const scheduleHide = useCallback((delay) => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      const video = videoRef.current;
      if (!video || video.paused || scrubbing.current || menuOpenRef.current || overBar.current) return;
      setShown(false);
    }, delay);
  }, []);

  // Shows the controls now and starts the countdown to hide them
  const reveal = useCallback(() => {
    setShown(true);
    scheduleHide(hideControlsMs);
  }, [scheduleHide]);

  // --------------------------------------------------------------------------
  // Actions
  // --------------------------------------------------------------------------
  const play = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const attempt = video.play();
    if (attempt && typeof attempt.catch === 'function') attempt.catch(() => {});
  }, []);

  const pause = useCallback(() => {
    videoRef.current?.pause();
  }, []);

  const toggle = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) play();
    else pause();
  }, [play, pause]);

  // Jumps to a time (in seconds), kept inside the video
  const seekTo = useCallback((seconds) => {
    const video = videoRef.current;
    if (!video || !(video.duration > 0)) return;
    const target = Math.min(Math.max(0, seconds), video.duration);
    video.currentTime = target;
    setTime(target);
    syncPlayed();
  }, [syncPlayed]);

  const seekBy = useCallback((delta) => {
    const video = videoRef.current;
    if (video) seekTo(video.currentTime + delta);
  }, [seekTo]);

  const changeVolume = useCallback((delta) => {
    const video = videoRef.current;
    if (!video) return;
    const next = Math.min(1, Math.max(0, Math.round((video.volume + delta) * 100) / 100));
    video.volume = next;
    video.muted = next === 0;
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 0.5;
  }, []);

  const changeRate = useCallback((next) => {
    if (videoRef.current) videoRef.current.playbackRate = next;
  }, []);

  const toggleFullscreen = useCallback(() => {
    const root = rootRef.current;
    const video = videoRef.current;
    if (!root || !video) return;
    const open = document.fullscreenElement || document.webkitFullscreenElement;
    if (open) {
      const leave = document.exitFullscreen || document.webkitExitFullscreen;
      if (leave) Promise.resolve(leave.call(document)).catch(() => {});
      return;
    }
    if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
    else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  }, []);

  // A video that failed gets another try
  const retry = useCallback(() => {
    setFailed(false);
    setBuffering(true);
    videoRef.current?.load();
  }, []);

  // --------------------------------------------------------------------------
  // Setup: the remembered volume, whether full screen exists, and the full screen changes
  // --------------------------------------------------------------------------
  useEffect(() => {
    const video = videoRef.current;
    const root = rootRef.current;
    if (!video || !root) return undefined;

    // The volume from the last video
    try {
      const saved = JSON.parse(window.localStorage.getItem(VOLUME_KEY) || 'null');
      if (saved && typeof saved.volume === 'number') {
        video.volume = Math.min(1, Math.max(0, saved.volume));
        video.muted = Boolean(saved.muted);
      }
    } catch {
      // No storage (private mode): the video just starts at full volume
    }
    setVolume(video.volume);
    setMuted(video.muted);

    // Full screen: the player itself where the browser allows it, otherwise the video (iPhone)
    setCanFullscreen(Boolean(root.requestFullscreen || root.webkitRequestFullscreen || video.webkitEnterFullscreen));

    const onFullscreen = () => {
      const open = document.fullscreenElement || document.webkitFullscreenElement;
      setFullscreen(Boolean(open && open === root));
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('webkitfullscreenchange', onFullscreen);

    // This video can be paused by the next one that starts
    const pauseThis = () => video.pause();
    pauseSelf.current = pauseThis;

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('webkitfullscreenchange', onFullscreen);
      window.clearTimeout(hideTimer.current);
      if (pauseActive === pauseThis) pauseActive = null;
    };
  }, []);

  // --------------------------------------------------------------------------
  // While the video plays, the progress bar follows it every frame (the browser's own time
  // event is only about four times a second, which would look stepped)
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    const tick = () => {
      syncPlayed();
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing, syncPlayed]);

  // --------------------------------------------------------------------------
  // The speed menu: it closes on a click outside, and its selected speed gets the focus when it opens
  // --------------------------------------------------------------------------
  useEffect(() => {
    menuOpenRef.current = menuOpen;
    if (!menuOpen) {
      scheduleHide(hideControlsMs);
      return undefined;
    }
    window.clearTimeout(hideTimer.current);
    const frame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
    });
    const onDown = (event) => {
      if (menuRef.current?.contains(event.target) || speedRef.current?.contains(event.target)) return;
      setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [menuOpen, scheduleHide]);

  // --------------------------------------------------------------------------
  // What the video tells us
  // --------------------------------------------------------------------------
  const onLoadedMetadata = (event) => {
    const video = event.currentTarget;
    setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    if (video.videoWidth && video.videoHeight) setRatio(`${video.videoWidth} / ${video.videoHeight}`);
    setBuffering(false);
    syncLoaded();
  };

  const onDurationChange = (event) => {
    const total = event.currentTarget.duration;
    setDuration(Number.isFinite(total) ? total : 0);
  };

  const onPlay = () => {
    if (pauseActive && pauseActive !== pauseSelf.current) pauseActive();
    pauseActive = pauseSelf.current;
    setPlaying(true);
    setStarted(true);
    setEnded(false);
    reveal();
  };

  const onPause = () => {
    if (scrubbing.current) return;
    setPlaying(false);
    window.clearTimeout(hideTimer.current);
    setShown(true);
  };

  const onEnded = () => {
    setPlaying(false);
    setEnded(true);
    setShown(true);
    syncPlayed();
  };

  const onTimeUpdate = (event) => {
    setTime(event.currentTarget.currentTime);
    if (!playing) syncPlayed();
  };

  const onVolumeChange = (event) => {
    const video = event.currentTarget;
    setVolume(video.volume);
    setMuted(video.muted);
    try {
      window.localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume: video.volume, muted: video.muted }));
    } catch {
      // No storage: the volume is just not remembered
    }
  };

  const onSeeking = (event) => {
    if (!event.currentTarget.ended) setEnded(false);
  };

  const onError = () => {
    setFailed(true);
    setBuffering(false);
    setPlaying(false);
    setShown(true);
  };

  // --------------------------------------------------------------------------
  // The picture: a click plays and pauses with a mouse; on a touch screen a tap plays a paused
  // video and otherwise shows or hides the controls. A double click goes full screen.
  // --------------------------------------------------------------------------
  const onSurfaceClick = () => {
    const video = videoRef.current;
    if (!video || failed) return;
    if (pointerKind.current === 'touch') {
      if (video.paused) play();
      else if (shown) {
        window.clearTimeout(hideTimer.current);
        setShown(false);
      } else reveal();
    } else {
      toggle();
    }
    rootRef.current?.focus({ preventScroll: true });
  };

  const onSurfaceDoubleClick = () => {
    if (pointerKind.current !== 'touch' && canFullscreen && !failed) toggleFullscreen();
  };

  // --------------------------------------------------------------------------
  // The progress bar: hover shows the time under the pointer, press and drag seeks (the video is
  // paused while you drag and carries on when you let go)
  // --------------------------------------------------------------------------
  const ratioAt = (clientX) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const moveTip = (clientX) => {
    const tip = tipRef.current;
    const track = trackRef.current;
    const video = videoRef.current;
    if (!tip || !track || !video || !(video.duration > 0)) return;
    const rect = track.getBoundingClientRect();
    const x = Math.min(Math.max(0, clientX - rect.left), rect.width);
    tip.textContent = clock(ratioAt(clientX) * video.duration);
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(Math.max(x, half), Math.max(half, rect.width - half))}px`;
  };

  const onTrackDown = (event) => {
    const video = videoRef.current;
    if (!video || !(video.duration > 0)) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    scrubbing.current = true;
    resumeAfterScrub.current = !video.paused;
    if (resumeAfterScrub.current) video.pause();
    rootRef.current?.setAttribute('data-scrubbing', 'true');
    moveTip(event.clientX);
    seekTo(ratioAt(event.clientX) * video.duration);
  };

  const onTrackMove = (event) => {
    const video = videoRef.current;
    if (!video) return;
    moveTip(event.clientX);
    if (scrubbing.current) seekTo(ratioAt(event.clientX) * video.duration);
  };

  const onTrackUp = () => {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    rootRef.current?.removeAttribute('data-scrubbing');
    if (resumeAfterScrub.current) {
      resumeAfterScrub.current = false;
      play();
    }
    reveal();
  };

  // --------------------------------------------------------------------------
  // The keyboard (only while the focus is inside the player)
  // --------------------------------------------------------------------------
  const onKeyDown = (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('.vpMenu')) return;
    const onInput = target.tagName === 'INPUT';
    const onButton = target.tagName === 'BUTTON';
    const key = event.key;

    if (key === ' ' || key === 'Spacebar') {
      if (onButton || onInput) return;
      toggle();
    } else if (key === 'k' || key === 'K') {
      toggle();
    } else if (key === 'Enter') {
      if (target !== rootRef.current) return;
      toggle();
    } else if (key === 'ArrowLeft') {
      if (onInput) return;
      seekBy(-seekSeconds);
    } else if (key === 'ArrowRight') {
      if (onInput) return;
      seekBy(seekSeconds);
    } else if (key === 'j' || key === 'J') {
      seekBy(-bigSeekSeconds);
    } else if (key === 'l' || key === 'L') {
      seekBy(bigSeekSeconds);
    } else if (key === 'ArrowUp') {
      if (onInput) return;
      changeVolume(volumeStep);
    } else if (key === 'ArrowDown') {
      if (onInput) return;
      changeVolume(-volumeStep);
    } else if (key === 'm' || key === 'M') {
      toggleMute();
    } else if (key === 'f' || key === 'F') {
      if (!canFullscreen) return;
      toggleFullscreen();
    } else if (key === 'Home') {
      if (onInput) return;
      seekTo(0);
    } else if (key === 'End') {
      if (onInput) return;
      seekTo(videoRef.current?.duration || 0);
    } else if (/^[0-9]$/.test(key)) {
      if (onInput) return;
      seekTo((videoRef.current?.duration || 0) * (Number(key) / 10));
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    reveal();
  };

  // The keys of the speed menu: left and right move, Escape closes and gives the focus back
  const onMenuKeyDown = (event) => {
    const items = Array.from(menuRef.current?.querySelectorAll('[role="menuitemradio"]') || []);
    const index = items.indexOf(document.activeElement);
    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(false);
      speedRef.current?.querySelector('button')?.focus({ preventScroll: true });
      return;
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus({ preventScroll: true });
  };

  // --------------------------------------------------------------------------
  // The pointer over the player: moving shows the controls (a touch is handled by the picture itself)
  // --------------------------------------------------------------------------
  const onPointerDownRoot = (event) => {
    pointerKind.current = event.pointerType || 'mouse';
  };

  const onPointerMoveRoot = (event) => {
    if (event.pointerType !== 'touch') reveal();
  };

  const onPointerLeaveRoot = (event) => {
    if (event.pointerType !== 'touch') scheduleHide(700);
  };

  const onFocusRoot = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target === rootRef.current) return;
    let byKeyboard = false;
    try {
      byKeyboard = target.matches(':focus-visible');
    } catch {
      byKeyboard = false;
    }
    if (byKeyboard) reveal();
  };

  // --------------------------------------------------------------------------
  // What is drawn
  // --------------------------------------------------------------------------
  const state = ended ? 'ended' : playing ? 'playing' : 'paused';
  const showPoster = Boolean(poster) && !posterFailed;
  const volumeLevel = muted || volume === 0 ? 'muted' : volume < 0.5 ? 'low' : 'high';
  const progressMax = Math.max(0, Math.floor(duration));
  const playLabel = ended ? 'Replay' : playing ? 'Pause' : 'Play';
  const rootStyle = ratio ? { '--vp-ratio': ratio } : undefined;

  return (
    <div
      ref={rootRef}
      className={`vp ${className}`.trim()}
      style={rootStyle}
      role="group"
      aria-label={`${label}, video player`}
      tabIndex={0}
      data-state={state}
      data-started={started ? 'true' : 'false'}
      data-controls={shown ? 'shown' : 'hidden'}
      data-buffering={buffering && !failed ? 'true' : 'false'}
      data-error={failed ? 'true' : 'false'}
      data-fullscreen={fullscreen ? 'true' : 'false'}
      data-menu={menuOpen ? 'true' : 'false'}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDownRoot}
      onPointerMove={onPointerMoveRoot}
      onPointerLeave={onPointerLeaveRoot}
      onFocus={onFocusRoot}
    >
      {/* The video itself: no native controls, the bar below replaces them */}
      <video
        ref={videoRef}
        className="vpVideo"
        src={src}
        preload="metadata"
        playsInline
        onLoadedMetadata={onLoadedMetadata}
        onDurationChange={onDurationChange}
        onProgress={syncLoaded}
        onPlay={onPlay}
        onPlaying={() => setBuffering(false)}
        onPause={onPause}
        onEnded={onEnded}
        onWaiting={() => setBuffering(true)}
        onCanPlay={() => setBuffering(false)}
        onSeeking={onSeeking}
        onSeeked={() => setBuffering(false)}
        onTimeUpdate={onTimeUpdate}
        onVolumeChange={onVolumeChange}
        onRateChange={(event) => setRate(event.currentTarget.playbackRate)}
        onError={onError}
      />

      {/* The thumbnail: it covers the video until the first play, then fades away */}
      {showPoster && <img className="vpPoster" src={poster} alt="" draggable={false} onError={() => setPosterFailed(true)} />}

      {/* The picture takes the clicks and taps (it is not a tab stop: the bar has the real buttons) */}
      <div className="vpSurface" onClick={onSurfaceClick} onDoubleClick={onSurfaceDoubleClick} aria-hidden="true" />

      {/* The shade that keeps the bar readable, the big play button and the spinner */}
      <div className="vpShade" aria-hidden="true" />
      <div className="vpBig" aria-hidden="true">
        <IconSwap first={<IconPlay size={30} />} second={<IconReplay size={30} />} showSecond={ended} />
      </div>
      <div className="vpSpinner" aria-hidden="true" />

      {/* A video that cannot be played */}
      {failed && (
        <div className="vpError" role="alert">
          <IconProblem />
          <p className="vpErrorText">This video could not be played.</p>
          <button type="button" className="btn btnSecondary btnCompact" onClick={retry}>Try again</button>
        </div>
      )}

      {/* The control bar */}
      <div className="vpBar" onPointerEnter={() => { overBar.current = true; }} onPointerLeave={() => { overBar.current = false; scheduleHide(hideControlsMs); }}>
        {/* Progress: click or drag to seek; Left and Right (or Home and End) work on it from the keyboard */}
        <div
          ref={trackRef}
          className="vpProgress"
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={progressMax}
          aria-valuenow={Math.min(progressMax, Math.floor(time))}
          aria-valuetext={`${clock(time)} of ${clock(duration)}`}
          onPointerDown={onTrackDown}
          onPointerMove={onTrackMove}
          onPointerUp={onTrackUp}
          onPointerCancel={onTrackUp}
        >
          <div className="vpTrack">
            <div className="vpLoaded" />
            <div className="vpPlayed" />
          </div>
          <div className="vpThumb" />
          <div ref={tipRef} className="vpTip" aria-hidden="true">0:00</div>
        </div>

        <div className="vpRow">
          {/* Play, pause and replay */}
          <button type="button" className="btn btnGhost btnIcon btnCompact vpBtn" onClick={toggle} aria-label={playLabel} title={`${playLabel} (k)`}>
            <IconSwap first={<IconPlay />} second={<IconPause />} showSecond={playing} />
          </button>

          {/* Volume: the slider opens when the pointer is over this group or it has the focus */}
          <div className="vpVolume">
            <button type="button" className="btn btnGhost btnIcon btnCompact vpBtn" onClick={toggleMute} aria-label={volumeLevel === 'muted' ? 'Unmute' : 'Mute'} title={volumeLevel === 'muted' ? 'Unmute (m)' : 'Mute (m)'}>
              <span className="vpVol" data-level={volumeLevel}><IconVolume /></span>
            </button>
            <input
              type="range"
              className="vpVolumeSlider"
              min="0"
              max="1"
              step="0.01"
              value={muted ? 0 : volume}
              aria-label="Volume"
              style={{ '--vp-vol': muted ? 0 : volume }}
              onChange={(event) => {
                const video = videoRef.current;
                if (!video) return;
                const next = Number(event.target.value);
                video.volume = next;
                video.muted = next === 0;
              }}
            />
          </div>

          {/* The time */}
          <span className="vpTime">
            {clock(time)}<span className="vpTimeSep"> / </span>{duration ? clock(duration) : '--:--'}
          </span>

          <span className="vpGrow" />

          {/* Playback speed: a small row of speeds opens above the button */}
          <div className="vpSpeed" ref={speedRef}>
            <button
              type="button"
              className="btn btnGhost btnCompact vpBtn vpSpeedButton"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Playback speed, ${rateLabel(rate)}`}
              title="Playback speed"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {rateLabel(rate)}
            </button>
            <div ref={menuRef} className="vpMenu segmented" role="menu" aria-label="Playback speed" data-open={menuOpen ? 'true' : 'false'} onKeyDown={onMenuKeyDown}>
              {speeds.map((speed) => (
                <button
                  key={speed}
                  type="button"
                  role="menuitemradio"
                  aria-checked={speed === rate}
                  aria-pressed={speed === rate}
                  tabIndex={menuOpen ? 0 : -1}
                  className="segment"
                  onClick={() => {
                    changeRate(speed);
                    setMenuOpen(false);
                    speedRef.current?.querySelector('button')?.focus({ preventScroll: true });
                  }}
                >
                  {rateLabel(speed)}
                </button>
              ))}
            </div>
          </div>

          {/* Full screen */}
          {canFullscreen && (
            <button
              type="button"
              className="btn btnGhost btnIcon btnCompact vpBtn"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
              title={fullscreen ? 'Exit full screen (f)' : 'Full screen (f)'}
            >
              <IconSwap first={<IconEnterFull />} second={<IconExitFull />} showSecond={fullscreen} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
