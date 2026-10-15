import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { Avatar } from '../../../core/ui';
import { FollowButton } from '../../friends/components/FollowButton';
import { useProfile } from '../hooks/useProfile';
import { formatDuration } from '../../../core/utils/format';

type ProfileTab = 'videos' | 'following';

/**
 * Profile page with videos grid and following list tabs. The follow button
 * uses the optimistic follow API from `useProfile`; cards open `/video/:id`.
 */
export function ProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { currentUser } = useAuth();

  const isOwnProfile = !userId;
  const [tab, setTab] = useState<ProfileTab>('videos');

  const {
    profile,
    videos,
    loading,
    error,
    toggleFollow,
    isFollowing,
    isFollowPending,
    following,
    hasMoreFollowing,
    isLoadingFollowing,
    loadFollowing,
  } = useProfile(userId, currentUser);

  // Lazy-load the first page of the following list when the tab is opened.
  useEffect(() => {
    if (tab === 'following' && following.length === 0) {
      void loadFollowing();
    }
  }, [tab, following.length, loadFollowing]);

  if (loading) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>Loading profile...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>Profile not found</p>
        </div>
      </div>
    );
  }

  const tabClass = (active: boolean) =>
    `px-4 py-2 text-body-sm rounded-xl border transition-colors ${
      active
        ? 'bg-primary text-text-inverse border-primary font-semibold'
        : 'bg-surface-high text-text-secondary border-border-default hover:border-border-strong hover:text-text-primary'
    }`;

  return (
    <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <header className="flex gap-6 mb-8 md:flex-row md:items-center md:justify-between">
        <div className="flex gap-4 md:flex-row md:items-center">
          <div className="relative flex-shrink-0">
            <Avatar
              src={profile.avatarUrl}
              name={profile.displayName}
              size="2xl"
              className="w-28 h-28 md:w-32 md:h-32 border border-border-subtle"
            />
            {isOwnProfile && (
              <button className="absolute bottom-0 right-0 p-1.5 bg-primary rounded-full text-text-inverse shadow-lg hover:bg-primary-hover transition-colors" aria-label="Edit avatar">
                <span className="material-symbols-outlined text-base">camera_alt</span>
              </button>
            )}
          </div>
          <div className="flex flex-col">
            <div className="flex items-baseline gap-3 flex-wrap">
              <h1 className="text-display-md text-text-primary font-normal">{profile.displayName}</h1>
              {profile.username && (
                <span className="text-body-md text-text-secondary">@{profile.username}</span>
              )}
            </div>
            {profile.bio && (
              <p className="text-body-md text-text-primary mt-2 max-w-2xl">{profile.bio}</p>
            )}
            <div className="flex gap-6 mt-4">
              <div className="flex flex-col">
                <strong className="text-heading-md text-text-primary">{profile.videosCount}</strong>
                <span className="text-caption-sm text-text-secondary">Videos</span>
              </div>
              <div className="flex flex-col">
                <strong className="text-heading-md text-text-primary">{profile.followersCount.toLocaleString()}</strong>
                <span className="text-caption-sm text-text-secondary">Followers</span>
              </div>
              <div className="flex flex-col">
                <strong className="text-heading-md text-text-primary">{profile.followingCount.toLocaleString()}</strong>
                <span className="text-caption-sm text-text-secondary">Following</span>
              </div>
            </div>
          </div>
        </div>
        {!isOwnProfile && (
          <button
            onClick={() => void toggleFollow()}
            disabled={isFollowPending}
            className={`px-6 py-2.5 text-body-sm font-semibold rounded-xl transition-colors disabled:opacity-60 ${
              isFollowing
                ? 'bg-surface-high text-text-primary border border-border-default hover:bg-surface-active'
                : 'bg-primary text-text-inverse hover:bg-primary-hover'
            }`}
            type="button"
          >
            {isFollowing ? 'Following' : 'Follow'}
          </button>
        )}
      </header>

      <div className="flex gap-2 mb-6" role="tablist" aria-label="Profile sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'videos'}
          onClick={() => setTab('videos')}
          className={tabClass(tab === 'videos')}
        >
          Videos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'following'}
          onClick={() => setTab('following')}
          className={tabClass(tab === 'following')}
        >
          Following · {profile.followingCount}
        </button>
      </div>

      {tab === 'videos' && (
        <section>
          {videos.length === 0 ? (
            <div className="flex min-h-75 items-center justify-center text-text-secondary">
              <p>{isOwnProfile ? 'No videos yet. Upload your first video!' : 'No videos available.'}</p>
            </div>
          ) : (
            <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {videos.map((video) => (
                <Link
                  key={video.id}
                  to={`/video/${video.id}`}
                  className="group relative overflow-hidden rounded-xl border border-border-subtle bg-surface transition-all duration-fast hover:border-border-strong hover:-translate-y-0.5"
                >
                  <article>
                    <div className="relative aspect-card bg-surface-low overflow-hidden">
                      <VideoPlayer className="w-full h-full" paused video={video} />
                      <span className="absolute top-2 left-2 z-10 px-2 py-0.5 text-caption-xs font-medium text-text-primary bg-black/50 backdrop-blur-sm rounded-full">
                        {video.tags[0] ? `#${video.tags[0]}` : 'Video'}
                      </span>
                      <span className="absolute bottom-2 right-2 px-1.5 py-0.5 text-caption-xs font-medium text-text-primary bg-black/60 rounded">
                        {formatDuration(video.durationSeconds)}
                      </span>
                      <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                        <span className="material-symbols-outlined text-4xl text-text-primary drop-shadow-lg">play_circle</span>
                      </div>
                    </div>
                    <div className="p-3 gap-1">
                      <strong className="block truncate text-body-sm text-text-primary font-medium">{video.title}</strong>
                      <span className="block truncate text-caption-sm text-text-secondary">@{video.author.username ?? video.author.displayName.toLowerCase().replace(/\s+/g, '.')}</span>
                      <div className="flex items-center justify-between mt-2 pt-2 border-t border-border-subtle">
                        <span className="flex items-center gap-1 text-caption-xs text-text-secondary">
                          <span className="material-symbols-outlined text-base">play_arrow</span>
                          {video.viewsCount?.toLocaleString() ?? 0}
                        </span>
                        <span className="text-caption-xs font-medium text-primary">#{video.tags[0] ?? 'video'}</span>
                      </div>
                    </div>
                  </article>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'following' && (
        <section>
          {isLoadingFollowing && following.length === 0 ? (
            <div className="flex min-h-75 items-center justify-center text-text-secondary">
              <p>Loading following list...</p>
            </div>
          ) : following.length === 0 ? (
            <div className="flex min-h-75 items-center justify-center text-text-secondary">
              <p>{isOwnProfile ? 'You are not following anyone yet.' : 'Not following anyone yet.'}</p>
            </div>
          ) : (
            <>
              <ul className="flex flex-col gap-2">
                {following.map((user) => (
                  <li
                    key={user.id}
                    className="flex items-center gap-3 rounded-xl border border-border-subtle bg-surface p-3 transition-colors hover:border-border-strong"
                  >
                    <Link to={`/profile/${user.id}`} className="flex items-center gap-3 flex-1 min-w-0">
                      <Avatar src={user.avatarUrl} name={user.displayName} size="md" />
                      <span className="flex flex-col min-w-0">
                        <strong className="text-body-sm text-text-primary truncate">{user.displayName}</strong>
                        {user.username && (
                          <small className="text-caption-sm text-text-secondary truncate">@{user.username}</small>
                        )}
                      </span>
                    </Link>
                    <FollowButton
                      userId={user.id}
                      initialIsFollowing={user.isFollowing ?? true}
                      size="sm"
                    />
                  </li>
                ))}
              </ul>
              {hasMoreFollowing && (
                <div className="flex justify-center mt-6">
                  <button
                    type="button"
                    onClick={() => void loadFollowing()}
                    disabled={isLoadingFollowing}
                    className="px-6 py-2.5 text-body-sm font-semibold rounded-xl border border-primary text-primary hover:bg-primary-muted transition-colors disabled:opacity-60"
                  >
                    {isLoadingFollowing ? 'Loading…' : 'Load more'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
