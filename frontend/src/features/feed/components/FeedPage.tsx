import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FeedProvider } from '../state/FeedContext';
import { useFeed } from '../hooks/useFeed';
import type { FeedMode } from '../api/feed';
import { FEED_PREFETCH_THRESHOLD } from '../../../constants/feed';
import { useTranslation } from '../../../core/i18n';
import { useTelemetry } from '../../../core/telemetry/useTelemetry';
import { formatDuration } from '../../../core/utils/format';
import { CommentsDrawer } from '../../comments/components/CommentsDrawer';
import { usePlaybackSettings } from '../hooks/usePlaybackSettings';
import { FeedVideoItem } from './FeedVideoItem';

/**
 * Route entry for `/for-you` and `/following`.
 *
 * The feed provider is keyed by mode so switching tabs remounts the feed with
 * a fresh cursor/state, and the ranking mode is passed down to the API.
 */
export function FeedPage() {
  const location = useLocation();
  const mode: FeedMode = location.pathname === '/following' ? 'following' : 'foryou';

  return (
    <FeedProvider key={mode}>
      <FeedScreen mode={mode} />
    </FeedProvider>
  );
}

/** Skeleton shown while the first feed page loads (no full-screen spinner). */
function FeedSkeleton() {
  return (
    <div className="flex h-page items-center justify-center p-6">
      <div className="w-full max-w-video animate-pulse space-y-3">
        <div className="aspect-video rounded-lg border border-hairline bg-surface-raised" />
        <div className="h-3 w-2/3 rounded-full bg-surface-raised" />
        <div className="h-3 w-1/3 rounded-full bg-surface-raised" />
      </div>
    </div>
  );
}

/**
 * True when the primary pointer is a fine pointer (mouse/trackpad). Matches
 * the `(hover: hover) and (pointer: fine)` media query; jsdom and touch-only
 * browsers resolve to `false` (the snapped item streams).
 */
function useFinePointer(): boolean {
  const [fine, setFine] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setFine(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  return fine;
}

/** True when the user asked the OS for reduced motion. */
function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** True for elements that handle their own keyboard activation (space). */
function isSelfActivatingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'BUTTON' ||
    target.tagName === 'A' ||
    target.getAttribute('role') === 'slider'
  );
}

/** Smallest wheel delta (px) that counts as one "next/previous" impulse. */
const WHEEL_STEP_THRESHOLD = 50;
/** Ignore wheel impulses while the previous snap is still animating. */
const WHEEL_STEP_COOLDOWN_MS = 450;

/**
 * Vertical snap feed: one video per visible viewport, no inner scrolling.
 *
 * Scrolling is the source of truth for `currentIndex` (scroll listener settles
 * on the snapped item, programmatic scroll follows keyboard/wheel steps).
 * Only the engaged item may stream: on fine pointers that is the hovered /
 * keyboard-engaged item, on touch devices the snapped one; every other item
 * shows its poster (see `FeedVideoItem`).
 */
