import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from '../../../core/i18n';
import { Avatar, Button, ImageCropModal, Input, Modal, Textarea } from '../../../core/ui';
import {
  profileService,
  type ProfileData,
  type UpdateProfilePatch,
} from '../api/profileService';
import { useMediaUpload } from '../hooks/useMediaUpload';
import { mediaErrorMessage } from '../utils/mediaUpload';

/** Mirrors the backend username rule (lowercase, `[a-z0-9._]{3,30}`). */
const USERNAME_PATTERN = /^[a-z0-9._]{3,30}$/;
const MAX_DISPLAY_NAME_CHARS = 50;
const MAX_BIO_CHARS = 160;

export interface EditProfileModalProps {
  open: boolean;
  profile: ProfileData;
  onClose: () => void;
  /** Called with the fresh server profile after a save or avatar upload. */
  onSaved: (profile: ProfileData) => void;
}

/**
 * "Edit profile" modal: display name, username, bio and avatar.
 *
 * The avatar picks a file into the shared crop dialog and uploads through the
 * compressed pipeline (`useMediaUpload` → presign → PUT → PATCH); the text
 * fields are saved together.
 */
export function EditProfileModal({ open, profile, onClose, onSaved }: EditProfileModalProps) {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [username, setUsername] = useState(profile.username ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile.avatarUrl);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Shared crop + compress + upload pipeline (same as the profile page).
  const avatarUpload = useMediaUpload('avatar', (updated) => {
    setAvatarUrl(updated.avatarUrl);
    onSaved(updated);
  });

  // Latest profile through a ref so the sync effect only runs on open/close
  // transitions (an avatar upload updates `profile` while the user types).
  const profileRef = useRef(profile);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    if (!open) return;
    const current = profileRef.current;
    setDisplayName(current.displayName);
    setUsername(current.username ?? '');
    setBio(current.bio ?? '');
    setAvatarUrl(current.avatarUrl);
    setSaving(false);
    setError(null);
  }, [open]);

  // A fresh crop dialog per open: no stale picked file/error from the last session.
  const { cancel: cancelAvatarCrop, dismissError: dismissAvatarError } = avatarUpload;
  useEffect(() => {
    if (!open) {
      cancelAvatarCrop();
      dismissAvatarError();
    }
  }, [open, cancelAvatarCrop, dismissAvatarError]);

  const avatarErrorText = mediaErrorMessage(avatarUpload.error, t);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();

    const trimmedName = displayName.trim();
    if (!trimmedName || trimmedName.length > MAX_DISPLAY_NAME_CHARS) {
      setError(t('profile.edit.error.display_name', { max: MAX_DISPLAY_NAME_CHARS }));
      return;
    }

    const normalisedUsername = username.trim().toLowerCase();
    if (normalisedUsername || profile.username !== null) {
      if (!USERNAME_PATTERN.test(normalisedUsername)) {
        setError(t('profile.edit.error.username'));
        return;
      }
    }

    const trimmedBio = bio.trim();
    if (trimmedBio.length > MAX_BIO_CHARS) {
      setError(t('profile.edit.error.bio', { max: MAX_BIO_CHARS }));
      return;
    }

    const patch: UpdateProfilePatch = {
      displayName: trimmedName,
      bio: trimmedBio ? trimmedBio : null,
    };
    if (normalisedUsername) {
      patch.username = normalisedUsername;
    }
    if (avatarUrl !== profile.avatarUrl) {
      patch.avatarUrl = avatarUrl;
    }

    setSaving(true);
    setError(null);
    try {
      const updated = await profileService.updateProfile(patch);
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('profile.error.save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t('profile.action.edit')} size="md" closeLabel={t('common.close')}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex items-center gap-4">
          <Avatar
            src={avatarUrl}
            name={displayName || profile.displayName}
            size="xl"
            aria-busy={avatarUpload.busy}
          />
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarUpload.busy}
              >
                {avatarUpload.busy ? t('profile.action.uploading') : t('profile.edit.photo.change')}
              </Button>
              {avatarUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAvatarUrl(null);
                    avatarUpload.dismissError();
                  }}
                  disabled={avatarUpload.busy}
                >
                  {t('common.remove')}
                </Button>
              )}
            </div>
            <span className="text-caption-sm text-text-muted">{t('profile.edit.photo.hint')}</span>
          </div>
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
        </div>

        {avatarErrorText && (
          <p className="text-caption-sm text-error" role="alert">{avatarErrorText}</p>
        )}

        <Input
          label={t('profile.edit.display_name')}
          value={displayName}
          maxLength={MAX_DISPLAY_NAME_CHARS}
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder={t('profile.edit.display_name.placeholder')}
        />

        <Input
          label={t('profile.edit.username')}
          value={username}
          onChange={(event) => setUsername(event.target.value.toLowerCase())}
          placeholder={t('profile.edit.username.placeholder')}
          hint={t('profile.edit.username.hint')}
          leftIcon={<span>@</span>}
        />

        <Textarea
          label={t('profile.edit.bio')}
          value={bio}
          maxLength={MAX_BIO_CHARS}
          onChange={(event) => setBio(event.target.value)}
          placeholder={t('profile.edit.bio.placeholder')}
          rows={3}
        />

        {error && (
          <p className="text-caption-md text-error" role="alert">{error}</p>
        )}

        <div className="flex justify-end gap-3 pt-2 border-t border-border-subtle">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            {t('profile.action.save')}
          </Button>
        </div>
      </form>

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
    </Modal>
  );
}
