import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { useTranslation } from '../../../core/i18n';
import { Avatar, Button, Input, Modal, Select, Switch, Textarea } from '../../../core/ui';
import {
  settingsService,
  type DmPolicy,
} from '../api/settingsService';
import type { UpdateProfilePatch } from '../../profile/api/profileService';
import { useSettings, type SaveStatus, type SettingsSectionId } from '../hooks/useSettings';

const SECTIONS: Array<{ id: SettingsSectionId; label: string }> = [
  { id: 'account', label: 'Account' },
  { id: 'privacy', label: 'Privacy & Safety' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'playback', label: 'Playback' },
  { id: 'language', label: 'Language' },
  { id: 'danger', label: 'Danger Zone' },
];

const DM_OPTIONS = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'friends', label: 'Friends only' },
  { value: 'nobody', label: 'Nobody' },
] as const;

const USERNAME_PATTERN = /^[a-z0-9._]{3,30}$/;
const USERNAME_HINT = '3–30 characters: a–z, 0–9, "." or "_"';
const MAX_BIO_CHARS = 160;

/** DOM id of a settings section (also used by the scroll spy). */
function sectionDomId(id: SettingsSectionId): string {
  return `settings-${id}`;
}

/**
 * Scroll spy over the settings sections (IntersectionObserver).
 *
 * The sections are near the top of the viewport when they become "active";
 * environments without IntersectionObserver (jsdom) keep the initial state.
 */
function useScrollSpy(): SettingsSectionId {
  const [active, setActive] = useState<SettingsSectionId>('account');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActive(visible[0].target.id.replace('settings-', '') as SettingsSectionId);
        }
      },
      { rootMargin: '-80px 0px -60% 0px' },
    );

    SECTIONS.forEach((section) => {
      const element = document.getElementById(sectionDomId(section.id));
      if (element) observer.observe(element);
    });

    return () => observer.disconnect();
  }, []);

  return active;
}

/** Inline save status of one section. */
function SectionStatusLabel({ status }: { status: SaveStatus }) {
  if (status === 'saving') {
    return <span className="text-caption-sm text-text-secondary">Saving…</span>;
  }
  if (status === 'saved') {
    return <span className="text-caption-sm text-primary">Saved ✓</span>;
  }
  if (status === 'error') {
    return <span className="text-caption-sm text-error">Not saved</span>;
  }
  return null;
}

/** Card wrapper of one settings section. */
function SettingsSection({
  id,
  title,
  status,
  error,
  danger = false,
  children,
}: {
  id: SettingsSectionId;
  title: string;
  status: SaveStatus;
  error: string | null;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      id={sectionDomId(id)}
      aria-label={title}
      className={`scroll-mt-20 rounded-2xl border p-6 ${
        danger ? 'border-error/30 bg-surface-low' : 'border-border-subtle bg-surface-low'
      }`}
    >
      <div className="flex items-center justify-between gap-4 mb-5">
        <h2 className={`text-heading-md font-semibold ${danger ? 'text-error' : 'text-text-primary'}`}>
          {title}
        </h2>
        <SectionStatusLabel status={status} />
      </div>
      <div className="space-y-5">{children}</div>
      {error && (
        <p className="mt-4 text-caption-md text-error" role="alert">{error}</p>
      )}
    </section>
  );
}

/** Label + hint on the left, control on the right. */
function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="flex flex-col min-w-0">
        <span className="text-body-md text-text-primary font-medium">{label}</span>
        {hint && <span className="text-caption-sm text-text-secondary mt-0.5">{hint}</span>}
      </div>
      <div className="flex-shrink-0">{children}</div>
    </div>
  );
}

/**
 * Settings screen: one scrollable page with a jump-link column and
 * scroll-spy. Every control persists through the wave-2 endpoints and shows
 * its per-section save status inline (no fake timers).
 */
