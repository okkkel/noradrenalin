import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Avatar, Button, Input, Modal, Textarea } from '../../../core/ui';
import {
  profileService,
  type ProfileData,
  type UpdateProfilePatch,
} from '../api/profileService';

/** Mirrors the backend username rule (lowercase, `[a-z0-9._]{3,30}`). */
const USERNAME_PATTERN = /^[a-z0-9._]{3,30}$/;
const MAX_DISPLAY_NAME_CHARS = 50;
const MAX_BIO_CHARS = 160;
const USERNAME_HINT = '3–30 characters: a–z, 0–9, "." or "_"';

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
 * The avatar uploads immediately (presign → PUT → PATCH, see
 * `profileService.uploadAvatar`); the text fields are saved together.
 */
export function EditProfileModal({ open, profile, onClose, onSaved }: EditProfileModalProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [username, setUsername] = useState(profile.username ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile.avatarUrl);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    setAvatarBusy(false);
    setAvatarError(null);
    setSaving(false);
    setError(null);
  }, [open]);

  const handleAvatarFile = async (file: File) => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const updated = await profileService.uploadAvatar(file);
      setAvatarUrl(updated.avatarUrl);
      onSaved(updated);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Avatar upload failed');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();

    const trimmedName = displayName.trim();
    if (!trimmedName || trimmedName.length > MAX_DISPLAY_NAME_CHARS) {
      setError(`Display name must be 1–${MAX_DISPLAY_NAME_CHARS} characters`);
      return;
    }

    const normalisedUsername = username.trim().toLowerCase();
    if (normalisedUsername || profile.username !== null) {
      if (!USERNAME_PATTERN.test(normalisedUsername)) {
        setError(`Username must be ${USERNAME_HINT}`);
        return;
      }
    }

    const trimmedBio = bio.trim();
    if (trimmedBio.length > MAX_BIO_CHARS) {
      setError(`Bio must be at most ${MAX_BIO_CHARS} characters`);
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
      setError(err instanceof Error ? err.message : 'Could not save profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Edit profile" size="md">
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex items-center gap-4">
          <Avatar
            src={avatarUrl}
            name={displayName || profile.displayName}
            size="xl"
            aria-busy={avatarBusy}
          />
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarBusy}
              >
                {avatarBusy ? 'Uploading…' : 'Change photo'}
              </Button>
              {avatarUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAvatarUrl(null);
                    setAvatarError(null);
                  }}
                  disabled={avatarBusy}
                >
                  Remove
                </Button>
              )}
            </div>
            <span className="text-caption-sm text-text-muted">JPEG, PNG or WebP, max 5 MB.</span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            aria-label="Upload avatar"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void handleAvatarFile(file);
            }}
          />
        </div>

        {avatarError && (
          <p className="text-caption-sm text-error" role="alert">{avatarError}</p>
        )}

        <Input
          label="Display name"
          value={displayName}
          maxLength={MAX_DISPLAY_NAME_CHARS}
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder="Your name"
        />

        <Input
          label="Username"
          value={username}
          onChange={(event) => setUsername(event.target.value.toLowerCase())}
          placeholder="username"
          hint={USERNAME_HINT}
          leftIcon={<span>@</span>}
        />

        <Textarea
          label="Bio"
          value={bio}
          maxLength={MAX_BIO_CHARS}
          onChange={(event) => setBio(event.target.value)}
          placeholder="Tell people a little about yourself"
          rows={3}
        />

        {error && (
          <p className="text-caption-md text-error" role="alert">{error}</p>
        )}

        <div className="flex justify-end gap-3 pt-2 border-t border-border-subtle">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
