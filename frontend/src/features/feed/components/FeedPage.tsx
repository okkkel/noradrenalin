import { useCallback, useEffect, useRef, useState } from 'react';
import { feedApi } from '../api/feed';
import type { Video, CommentData } from '../../../core/types';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { ActionsSidebar } from './ActionsSidebar';
import { useTelemetry } from '../../../core/telemetry/useTelemetry';
import { useVideoPlayer } from '../../../core/utils/hooks/useVideoPlayer';
import { useComments } from '../../comments/hooks/useComments';
import { formatDuration, formatTimeAgo, formatCount } from '../../../core/utils/format';

const BASE_TIME = new Date('2026-10-14T12:00:00Z').getTime();

const MOCK_COMMENTS: CommentData[] = [
  {
    id: 'comment-1',
    author: {
      id: 'author-1',
      username: 'lena.moves',
      displayName: 'Lena Moves',
      avatarUrl: null,
      isVerified: true,
    },
    text: 'POV: your dog discovered the sprinkler system 💦🐾',
    timestamp: new Date(BASE_TIME - 1000 * 60 * 30).toISOString(),
    likesCount: 2400,
    isLiked: false,
    isAuthor: true,
    repliesCount: 42,
  },
  {
    id: 'comment-2',
    author: {
      id: 'user-2',
      username: 'sarah.chen',
      displayName: 'Sarah Chen',
      avatarUrl: null,
    },
    text: 'The jump at 0:14 got me 😭',
    timestamp: new Date(BASE_TIME - 1000 * 60 * 60 * 2).toISOString(),
    likesCount: 1234,
    isLiked: false,
    repliesCount: 12,
  },
  {
    id: 'comment-3',
    author: {
      id: 'user-3',
      username: 'marcus_t',
      displayName: 'Marcus T.',
      avatarUrl: null,
    },
    text: 'My golden retriever does this every summer. The zoomies are real! 🐕',
    timestamp: new Date(BASE_TIME - 1000 * 60 * 60 * 5).toISOString(),
    likesCount: 892,
    isLiked: true,
    repliesCount: 8,
  },
  {
    id: 'comment-4',
    author: {
      id: 'user-4',
      username: 'emily_rose',
      displayName: 'Emily Rose',
      avatarUrl: null,
    },
    text: 'Wait for the second splash... pure comedy gold 💀',
    timestamp: new Date(BASE_TIME - 1000 * 60 * 60 * 12).toISOString(),
    likesCount: 567,
    isLiked: false,
    repliesCount: 3,
  },
  {
    id: 'comment-5',
    author: {
      id: 'user-5',
      username: 'alex.fitness',
      displayName: 'Alex Fitness',
      avatarUrl: null,
    },
    text: 'Best video I\'ve seen all week. The timing is perfect.',
    timestamp: new Date(BASE_TIME - 1000 * 60 * 60 * 24).toISOString(),
    likesCount: 234,
    isLiked: false,
    repliesCount: 1,
  },
];

