import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import {
  profileService,
  type ProfileData,
  type UpdateProfilePatch,
} from '../../profile/api/profileService';
import { uploadAvatarFromFile } from '../../profile/utils/mediaUpload';
import {
  settingsService,
  type UpdateSettingsPatch,
  type UserSettingsDto,
} from '../api/settingsService';
import { emitPlaybackSettingsChanged } from '../../../core/playback/playbackSettings';

/** Settings sections; every section owns its inline save status. */
export type SettingsSectionId =
  | 'account'
  | 'security'
  | 'privacy'
  | 'notifications'
  | 'playback'
  | 'language'
  | 'danger'
  | 'about';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface UseSettingsReturn {
  /** Fresh `/api/users/me` profile (email, bio, hasPassword). */
  profile: ProfileData | null;
  /** Persisted settings (`null` while loading). */
  settings: UserSettingsDto | null;
  /** True while the initial profile+settings load is running. */
  loading: boolean;
  /** Error of the initial load. */
  loadError: string | null;
  /** Save status per section. */
  status: Record<SettingsSectionId, SaveStatus>;
  /** Error message per section. */
  errors: Record<SettingsSectionId, string | null>;
  /** Optimistic settings update of one section. */
  updateSettings: (section: SettingsSectionId, patch: UpdateSettingsPatch) => Promise<boolean>;
  /** Persists account fields (display name, username, bio, avatar). */
  saveAccount: (patch: UpdateProfilePatch) => Promise<boolean>;
  /** Uploads + persists a new avatar. */
  uploadAvatar: (file: File) => Promise<boolean>;
  /** Clears the avatar. */
  removeAvatar: () => Promise<boolean>;
  /** Changes the password (password-based accounts only). */
  changePassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
  /** Re-loads profile and settings. */
  reload: () => Promise<void>;
}

const SECTIONS: SettingsSectionId[] = [
  'account',
  'security',
  'privacy',
  'notifications',
  'playback',
  'language',
  'danger',
  'about',
];

function emptyStatus(): Record<SettingsSectionId, SaveStatus> {
  return SECTIONS.reduce(
    (acc, section) => ({ ...acc, [section]: 'idle' as SaveStatus }),
    {} as Record<SettingsSectionId, SaveStatus>
  );
}

function emptyErrors(): Record<SettingsSectionId, string | null> {
  return SECTIONS.reduce(
    (acc, section) => ({ ...acc, [section]: null }),
    {} as Record<SettingsSectionId, string | null>
  );
}

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/**
 * Hook for the settings screen: loads profile + settings once and exposes
 * per-section save actions with inline status (no fake timers).
 */
