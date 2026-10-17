import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { useTranslation } from '../../../core/i18n';
import { Avatar, Button, Icon, ImageCropModal, Tabs, useToast } from '../../../core/ui';
import type { FollowResponse, FollowStatus } from '../../friends/api/friends';
import { FollowButton } from '../../friends/components/FollowButton';
import { MessageButton } from '../../friends/components/MessageButton';
import { profileService } from '../api/profileService';
import { useMediaUpload } from '../hooks/useMediaUpload';
import { useProfile } from '../hooks/useProfile';
import { useVideoList, type UseVideoListReturn } from '../hooks/useVideoList';
import { mediaErrorMessage } from '../utils/mediaUpload';
import { EditProfileModal } from './EditProfileModal';
import { VideoGrid, VideoGridSkeleton } from './VideoGrid';

type ProfileTab = 'videos' | 'liked' | 'saved';

/** One profile stat: value and label on a shared baseline (`.profile-stat*`). */
function Stat({ label, value }: { label: string; value: number }) {
  return (
    <span className="profile-stat">
      <strong className="profile-stat__value">{value.toLocaleString()}</strong>
      <span className="profile-stat__label">{label}</span>
    </span>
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
      <div className="empty-state">
        <p>{list.error}</p>
        <Button variant="secondary" onClick={() => void list.retry()}>
          {t('common.try_again')}
        </Button>
      </div>
    );
  }

  if (list.videos.length === 0) {
    return (
      <div className="empty-state">
        <p>{emptyText}</p>
      </div>
    );
  }

  return (
    <>
      <VideoGrid videos={list.videos} />
      {list.hasMore && (
        <div className="flex justify-center mt-6">
          <Button
            variant="outline"
            disabled={list.status === 'loading'}
            onClick={() => void list.loadMore()}
          >
            {list.status === 'loading'
              ? t('profile.action.loading_more')
              : t('profile.action.load_more')}
          </Button>
        </div>
      )}
      {list.status === 'error' && list.videos.length > 0 && (
        <p className="mt-4 text-center text-caption-md text-error" role="alert">{list.error}</p>
      )}
    </>
  );
}

/**
 * Profile page in the TikTok/Instagram style: cover (custom banner or themed
 * gradient), avatar overlapping into it, name/@handle/bio/stats block,
 * actions on the right, underline tabs and a 9:16 video grid.
 *
 * Own profile (reached via `/profile` **or** `/profile/{ownId}`): avatar and
 * banner go through the shared crop dialog and the compressed upload pipeline
 * (`useMediaUpload`), "Edit profile" opens the modal, the share icon copies the
 * profile link, Liked/Saved render the wave-2 lists. Foreign profile:
 * "Message" (friends feature) and the shared `FollowButton` with all
 * private-account states; a locked account (`canViewContent === false`) swaps
 * the grid for the `.lock-state` panel instead of showing an empty list.
 */