function FeedScreen({ mode }: { mode: FeedMode }) {
  const { t } = useTranslation();
  const {
    videos,
    currentIndex,
    isLoading,
    isFetchingMore,
    error,
    hasMore,
    loadMore,
    goToNext,
    goToPrevious,
    refresh,
    setCurrentIndex,
  } = useFeed(mode);
  const { settings: playback, loaded: playbackLoaded } = usePlaybackSettings();
  const { trackView } = useTelemetry();
  const finePointer = useFinePointer();

  const [comments, setComments] = useState<{ videoId: string; count: number } | null>(null);
  const [muted, setMuted] = useState(playback.autoplayMuted);
  const [feedHovered, setFeedHovered] = useState(false);
  const [keyboardEngaged, setKeyboardEngaged] = useState(false);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const togglesRef = useRef(new Map<number, () => void>());
  const muteTouchedRef = useRef(false);
  const scrollFrameRef = useRef<number | null>(null);
  const wheelAccRef = useRef(0);
  const wheelLastStepRef = useRef(0);
  const nextRef = useRef(goToNext);
  const previousRef = useRef(goToPrevious);

  const video = videos[currentIndex] ?? null;
  const videoId = video?.id ?? null;

  // Keep the once-registered wheel listener pointed at the current callbacks.
  useEffect(() => {
    nextRef.current = goToNext;
  }, [goToNext]);
  useEffect(() => {
    previousRef.current = goToPrevious;
  }, [goToPrevious]);

  // "Start muted" from the settings, until the user touches the mute toggle.
  useEffect(() => {
    if (!muteTouchedRef.current) {
      setMuted(playback.autoplayMuted);
    }
  }, [playback.autoplayMuted]);

  // Telemetry + stale UI reset when the snapped video changes. Deferred to a
  // microtask so the synchronous resets do not run inside the effect body.
  useEffect(() => {
    if (!videoId) return;
    void Promise.resolve().then(() => {
      setComments(null);
      setPinnedIndex(null);
    });
    trackView(videoId);
  }, [videoId, trackView]);

  /** Settles `currentIndex` on the snapped item after scroll gestures. */
  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element || element.clientHeight <= 0 || videos.length === 0) return;
    const ratio = element.scrollTop / element.clientHeight;
    const nearest = Math.round(ratio);
    // Mid-gesture positions are fractional; wait for the snap to settle.
    if (Math.abs(ratio - nearest) > 0.01) return;
    const clamped = Math.max(0, Math.min(nearest, videos.length - 1));
    setCurrentIndex(clamped);
  }, [videos.length, setCurrentIndex]);

  const handleScrollEvent = useCallback(() => {
    if (scrollFrameRef.current !== null) return;
    if (typeof requestAnimationFrame !== 'function') {
      handleScroll();
      return;
    }
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      handleScroll();
    });
  }, [handleScroll]);

  useEffect(
    () => () => {
      if (scrollFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrollFrameRef.current);
      }
    },
    [],
  );

  // `scrollend` (where supported) settles on the nearest item even when the
  // browser's snap animation ends a few pixels off the exact position.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const settleNearest = () => {
      if (element.clientHeight <= 0 || videos.length === 0) return;
      const nearest = Math.round(element.scrollTop / element.clientHeight);
      setCurrentIndex(Math.max(0, Math.min(nearest, videos.length - 1)));
    };
    element.addEventListener('scrollend', settleNearest);
    return () => element.removeEventListener('scrollend', settleNearest);
  }, [videos.length, setCurrentIndex]);

  // Keyboard navigation and programmatic scrolling set `currentIndex`; bring
  // the scroller to the matching snap position (no-op while the user scrolls).
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || element.clientHeight <= 0) return;
    const target = currentIndex * element.clientHeight;
    if (Math.abs(element.scrollTop - target) <= 1) return;
    if (typeof element.scrollTo === 'function') {
      element.scrollTo({ top: target, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } else {
      element.scrollTop = target;
    }
  }, [currentIndex, videos.length]);

  // Prefetch more videos before the user reaches the end of the loaded list
  // (replaces the former sentinel: index-based, works with snapping).
  useEffect(() => {
    if (!hasMore || isFetchingMore) return;
    if (videos.length - (currentIndex + 1) <= FEED_PREFETCH_THRESHOLD) {
      void loadMore();
    }
  }, [hasMore, isFetchingMore, videos.length, currentIndex, loadMore]);

  // One wheel impulse = one video. Registered natively (non-passive) so the
  // default scroll can be replaced by a snap step.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return; // keep browser zoom
      const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      if (Math.abs(delta) < 1) return;
      event.preventDefault();

      const now = Date.now();
      if (now - wheelLastStepRef.current < WHEEL_STEP_COOLDOWN_MS) {
        wheelAccRef.current = 0;
        return;
      }
      if (wheelAccRef.current !== 0 && Math.sign(wheelAccRef.current) !== Math.sign(delta)) {
        wheelAccRef.current = 0;
      }
      wheelAccRef.current += delta;
      if (Math.abs(wheelAccRef.current) < WHEEL_STEP_THRESHOLD) return;

      wheelAccRef.current = 0;
      wheelLastStepRef.current = now;
      if (delta > 0) {
        nextRef.current();
      } else {
        previousRef.current();
      }
    };

    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, []);

  // Keyboard navigation: arrows / PageUp / PageDown / J / K step through the
  // feed, space toggles playback. Text inputs and sliders keep their keys.
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      switch (event.key) {
        case 'ArrowDown':
        case 'PageDown':
        case 'j':
          event.preventDefault();
          setKeyboardEngaged(true);
          goToNext();
          break;
        case 'ArrowUp':
        case 'PageUp':
        case 'k':
          event.preventDefault();
          setKeyboardEngaged(true);
          goToPrevious();
          break;
        case ' ':
          // Focused buttons/links/sliders activate themselves on space.
          if (isSelfActivatingTarget(target)) {
            return;
          }
          event.preventDefault();
          setKeyboardEngaged(true);
          togglesRef.current.get(currentIndex)?.();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [goToNext, goToPrevious, currentIndex]);

  /**
   * The only item allowed to stream. Fine pointers need an engaged item
   * (hover or keyboard). Touch/coarse pointers stream the snapped item.
   */
  const activeIndex = useMemo(() => {
    if (videos.length === 0) return null;
    if (pinnedIndex !== null && pinnedIndex < videos.length) return pinnedIndex;
    if (finePointer) {
      return feedHovered || keyboardEngaged ? currentIndex : null;
    }
    return currentIndex;
  }, [videos.length, pinnedIndex, finePointer, feedHovered, keyboardEngaged, currentIndex]);

  const handleToggleMute = useCallback(() => {
    muteTouchedRef.current = true;
    setMuted((value) => !value);
  }, []);

  const handlePlaybackIntent = useCallback((index: number, paused: boolean) => {
    // An explicit play keeps the stream pinned; pausing releases it.
    setPinnedIndex(paused ? null : index);
  }, []);

  const registerToggle = useCallback((index: number, toggle: (() => void) | null) => {
    if (toggle) {
      togglesRef.current.set(index, toggle);
    } else {
      togglesRef.current.delete(index);
    }
  }, []);

  const handleOpenComments = useCallback((commentsVideoId: string, commentCount: number) => {
    setComments((prev) =>
      prev?.videoId === commentsVideoId ? null : { videoId: commentsVideoId, count: commentCount },
    );
  }, []);

  if (error) {
    return (
      <div className="flex min-h-page items-center justify-center gap-4 p-6 text-text-secondary">
        <p>{error}</p>
        <button
          onClick={() => void refresh()}
          type="button"
          className="px-4 py-2 border border-primary text-primary rounded-lg hover:bg-primary-muted transition-colors"
        >
          {t('feed.retry')}
        </button>
      </div>
    );
  }

  if (!video) {
    if (isLoading) {
      return <FeedSkeleton />;
    }
    const message = mode === 'following' ? t('feed.empty.following') : t('feed.empty.ready');
    return (
      <div className="flex min-h-page items-center justify-center gap-4 p-6 text-text-secondary">
        <p>{message}</p>
      </div>
    );
  }

  return (
    <div className="feed-root">
      <div className="flex h-full min-h-0">
        {/* Snap scroller: one full-viewport item per video */}
        <div
          aria-label={t('feed.a11y.feed')}
          className="feed-scroll no-scrollbar flex-1 min-w-0"
          data-purpose="feed-scroll"
          onMouseEnter={() => setFeedHovered(true)}
          onMouseLeave={() => setFeedHovered(false)}
          onScroll={handleScrollEvent}
          ref={scrollRef}
          role="feed"
        >
          {videos.map((item, index) => (
            <FeedVideoItem
              key={item.id}
              active={activeIndex === index}
              autoplay={playback.autoplay}
              index={index}
              isCurrent={index === currentIndex}
              loop={playback.loop}
              muted={muted}
              settingsLoaded={playbackLoaded}
              video={item}
              onOpenComments={handleOpenComments}
              onPlaybackIntent={handlePlaybackIntent}
              onToggleMute={handleToggleMute}
              registerToggle={registerToggle}
            />
          ))}
        </div>

        {/* Comments Drawer (shared, bound to the item that opened it) */}
        <CommentsDrawer
          videoId={comments?.videoId ?? video.id}
          open={comments !== null}
          onClose={() => setComments(null)}
          commentCount={comments?.count ?? 0}
        />
      </div>

      {/* Feed Counter */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 text-caption-xs text-text-secondary">
        {currentIndex + 1} / {videos.length} · {formatDuration(video.durationSeconds)}
        {isFetchingMore && ` · ${t('feed.loading_more')}`}
      </div>
    </div>
  );
}