export function SettingsPage() {
  const { logout } = useAuth();
  const { t, language, setLanguage, languages } = useTranslation();
  const {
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
  } = useSettings();

  const activeSection = useScrollSpy();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [accountValidationError, setAccountValidationError] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initializedRef = useRef(false);

  // Seed the account form once; later profile updates (avatar upload, save)
  // must not clobber fields the user is currently editing.
  useEffect(() => {
    if (!profile || initializedRef.current) return;
    initializedRef.current = true;
    setDisplayName(profile.displayName);
    setUsername(profile.username ?? '');
    setBio(profile.bio ?? '');
  }, [profile]);

  const jumpTo = (id: SettingsSectionId) => {
    document
      .getElementById(sectionDomId(id))
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSaveAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (!profile) return;

    const trimmedName = displayName.trim();
    if (!trimmedName || trimmedName.length > 50) {
      setAccountValidationError('Display name must be 1–50 characters');
      return;
    }
    const normalisedUsername = username.trim().toLowerCase();
    if (normalisedUsername || profile.username !== null) {
      if (!USERNAME_PATTERN.test(normalisedUsername)) {
        setAccountValidationError(`Username must be ${USERNAME_HINT}`);
        return;
      }
    }
    const trimmedBio = bio.trim();
    if (trimmedBio.length > MAX_BIO_CHARS) {
      setAccountValidationError(`Bio must be at most ${MAX_BIO_CHARS} characters`);
      return;
    }

    setAccountValidationError(null);
    const patch: UpdateProfilePatch = {
      displayName: trimmedName,
      bio: trimmedBio ? trimmedBio : null,
    };
    if (normalisedUsername) {
      patch.username = normalisedUsername;
    }
    await saveAccount(patch);
  };

  const handleChangePassword = async () => {
    if (!newPassword || newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match');
      return;
    }
    setPasswordError(null);
    const ok = await changePassword(currentPassword, newPassword);
    if (ok) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await settingsService.deleteAccount(profile?.hasPassword ? deletePassword : undefined);
      setDeleteOpen(false);
      logout();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the account');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="h-8 w-40 rounded bg-surface-high animate-pulse mb-8" aria-hidden="true" />
        <div className="flex gap-8">
          <div className="hidden md:block w-56 flex-shrink-0 space-y-2" aria-hidden="true">
            {SECTIONS.map((section) => (
              <div key={section.id} className="h-10 rounded-xl bg-surface-high animate-pulse" />
            ))}
          </div>
          <div className="flex-1 space-y-6" aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <div key={index} className="h-48 rounded-2xl bg-surface-low border border-border-subtle animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !profile || !settings) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 flex-col items-center justify-center gap-4 text-text-secondary">
          <p>{loadError ?? 'Settings are not available'}</p>
          <Button variant="secondary" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <header className="mb-8">
        <h1 className="text-heading-lg text-text-primary font-semibold">Settings</h1>
      </header>

      <div className="flex gap-8 items-start">
        <aside className="hidden md:block w-56 flex-shrink-0 sticky top-20">
          <nav className="flex flex-col gap-1" aria-label="Settings sections">
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                aria-current={activeSection === section.id ? 'true' : undefined}
                onClick={() => jumpTo(section.id)}
                className={`px-4 py-2.5 text-left text-body-sm rounded-xl transition-colors ${
                  activeSection === section.id
                    ? 'bg-primary-muted text-primary font-medium'
                    : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                }`}
              >
                {section.id === 'language' ? t('settings.language.title') : section.label}
              </button>
            ))}
          </nav>
        </aside>

        <main className="flex-1 min-w-0 max-w-2xl space-y-6">
          <SettingsSection id="account" title="Account" status={status.account} error={errors.account}>
            <div className="flex items-center gap-4">
              <Avatar
                src={profile.avatarUrl}
                name={displayName || profile.displayName}
                size="xl"
              />
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Change photo
                  </Button>
                  {profile.avatarUrl && (
                    <Button variant="ghost" size="sm" onClick={() => void removeAvatar()}>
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
                  if (file) void uploadAvatar(file);
                }}
              />
            </div>

            <form onSubmit={handleSaveAccount} className="space-y-5">
              <Input
                label="Display name"
                value={displayName}
                maxLength={50}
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
              <Input
                label="Email"
                type="email"
                value={profile.email ?? ''}
                readOnly
                disabled
                hint="The sign-in email cannot be changed."
              />
              {accountValidationError && (
                <p className="text-caption-md text-error" role="alert">{accountValidationError}</p>
              )}
              <div className="flex justify-end">
                <Button type="submit" variant="primary" loading={status.account === 'saving'}>
                  Save changes
                </Button>
              </div>
            </form>

            {profile.hasPassword && (
              <div className="pt-5 border-t border-border-subtle space-y-5">
                <h3 className="text-body-md font-semibold text-text-primary">Change password</h3>
                <Input
                  label="Current password"
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  autoComplete="current-password"
                />
                <Input
                  label="New password"
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  hint="At least 8 characters."
                  autoComplete="new-password"
                />
                <Input
                  label="Confirm new password"
                  type="password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                />
                {passwordError && (
                  <p className="text-caption-md text-error" role="alert">{passwordError}</p>
                )}
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void handleChangePassword()}
                    loading={status.account === 'saving'}
                  >
                    Update password
                  </Button>
                </div>
              </div>
            )}
          </SettingsSection>

          <SettingsSection
            id="privacy"
            title="Privacy & Safety"
            status={status.privacy}
            error={errors.privacy}
          >
            <SettingRow
              label="Private account"
              hint="Only approved followers can see your videos and profile."
            >
              <Switch
                checked={settings.privateAccount}
                onChange={(checked) => void updateSettings('privacy', { privateAccount: checked })}
                aria-label="Private account"
              />
            </SettingRow>
            <SettingRow label="Direct messages" hint="Who can send you direct messages.">
              <Select
                value={settings.dmPolicy}
                options={DM_OPTIONS}
                onChange={(value) =>
                  void updateSettings('privacy', { dmPolicy: value as DmPolicy })
                }
                aria-label="Direct messages"
                className="w-48"
              />
            </SettingRow>
            <SettingRow
              label="Allow downloads & stitches"
              hint="Allow others to download your videos or create stitches with them."
            >
              <Switch
                checked={settings.allowDownloads}
                onChange={(checked) => void updateSettings('privacy', { allowDownloads: checked })}
                aria-label="Allow downloads and stitches"
              />
            </SettingRow>
          </SettingsSection>

          <SettingsSection
            id="notifications"
            title="Notifications"
            status={status.notifications}
            error={errors.notifications}
          >
            <SettingRow label="Push notifications" hint="Receive push notifications on your device.">
              <Switch
                checked={settings.notifyPush}
                onChange={(checked) => void updateSettings('notifications', { notifyPush: checked })}
                aria-label="Push notifications"
              />
            </SettingRow>
            <SettingRow
              label="Email notifications"
              hint="Receive email updates about activity on your account."
            >
              <Switch
                checked={settings.notifyEmail}
                onChange={(checked) => void updateSettings('notifications', { notifyEmail: checked })}
                aria-label="Email notifications"
              />
            </SettingRow>
            <SettingRow
              label="Mentions & tags"
              hint="Get notified when someone mentions or tags you."
            >
              <Switch
                checked={settings.notifyMentions}
                onChange={(checked) =>
                  void updateSettings('notifications', { notifyMentions: checked })
                }
                aria-label="Mentions and tags"
              />
            </SettingRow>
          </SettingsSection>

          <SettingsSection id="playback" title="Playback" status={status.playback} error={errors.playback}>
            <SettingRow
              label="Start videos muted"
              hint="Videos start muted; unmute them in the player."
            >
              <Switch
                checked={settings.autoplayMuted}
                onChange={(checked) => void updateSettings('playback', { autoplayMuted: checked })}
                aria-label="Start videos muted"
              />
            </SettingRow>
          </SettingsSection>

          <SettingsSection
            id="language"
            title={t('settings.language.title')}
            status={status.language}
            error={errors.language}
          >
            <SettingRow label={t('settings.language.app')} hint={t('settings.language.hint')}>
              <Select
                value={language}
                options={languages.map((entry) => ({ value: entry.code, label: entry.name }))}
                onChange={setLanguage}
                aria-label={t('settings.language.app')}
                className="w-48"
              />
            </SettingRow>
          </SettingsSection>

          <SettingsSection
            id="danger"
            title="Danger Zone"
            status={status.danger}
            error={errors.danger}
            danger
          >
            <div className="flex items-center justify-between gap-6">
              <div className="flex flex-col min-w-0">
                <span className="text-body-md text-text-primary font-medium">Delete account</span>
                <span className="text-caption-sm text-text-secondary mt-0.5">
                  Permanently delete your account, videos and followers. This cannot be undone.
                </span>
              </div>
              <Button
                variant="danger"
                onClick={() => {
                  setDeleteError(null);
                  setDeletePassword('');
                  setDeleteOpen(true);
                }}
              >
                Delete account
              </Button>
            </div>
          </SettingsSection>
        </main>
      </div>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete account"
        size="sm"
        showCloseButton={false}
      >
        <p className="text-body-md text-text-secondary">
          This permanently deletes your account, videos and followers. This action cannot be undone.
        </p>
        {profile.hasPassword && (
          <div className="mt-4">
            <Input
              label="Password"
              type="password"
              value={deletePassword}
              onChange={(event) => setDeletePassword(event.target.value)}
              autoComplete="current-password"
            />
          </div>
        )}
        {deleteError && (
          <p className="mt-4 text-caption-md text-error" role="alert">{deleteError}</p>
        )}
        <div className="flex justify-end gap-3 mt-6">
          <Button variant="ghost" onClick={() => setDeleteOpen(false)} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="danger" loading={deleting} onClick={() => void handleDeleteAccount()}>
            Delete account
          </Button>
        </div>
      </Modal>
    </div>
  );
}