export function ProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { currentUser, refreshCurrentUser } = useAuth();
  const { t } = useTranslation();

  const [tab, setTab] = useState<ProfileTab>('videos');
  const [editOpen, setEditOpen] = useState(false);
  const [bannerRemoving, setBannerRemoving] = useState(false);
  const [bannerRemoveError, setBannerRemoveError] = useState<unknown>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const { profile, videos, loading, error, isOwnProfile, refresh, applyProfile } = useProfile(
    userId,
    currentUser
  );

  // After every upload: update the page immediately and refresh the auth
  // chip/sidebar so the new image shows up app-wide without a reload.
  const avatarUpload = useMediaUpload('avatar', (updated) => {
    applyProfile(() => updated);
    void refreshCurrentUser();
  });
  const bannerUpload = useMediaUpload('banner', (updated) => {
    applyProfile(() => updated);
    void refreshCurrentUser();
  });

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

  const handleFollowSettled = (status: FollowStatus, response: FollowResponse) => {
    applyProfile((previous) => ({
      ...previous,
      followStatus: status,
      isFollowing: response.isFollowing,
      followersCount: response.followersCount,
    }));
  };

  const handleBannerRemove = async () => {
    setBannerRemoving(true);
    setBannerRemoveError(null);
    try {
      const updated = await profileService.clearBanner();
      applyProfile(() => updated);
      void refreshCurrentUser();
    } catch (err) {
      setBannerRemoveError(err);
    } finally {
      setBannerRemoving(false);
    }
  };

  const handleShareProfile = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/profile`);
      toast.success(t('share.copied'));
    } catch {
      toast.error(t('share.error.copy'));
    }
  };

  const avatarErrorText = mediaErrorMessage(avatarUpload.error, t);
  const bannerErrorText = mediaErrorMessage(bannerUpload.error ?? bannerRemoveError, t);

  if (loading) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-6 md:py-8">
        <div aria-hidden="true">
          <div className="skeleton h-40 md:h-56 rounded-xl" />
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-5 -mt-12">
            <div className="skeleton skeleton--circle w-24 h-24 self-start" />
            <div className="flex flex-col gap-3 flex-1 md:pt-14">
              <div className="skeleton skeleton--text w-48" />
              <div className="skeleton skeleton--text w-32" />
              <div className="skeleton skeleton--text w-64 max-w-full" />
            </div>
          </div>
        </div>
        <div className="mt-8">
          <VideoGridSkeleton />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="empty-state">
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
        <div className="empty-state">
          <p>{t('profile.error.not_found')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-page mx-auto px-4 md:px-10 py-6 md:py-8">
      <header className="mb-6">
        {/* Cover: custom banner when uploaded, themed gradient as fallback.
            The own profile gets hover/focus actions on the plane. */}
        <div className="profile-cover profile-cover--lg profile-cover--accent">
          {profile.bannerUrl && (
            <img className="profile-cover__img" src={profile.bannerUrl} alt="" />
          )}
          {isOwnProfile && (
            <div className="profile-cover__actions">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Icon name="wallpaper" size={18} />}
                disabled={bannerUpload.busy || bannerRemoving}
                onClick={() => bannerInputRef.current?.click()}
              >
                {profile.bannerUrl ? t('profile.banner.change') : t('profile.banner.upload')}
              </Button>
              {profile.bannerUrl && (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Icon name="delete" size={18} />}
                  disabled={bannerUpload.busy || bannerRemoving}
                  onClick={() => void handleBannerRemove()}
                >
                  {t('profile.banner.remove')}
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between md:gap-8">
          <div className="flex min-w-0 flex-col gap-4 md:flex-row md:items-start md:gap-5">
            {isOwnProfile ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarUpload.busy}
                aria-label={t('profile.avatar.change')}
                className="profile-avatar self-start"
              >
                <Avatar src={profile.avatarUrl} name={profile.displayName} size="2xl" />
                <span className="profile-avatar__action" aria-hidden="true">
                  <Icon name={avatarUpload.busy ? 'progress_activity' : 'photo_camera'} />
                </span>
              </button>
            ) : (
              <span className="profile-avatar self-start">
                <Avatar src={profile.avatarUrl} name={profile.displayName} size="2xl" />
              </span>
            )}

            <div className="min-w-0 md:pt-1">
              <h1 className="text-display-md text-text-primary">{profile.displayName}</h1>
              {profile.username && (
                <p className="text-body-sm text-text-secondary mt-0.5">@{profile.username}</p>
              )}
              {profile.bio && (
                <p className="text-body-md text-text-primary mt-2 max-w-2xl">{profile.bio}</p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5">
                <Stat label={t('profile.stat.videos')} value={profile.videosCount} />
                <Stat label={t('profile.stat.followers')} value={profile.followersCount} />
                <Stat label={t('profile.stat.following')} value={profile.followingCount} />
                <Stat label={t('profile.stat.likes')} value={profile.likesCount} />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 md:pt-1">
            {isOwnProfile ? (
              <>
                <Button
                  variant="secondary"
                  leftIcon={<Icon name="edit" size={18} />}
                  onClick={() => setEditOpen(true)}
                >
                  {t('profile.action.edit')}
                </Button>
                <button
                  type="button"
                  aria-label={t('profile.action.share')}
                  className="icon-btn icon-btn--bordered icon-btn--md"
                  onClick={() => void handleShareProfile()}
                >
                  <Icon name="ios_share" />
                </button>
              </>
            ) : (
              <>
                <MessageButton userId={profile.id} />
                <FollowButton
                  userId={profile.id}
                  displayName={profile.displayName}
                  initialStatus={profile.followStatus}
                  onSettled={handleFollowSettled}
                />
              </>
            )}
          </div>
        </div>

        {isOwnProfile && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              aria-label={t('profile.avatar.upload')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) avatarUpload.request(file);
              }}
            />
            <input
              ref={bannerInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              aria-label={t('profile.banner.upload')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) bannerUpload.request(file);
              }}
            />
          </>
        )}
      </header>

      {avatarErrorText && (
        <p className="mb-4 text-caption-md text-error" role="alert">
          {avatarErrorText}
        </p>
      )}
      {bannerErrorText && (
        <p className="mb-4 text-caption-md text-error" role="alert">
          {bannerErrorText}
        </p>
      )}

      <Tabs
        items={tabs}
        value={activeTab}
        onChange={(id) => setTab(id as ProfileTab)}
        variant="underline"
        ariaLabel={t('profile.tabs.aria')}
        className="mb-6"
      />

      {activeTab === 'videos' && (
        <section>
          {!profile.canViewContent ? (
            <div className="lock-state">
              <span className="lock-state__icon">
                <Icon name="lock" size={28} ariaLabel={t('profile.private.title')} />
              </span>
              <p className="lock-state__title">{t('profile.private.title')}</p>
              <p className="lock-state__hint">
                {profile.followStatus === 'requested'
                  ? t('profile.private.requested')
                  : t('profile.private.hint')}
              </p>
            </div>
          ) : videos.length === 0 ? (
            <div className="empty-state">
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

      {isOwnProfile && (
        <>
          <ImageCropModal
            open={avatarUpload.pendingFile !== null}
            file={avatarUpload.pendingFile}
            aspect={1}
            circleGuide
            title={t('profile.avatar.crop.title')}
            zoomLabel={t('profile.media.crop.zoom')}
            hint={t('profile.media.crop.hint')}
            loadingLabel={t('common.loading')}
            errorLabel={t('profile.media.error.decode')}
            confirmLabel={t('profile.media.crop.confirm')}
            cancelLabel={t('common.cancel')}
            onCancel={avatarUpload.cancel}
            onConfirm={(rect) => void avatarUpload.confirm(rect)}
          />
          <ImageCropModal
            open={bannerUpload.pendingFile !== null}
            file={bannerUpload.pendingFile}
            aspect={3}
            title={t('profile.banner.crop.title')}
            zoomLabel={t('profile.media.crop.zoom')}
            hint={t('profile.media.crop.hint')}
            loadingLabel={t('common.loading')}
            errorLabel={t('profile.media.error.decode')}
            confirmLabel={t('profile.media.crop.confirm')}
            cancelLabel={t('common.cancel')}
            onCancel={bannerUpload.cancel}
            onConfirm={(rect) => void bannerUpload.confirm(rect)}
          />
        </>
      )}
    </div>
  );
}
