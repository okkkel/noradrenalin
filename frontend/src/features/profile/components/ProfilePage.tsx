import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { useTranslation } from '../../../core/i18n';
import { Avatar, Button } from '../../../core/ui';
import { FollowButton } from '../../friends/components/FollowButton';
import { MessageButton } from '../../friends/components/MessageButton';
import { profileService } from '../api/profileService';
import { useProfile } from '../hooks/useProfile';
import { useVideoList, type UseVideoListReturn } from '../hooks/useVideoList';
import { EditProfileModal } from './EditProfileModal';
import { VideoGrid, VideoGridSkeleton } from './VideoGrid';

type ProfileTab = 'videos' | 'liked' | 'saved';

/** One profile stat (value above label). */
function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col">
      <strong className="text-heading-md text-text-primary">{value.toLocaleString()}</strong>
      <span className="text-caption-sm text-text-secondary">{label}</span>
    </div>
  );
}

/** Cursor-paginated grid of one liked/saved tab, including empty/error states. */
function PaginatedVideoSection({
  list,
  emptyText,
}: {
  list: UseVideoListReturn;
  emptyText: string;
}) {
  const { t } = useTranslation();

  if (list.status === 'loading' && list.videos.length === 0) {
    return <VideoGridSkeleton />;
  }

  if (list.status === 'error' && list.videos.length === 0) {
    return (
      <div className="flex min-h-75 flex-col items-center justify-center gap-4 text-text-secondary">
        <p>{list.error}</p>
        <Button variant="secondary" onClick={() => void list.retry()}>
          {t('common.try_again')}
        </Button>
      </div>
    );
  }

  if (list.videos.length === 0) {
    return (
      <div className="flex min-h-75 items-center justify-center text-text-secondary">
        <p>{emptyText}</p>
      </div>
    );
  }

  return (
    <>
      <VideoGrid videos={list.videos} />
      {list.hasMore && (
        <div className="flex justify-center mt-6">
          <button
            type="button"
            onClick={() => void list.loadMore()}
            disabled={list.status === 'loading'}
            className="px-6 py-2.5 text-body-sm font-semibold rounded-xl border border-primary text-primary hover:bg-primary-muted transition-colors disabled:opacity-60"
          >
            {list.status === 'loading' ? t('profile.action.loading_more') : t('profile.action.load_more')}
          </button>
        </div>
      )}
      {list.status === 'error' && list.videos.length > 0 && (
        <p className="mt-4 text-center text-caption-md text-error" role="alert">{list.error}</p>
      )}
    </>
  );
}

/**
 * Profile page with videos grid and liked/saved tabs (own profile only).
 *
 * Own profile: avatar click uploads a new picture, "Edit profile" opens the
 * modal, Liked/Saved render the wave-2 lists. Foreign profile: "Message"
 * (stub of the friends feature) and the shared `FollowButton`; no lists.
 */