export function FeedPage() {
  // Video feed state
  const [videos, setVideos] = useState<Video[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Video player state
  const {
    paused,
    currentTime,
    progressPercent,
    setPaused,
    setCurrentTime,
    setDuration,
    setLoading,
    setError: setVideoError,
    reset: resetVideoPlayer,
  } = useVideoPlayer();

  // Comments state
  const {
    pinnedComment,
    regularComments,
    userComments,
    totalCount,
    addComment,
    toggleLike: toggleCommentLike,
  } = useComments({
    initialComments: MOCK_COMMENTS,
    currentUserId: 'current-user',
  });

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [likedVideos, setLikedVideos] = useState<Record<string, boolean>>({});
  const [savedVideos, setSavedVideos] = useState<Record<string, boolean>>({});
  const commentsEndRef = useRef<HTMLDivElement>(null);
  const { trackLike } = useTelemetry();

  const loadFeed = useCallback(async () => {
    try {
      const response = await feedApi.fetchBatch({ limit: 20 });
      setVideos(response.videos);
      setIndex(0);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load feed');
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadFeed);
  }, [loadFeed]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown') setIndex((value) => Math.min(value + 1, videos.length - 1));
      if (event.key === 'ArrowUp') setIndex((value) => Math.max(value - 1, 0));
      if (event.key === ' ') {
        event.preventDefault();
        setPaused((value) => !value);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [videos.length, setPaused]);

  // Reset video player when video changes
  useEffect(() => {
    const currentVideo = videos[index];
    if (currentVideo) {
      resetVideoPlayer();
      setLoading(true);
      setVideoError(false);
    }
  }, [index, videos, resetVideoPlayer, setLoading, setVideoError]);

  const video = videos[index];
  const isLiked = video ? Boolean(likedVideos[video.id]) : false;
  const isSaved = video ? Boolean(savedVideos[video.id]) : false;

  const handleLike = useCallback(() => {
    if (!video) return;
    setLikedVideos((prev) => ({ ...prev, [video.id]: !prev[video.id] }));
    trackLike(video.id);
  }, [video, trackLike]);

  const handleSave = useCallback(() => {
    if (!video) return;
    setSavedVideos((prev) => ({ ...prev, [video.id]: !prev[video.id] }));
  }, [video]);

  const handleComment = useCallback(() => {
    setCommentsOpen((prev) => !prev);
  }, []);

  const handleShare = useCallback(async () => {
    if (!video) return;
    try {
      await navigator.clipboard.writeText(video.shareUrl);
    } catch {
      // Ignore clipboard errors
    }
  }, [video]);

  const handleAddComment = useCallback(
    (text: string) => {
      if (!text.trim() || !video) return;
      addComment(text.trim());
    },
    [video, addComment]
  );

  const handleLikeComment = useCallback((commentId: string) => {
    toggleCommentLike(commentId);
  }, [toggleCommentLike]);

  // Early return for error state
  if (error) {
    return (
      <div className="flex min-h-page items-center justify-center gap-4 p-6 text-text-secondary">
        <p>{error}</p>
        <button onClick={() => void loadFeed()} type="button" className="px-4 py-2 border border-primary text-primary rounded-xl hover:bg-primary-muted transition-colors">
          Retry
        </button>
      </div>
    );
  }

  // Early return for loading/empty state
  if (!video) {
    return (
      <div className="flex min-h-page items-center justify-center gap-4 p-6 text-text-secondary">
        <p>{videos.length === 0 ? 'No ready videos yet.' : 'Loading feed…'}</p>
      </div>
    );
  }

  const totalComments = totalCount;

  return (
    <div className="relative flex h-page flex-col bg-surface overflow-hidden">
      {/* Header with Tabs */}
      <header className="flex h-14 shrink-0 items-center justify-center border-b border-border-subtle bg-surface/80 backdrop-blur-lg">
        <div className="flex items-center gap-6 px-4">
          <button
            type="button"
            className="text-body-md font-medium text-text-secondary hover:text-text-primary transition-colors"
          >
            Following
          </button>
          <div className="relative">
            <button
              type="button"
              className="text-body-md font-semibold text-primary"
            >
              For You
            </button>
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary rounded-full" />
          </div>
        </div>
      </header>

      {/* Main Feed Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 flex min-w-0 items-center justify-center p-4 overflow-hidden">
          <div className="relative flex h-full w-full max-w-video items-end gap-3">
            {/* Video Player Container */}
            <div className="relative flex-1 aspect-video flex-shrink-0 overflow-hidden rounded-xl border border-border-subtle bg-video-bg">
              <VideoPlayer
                className="w-full h-full"
                paused={paused}
                video={video}
                onTimeUpdate={setCurrentTime}
                onLoadedMetadata={setDuration}
                showLoading={true}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-gradient-video-end via-transparent to-transparent pointer-events-none" />

              {/* Bottom Overlay - Creator Info, Caption, Progress */}
              <div className="absolute bottom-0 left-0 right-0 p-4 pointer-events-none bg-gradient-to-b from-gradient-video-start to-gradient-video-end">
                <div className="flex items-center gap-2 mb-2 pointer-events-auto">
                  <strong className="text-body-md text-text-primary truncate">@{video.author.username ?? video.author.displayName}</strong>
                  <button type="button" className="px-3 py-1 text-caption-md font-semibold text-text-inverse bg-primary rounded-full hover:bg-primary-hover transition-colors">
                    Follow
                  </button>
                </div>
                <p className="text-body-sm text-text-primary/95 mb-3">{video.description ?? video.title}</p>
                <div className="flex items-center gap-2 pointer-events-auto">
                  <div className="flex-1 h-0.75 rounded-full bg-border-strong">
                    <div id="scrub-bar" className="h-full rounded-full bg-primary transition-[width] duration-100 ease-linear" style={{ width: `${progressPercent}%` }} />
                  </div>
                  <span className="text-caption-sm text-text-secondary tabular-nums w-12 text-right">{formatDuration(Math.floor(currentTime))}</span>
                </div>
              </div>

              {/* Play/Pause Toggle */}
              <button
                aria-label={paused ? 'Play video' : 'Pause video'}
                className="absolute inset-0 flex items-center justify-center text-text-primary/80 opacity-0 hover:opacity-80 transition-opacity pointer-events-auto"
                onClick={() => setPaused((value) => !value)}
                type="button"
              >
                <span className="material-symbols-outlined text-3xl">{paused ? 'play_arrow' : 'pause'}</span>
              </button>
            </div>

            {/* Action Rail */}
            <ActionsSidebar
              video={video}
              isLiked={isLiked}
              onLike={handleLike}
              isSaved={isSaved}
              onSave={handleSave}
              onComment={handleComment}
              onShare={handleShare}
              commentsCount={totalComments}
              commentsOpen={commentsOpen}
            />
          </div>
        </main>

        {/* Comments Drawer */}
        <aside
          className={`fixed right-0 top-0 bottom-14 z-50 w-comments-drawer max-w-screen-90 flex flex-col bg-surface-low border-l border-border-subtle transform transition-transform duration-fast ${
            commentsOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
          aria-label="Comments"
        >
          <div className="flex h-14 shrink-0 items-center justify-between px-4 border-b border-border-subtle" onClick={() => setCommentsOpen((prev) => !prev)}>
            <div className="flex items-center gap-2">
              <strong className="text-body-md">Comments</strong>
              <span className="text-caption-md text-text-secondary">· {totalComments.toLocaleString()}</span>
            </div>
            <button
              type="button"
              className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
              aria-label={commentsOpen ? 'Collapse comments' : 'Expand comments'}
            >
              <span className="material-symbols-outlined">{commentsOpen ? 'expand_less' : 'expand_more'}</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto custom-scroll p-4" role="list">
            {/* Pinned Author Comment */}
            {pinnedComment && (
              <article className="mb-4" data-comment-id={pinnedComment.id}>
                <div className="flex gap-3">
                  <div className="w-7 h-7 flex-shrink-0 rounded-full bg-surface-high flex items-center justify-center">
                    <span className="material-symbols-outlined text-caption-md text-text-secondary">person</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <strong className="text-body-sm">@{pinnedComment.author.username}</strong>
                      <span className="px-1.5 py-0.5 text-caption-xs font-medium text-text-inverse bg-primary rounded-full">Author</span>
                      <time className="text-caption-xs text-text-secondary">{formatTimeAgo(pinnedComment.timestamp)}</time>
                    </div>
                    <p className="text-body-sm text-text-primary/95">{pinnedComment.text}</p>
                    <div className="flex items-center gap-3 mt-2">
                      <button type="button" className="text-caption-sm text-text-secondary hover:text-text-primary">Reply</button>
                      <button
                        type="button"
                        className={`flex items-center gap-1 text-caption-sm ${pinnedComment.isLiked ? 'text-primary' : 'text-text-secondary hover:text-primary'}`}
                        onClick={() => handleLikeComment(pinnedComment.id)}
                      >
                        <span className="material-symbols-outlined" style={{ fontVariationSettings: `'FILL' ${pinnedComment.isLiked ? 1 : 0}` }}>favorite</span>
                        <span className="tabular-nums">{formatCount(pinnedComment.likesCount)}</span>
                      </button>
                      {pinnedComment.repliesCount && (
                        <button type="button" className="text-caption-sm text-text-secondary hover:text-text-primary">
                          View {pinnedComment.repliesCount} replies
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            )}

            {/* Regular Comments */}
            {regularComments.map((comment) => (
              <article key={comment.id} className="mb-4" data-comment-id={comment.id}>
                <div className="flex gap-3">
                  <div className="w-7 h-7 flex-shrink-0 rounded-full bg-surface-high flex items-center justify-center">
                    <span className="material-symbols-outlined text-caption-md text-text-secondary">person</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <strong className="text-body-sm">@{comment.author.username}</strong>
                      <time className="text-caption-xs text-text-secondary">{formatTimeAgo(comment.timestamp)}</time>
                    </div>
                    <p className="text-body-sm text-text-primary/95">{comment.text}</p>
                    <div className="flex items-center gap-3 mt-2">
                      <button type="button" className="text-caption-sm text-text-secondary hover:text-text-primary">Reply</button>
                      <button
                        type="button"
                        className={`flex items-center gap-1 text-caption-sm ${comment.isLiked ? 'text-primary' : 'text-text-secondary hover:text-primary'}`}
                        onClick={() => handleLikeComment(comment.id)}
                      >
                        <span className="material-symbols-outlined" style={{ fontVariationSettings: `'FILL' ${comment.isLiked ? 1 : 0}` }}>favorite</span>
                        <span className="tabular-nums">{formatCount(comment.likesCount)}</span>
                      </button>
                      {comment.repliesCount && (
                        <button type="button" className="text-caption-sm text-text-secondary hover:text-text-primary">
                          View {comment.repliesCount} replies
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            ))}

            {/* User Added Comments */}
            {userComments.map((comment) => (
              <article key={comment.id} className="mb-4" data-comment-id={comment.id}>
                <div className="flex gap-3">
                  <div className="w-7 h-7 flex-shrink-0 rounded-full bg-surface-high flex items-center justify-center">
                    <span className="material-symbols-outlined text-caption-md text-text-secondary">person</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <strong className="text-body-sm">@{comment.author.username}</strong>
                      <span className="px-1.5 py-0.5 text-caption-xs font-medium text-text-inverse bg-primary rounded-full">You</span>
                      <time className="text-caption-xs text-text-secondary">{formatTimeAgo(comment.timestamp)}</time>
                    </div>
                    <p className="text-body-sm text-text-primary/95">{comment.text}</p>
                    <div className="flex items-center gap-3 mt-2">
                      <button type="button" className="text-caption-sm text-text-secondary hover:text-text-primary">Reply</button>
                      <button
                        type="button"
                        className={`flex items-center gap-1 text-caption-sm ${comment.isLiked ? 'text-primary' : 'text-text-secondary hover:text-primary'}`}
                        onClick={() => handleLikeComment(comment.id)}
                      >
                        <span className="material-symbols-outlined" style={{ fontVariationSettings: `'FILL' ${comment.isLiked ? 1 : 0}` }}>favorite</span>
                        <span className="tabular-nums">{formatCount(comment.likesCount)}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            ))}

            <div ref={commentsEndRef} />
          </div>

          {/* Comment Input Form */}
          <form className="p-4 border-t border-border-subtle" onSubmit={(e) => { e.preventDefault(); }}>
            <div className="flex items-center gap-2">
              <button type="button" className="p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors" aria-label="Add emoji">
                <span className="material-symbols-outlined">emoji_emotions</span>
              </button>
              <input
                type="text"
                placeholder="Add a comment…"
                className="flex-1 px-4 py-2.5 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent placeholder:text-text-secondary"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const target = e.target as HTMLInputElement;
                    if (target.value.trim()) {
                      handleAddComment(target.value);
                      target.value = '';
                    }
                  }
                }}
              />
              <button
                type="submit"
                className="p-2 rounded-lg text-text-inverse bg-primary hover:bg-primary-hover transition-colors"
                aria-label="Post comment"
              >
                <span className="material-symbols-outlined">arrow_upward</span>
              </button>
            </div>
          </form>
        </aside>
      </div>

      {/* Feed Counter */}
      <div className="absolute bottom-20 left-4 text-caption-xs text-text-secondary pointer-events-none">
        {index + 1} / {videos.length} · {formatDuration(video.durationSeconds)}
      </div>
    </div>
  );
}