export function useSettings(): UseSettingsReturn {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [settings, setSettings] = useState<UserSettingsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<Record<SettingsSectionId, SaveStatus>>(emptyStatus);
  const [errors, setErrors] = useState<Record<SettingsSectionId, string | null>>(emptyErrors);

  // Latest translator for fallback copy; the ref keeps every action stable so
  // a language switch does not reload the settings or re-create callbacks.
  const { t } = useTranslation();
  const { refreshCurrentUser } = useAuth();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const setSectionStatus = useCallback((section: SettingsSectionId, value: SaveStatus) => {
    setStatus((previous) => ({ ...previous, [section]: value }));
  }, []);

  const setSectionError = useCallback((section: SettingsSectionId, value: string | null) => {
    setErrors((previous) => ({ ...previous, [section]: value }));
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [loadedProfile, loadedSettings] = await Promise.all([
        profileService.fetchMyProfile(),
        settingsService.fetchSettings(),
      ]);
      setProfile(loadedProfile);
      setSettings(loadedSettings);
    } catch (err) {
      setLoadError(messageOf(err, tRef.current('settings.error.load_failed')));
      logger.error('[Swipe] useSettings', 'Error loading settings', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial load, deferred to a microtask so the synchronous setState does
  // not run directly inside the effect body (avoids cascading renders).
  useEffect(() => {
    void Promise.resolve().then(reload);
  }, [reload]);

  const updateSettings = useCallback(
    async (section: SettingsSectionId, patch: UpdateSettingsPatch): Promise<boolean> => {
      if (!settings) return false;
      const previous = settings;
      setSettings({ ...settings, ...patch });
      setSectionStatus(section, 'saving');
      setSectionError(section, null);
      try {
        const fresh = await settingsService.updateSettings(patch);
        setSettings(fresh);
        setSectionStatus(section, 'saved');
        // Push playback changes to already-mounted players (feed) without a
        // reload. Additive side channel — the settings screen itself is
        // unchanged and keeps working when nobody listens.
        if (
          patch.autoplay !== undefined ||
          patch.autoplayMuted !== undefined ||
          patch.loop !== undefined
        ) {
          emitPlaybackSettingsChanged({
            autoplay: fresh.autoplay,
            autoplayMuted: fresh.autoplayMuted,
            loop: fresh.loop,
          });
        }
        return true;
      } catch (err) {
        setSettings(previous);
        setSectionStatus(section, 'error');
        setSectionError(section, messageOf(err, tRef.current('settings.error.save')));
        return false;
      }
    },
    [settings, setSectionStatus, setSectionError]
  );

  const saveAccount = useCallback(
    async (patch: UpdateProfilePatch): Promise<boolean> => {
      setSectionStatus('account', 'saving');
      setSectionError('account', null);
      try {
        const updated = await profileService.updateProfile(patch);
        setProfile(updated);
        void refreshCurrentUser();
        setSectionStatus('account', 'saved');
        return true;
      } catch (err) {
        setSectionStatus('account', 'error');
        setSectionError('account', messageOf(err, tRef.current('settings.error.save_profile')));
        return false;
      }
    },
    [refreshCurrentUser, setSectionStatus, setSectionError]
  );

  const uploadAvatar = useCallback(
    async (file: File): Promise<boolean> => {
      setSectionStatus('account', 'saving');
      setSectionError('account', null);
      try {
        // Same pipeline as the profile page: validate → center square crop →
        // 512×512 WebP → presign/PUT. Never upload the raw picker file.
        const updated = await uploadAvatarFromFile(file);
        setProfile(updated);
        void refreshCurrentUser();
        setSectionStatus('account', 'saved');
        return true;
      } catch (err) {
        setSectionStatus('account', 'error');
        setSectionError('account', messageOf(err, tRef.current('settings.error.avatar_upload')));
        return false;
      }
    },
    [refreshCurrentUser, setSectionStatus, setSectionError]
  );

  const removeAvatar = useCallback(async (): Promise<boolean> => {
    setSectionStatus('account', 'saving');
    setSectionError('account', null);
    try {
      const updated = await profileService.updateProfile({ avatarUrl: null });
      setProfile(updated);
      void refreshCurrentUser();
      setSectionStatus('account', 'saved');
      return true;
    } catch (err) {
      setSectionStatus('account', 'error');
      setSectionError('account', messageOf(err, tRef.current('settings.error.avatar_remove')));
      return false;
    }
  }, [refreshCurrentUser, setSectionStatus, setSectionError]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<boolean> => {
      setSectionStatus('security', 'saving');
      setSectionError('security', null);
      try {
        await settingsService.changePassword(currentPassword, newPassword);
        setSectionStatus('security', 'saved');
        return true;
      } catch (err) {
        setSectionStatus('security', 'error');
        setSectionError('security', messageOf(err, tRef.current('settings.error.password')));
        return false;
      }
    },
    [setSectionStatus, setSectionError]
  );

  return {
    profile,
    settings,
    loading,
    loadError,
    status,
    errors,
    updateSettings,
    saveAccount,
    uploadAvatar,
    removeAvatar,
    changePassword,
    reload,
  };
}
