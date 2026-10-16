import { useParams } from 'react-router-dom';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { Avatar } from '../../../core/ui';
import { useProfile } from '../hooks/useProfile';
import { formatDuration } from '../../../core/utils/format';

export function ProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { currentUser } = useAuth();

  const isOwnProfile = !userId;

  const {
    profile,
    videos,
    loading,
    error,
    toggleFollow,
    isFollowing,
  } = useProfile(userId, currentUser);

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
            onClick={toggleFollow}
            className={`px-6 py-2.5 text-body-sm font-semibold rounded-xl transition-colors ${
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

      <section>
        {videos.length === 0 ? (
          <div className="flex min-h-75 items-center justify-center text-text-secondary">
            <p>{isOwnProfile ? 'No videos yet. Upload your first video!' : 'No videos available.'}</p>
          </div>
        ) : (
          <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {videos.map((video) => (
              <article key={video.id} className="group relative overflow-hidden rounded-xl border border-border-subtle bg-surface transition-all duration-fast hover:border-border-strong hover:-translate-y-0.5">
                <div className="relative aspect-card bg-surface-low overflow-hidden">
                  <VideoPlayer className="w-full h-full" paused video={video} />
                  <span className="absolute top-2 left-2 z-10 px-2 py-0.5 text-caption-xs font-medium text-text-primary bg-black/50 backdrop-blur-sm rounded-full">
                    {video.description?.match(/#\w+/)?.[0]?.slice(1) ?? 'Video'}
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
                    <span className="text-caption-xs font-medium text-primary">#{(video.description?.match(/#\w+/)?.[0]?.slice(1) ?? 'goldenpuppy').toLowerCase()}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}