export function ProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { currentUser, refreshCurrentUser } = useAuth();
  const { t } = useTranslation();

  const [tab, setTab] = useState<ProfileTab>('videos');
  const [editOpen, setEditOpen] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { profile, videos, loading, error, isOwnProfile, refresh, applyProfile } = useProfile(
    userId,
    currentUser
  );

  const liked = useVideoList(profileService.fetchLikedVideos);
  const saved = useVideoList(profileService.fetchSavedVideos);
  const likedStatus = liked.status;
  const loadLiked = liked.loadMore;
  const savedStatus = saved.status;
  const loadSaved = saved.loadMore;

  // Lazy-load the first page of the selected list tab.
  useEffect(() => {
    if (!isOwnProfile) return;
    if (tab === 'liked' && likedStatus === 'idle') {
      void loadLiked();
    }
    if (tab === 'saved' && savedStatus === 'idle') {
      void loadSaved();
    }
  }, [isOwnProfile, tab, likedStatus, loadLiked, savedStatus, loadSaved]);

  const tabs: Array<{ id: ProfileTab; label: string }> = isOwnProfile
    ? [
        { id: 'videos', label: t('profile.tab.videos') },
        { id: 'liked', label: t('profile.tab.liked') },
        { id: 'saved', label: t('profile.tab.saved') },
      ]
    : [{ id: 'videos', label: t('profile.tab.videos') }];
  const activeTab = tabs.some((entry) => entry.id === tab) ? tab : 'videos';

  const handleFollowSettled = (confirmed: boolean) => {
    applyProfile((previous) => {
      if (previous.isFollowing === confirmed) return previous;
      return {
        ...previous,
        isFollowing: confirmed,
        followersCount: Math.max(0, previous.followersCount + (confirmed ? 1 : -1)),
      };
    });
  };

  const handleAvatarFile = async (file: File) => {
    setAvatarUploading(true);
    setAvatarError(null);
    try {
      const updated = await profileService.uploadAvatar(file);
      applyProfile(() => updated);
      void refreshCurrentUser();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : t('profile.avatar.upload_failed'));
    } finally {
      setAvatarUploading(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex items-center gap-4 mb-8 animate-pulse" aria-hidden="true">
          <div className="w-28 h-28 md:w-32 md:h-32 rounded-full bg-surface-high" />
          <div className="flex flex-col gap-3 flex-1">
            <div className="h-5 w-48 rounded bg-surface-high" />
            <div className="h-4 w-32 rounded bg-surface-high" />
            <div className="h-4 w-64 rounded bg-surface-high" />
          </div>
        </div>
        <VideoGridSkeleton />
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 flex-col items-center justify-center gap-4 text-text-secondary">
          <p>{error}</p>
          <Button variant="secondary" onClick={() => void refresh()}>
            {t('common.try_again')}
          </Button>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>{t('profile.error.not_found')}</p>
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
      <header className="flex flex-col gap-6 mb-8 md:flex-row md:items-center md:justify-between">
        <div className="flex gap-4 md:items-center">
          <div className="relative flex-shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!isOwnProfile || avatarUploading}
              aria-label={t('profile.avatar.change')}
              className={`relative block rounded-full ${
                isOwnProfile ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary' : ''
              }`}
            >
              <Avatar
                src={profile.avatarUrl}
                name={profile.displayName}
                size="2xl"
                className="w-28 h-28 md:w-32 md:h-32 border border-border-subtle"
              />
              {isOwnProfile && (
                <span className="absolute bottom-0 right-0 p-1.5 bg-primary rounded-full text-text-inverse shadow-lg transition-colors">
                  <span className="material-symbols-outlined text-base" aria-hidden="true">
                    {avatarUploading ? 'progress_activity' : 'camera_alt'}
                  </span>
                </span>
              )}
            </button>
            {isOwnProfile && (
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                aria-label={t('profile.avatar.upload')}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void handleAvatarFile(file);
                }}
              />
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
              <Stat label={t('profile.stat.videos')} value={profile.videosCount} />
              <Stat label={t('profile.stat.followers')} value={profile.followersCount} />
              <Stat label={t('profile.stat.following')} value={profile.followingCount} />
              <Stat label={t('profile.stat.likes')} value={profile.likesCount} />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {isOwnProfile ? (
            <Button variant="secondary" onClick={() => setEditOpen(true)}>
              {t('profile.action.edit')}
            </Button>
          ) : (
            <>
              <MessageButton userId={profile.id} />
              <FollowButton
                userId={profile.id}
                initialIsFollowing={profile.isFollowing}
                onSettled={handleFollowSettled}
              />
            </>
          )}
        </div>
      </header>

      {avatarError && (
        <p className="mb-4 text-caption-md text-error" role="alert">{avatarError}</p>
      )}

      <div className="flex gap-2 mb-6" role="tablist" aria-label={t('profile.tabs.aria')}>
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={activeTab === entry.id}
            onClick={() => setTab(entry.id)}
            className={tabClass(activeTab === entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {activeTab === 'videos' && (
        <section>
          {videos.length === 0 ? (
            <div className="flex min-h-75 items-center justify-center text-text-secondary">
              <p>
                {isOwnProfile
                  ? t('profile.empty.videos.own')
                  : t('profile.empty.videos.other')}
              </p>
            </div>
          ) : (
            <VideoGrid videos={videos} />
          )}
        </section>
      )}

      {activeTab === 'liked' && (
        <section>
          <PaginatedVideoSection list={liked} emptyText={t('profile.empty.liked')} />
        </section>
      )}

      {activeTab === 'saved' && (
        <section>
          <PaginatedVideoSection list={saved} emptyText={t('profile.empty.saved')} />
        </section>
      )}

      {isOwnProfile && (
        <EditProfileModal
          open={editOpen}
          profile={profile}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            applyProfile(() => updated);
            void refreshCurrentUser();
          }}
        />
      )}
    </div>
  );
}
