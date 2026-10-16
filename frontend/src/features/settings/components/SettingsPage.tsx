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

const SECTIONS: Array<{ id: SettingsSectionId; labelKey: string }> = [
  { id: 'account', labelKey: 'settings.section.account' },
  { id: 'privacy', labelKey: 'settings.section.privacy' },
  { id: 'notifications', labelKey: 'settings.section.notifications' },
  { id: 'playback', labelKey: 'settings.section.playback' },
  { id: 'language', labelKey: 'settings.language.title' },
  { id: 'danger', labelKey: 'settings.section.danger' },
];

const DM_OPTIONS = [
  { value: 'everyone', labelKey: 'settings.privacy.dm.everyone' },
  { value: 'friends', labelKey: 'settings.privacy.dm.friends' },
  { value: 'nobody', labelKey: 'settings.privacy.dm.nobody' },
] as const;

const USERNAME_PATTERN = /^[a-z0-9._]{3,30}$/;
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
  const { t } = useTranslation();
  if (status === 'saving') {
    return <span className="text-caption-sm text-text-secondary">{t('settings.status.saving')}</span>;
  }
  if (status === 'saved') {
    return <span className="text-caption-sm text-primary">{t('settings.status.saved')}</span>;
  }
  if (status === 'error') {
    return <span className="text-caption-sm text-error">{t('settings.status.error')}</span>;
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
      setAccountValidationError(t('settings.account.error.display_name', { max: 50 }));
      return;
    }
    const normalisedUsername = username.trim().toLowerCase();
    if (normalisedUsername || profile.username !== null) {
      if (!USERNAME_PATTERN.test(normalisedUsername)) {
        setAccountValidationError(t('settings.account.error.username'));
        return;
      }
    }
    const trimmedBio = bio.trim();
    if (trimmedBio.length > MAX_BIO_CHARS) {
      setAccountValidationError(t('settings.account.error.bio', { max: MAX_BIO_CHARS }));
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
      setPasswordError(t('settings.account.password.error.min'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t('settings.account.password.error.match'));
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
      setDeleteError(err instanceof Error ? err.message : t('settings.error.delete'));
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
          <p>{loadError ?? t('settings.error.load')}</p>
          <Button variant="secondary" onClick={() => void reload()}>
            {t('common.try_again')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <header className="mb-8">
        <h1 className="text-heading-lg text-text-primary font-semibold">{t('settings.title')}</h1>
      </header>

      <div className="flex gap-8 items-start">
        <aside className="hidden md:block w-56 flex-shrink-0 sticky top-20">
          <nav className="flex flex-col gap-1" aria-label={t('settings.nav.aria')}>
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
                {t(section.labelKey)}
              </button>
            ))}
          </nav>
        </aside>

        <main className="flex-1 min-w-0 max-w-2xl space-y-6">
          <SettingsSection
            id="account"
            title={t('settings.section.account')}
            status={status.account}
            error={errors.account}
          >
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
                    {t('settings.account.photo.change')}
                  </Button>
                  {profile.avatarUrl && (
                    <Button variant="ghost" size="sm" onClick={() => void removeAvatar()}>
                      {t('common.remove')}
                    </Button>
                  )}
                </div>
                <span className="text-caption-sm text-text-muted">{t('settings.account.photo.hint')}</span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                aria-label={t('settings.account.photo.upload_aria')}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void uploadAvatar(file);
                }}
              />
            </div>

            <form onSubmit={handleSaveAccount} className="space-y-5">
              <Input
                label={t('settings.account.display_name')}
                value={displayName}
                maxLength={50}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder={t('settings.account.display_name.placeholder')}
              />
              <Input
                label={t('settings.account.username')}
                value={username}
                onChange={(event) => setUsername(event.target.value.toLowerCase())}
                placeholder={t('settings.account.username.placeholder')}
                hint={t('settings.account.username.hint')}
                leftIcon={<span>@</span>}
              />
              <Textarea
                label={t('settings.account.bio')}
                value={bio}
                maxLength={MAX_BIO_CHARS}
                onChange={(event) => setBio(event.target.value)}
                placeholder={t('settings.account.bio.placeholder')}
                rows={3}
              />
              <Input
                label={t('settings.account.email')}
                type="email"
                value={profile.email ?? ''}
                readOnly
                disabled
                hint={t('settings.account.email.hint')}
              />
              {accountValidationError && (
                <p className="text-caption-md text-error" role="alert">{accountValidationError}</p>
              )}
              <div className="flex justify-end">
                <Button type="submit" variant="primary" loading={status.account === 'saving'}>
                  {t('settings.account.save')}
                </Button>
              </div>
            </form>

            {profile.hasPassword && (
              <div className="pt-5 border-t border-border-subtle space-y-5">
                <h3 className="text-body-md font-semibold text-text-primary">
                  {t('settings.account.password.title')}
                </h3>
                <Input
                  label={t('settings.account.password.current')}
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  autoComplete="current-password"
                />
                <Input
                  label={t('settings.account.password.new')}
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  hint={t('settings.account.password.hint')}
                  autoComplete="new-password"
                />
                <Input
                  label={t('settings.account.password.confirm')}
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
                    {t('settings.account.password.update')}
                  </Button>
                </div>
              </div>
            )}
          </SettingsSection>

          <SettingsSection
            id="privacy"
            title={t('settings.section.privacy')}
            status={status.privacy}
            error={errors.privacy}
          >
            <SettingRow
              label={t('settings.privacy.private_account')}
              hint={t('settings.privacy.private_account.hint')}
            >
              <Switch
                checked={settings.privateAccount}
                onChange={(checked) => void updateSettings('privacy', { privateAccount: checked })}
                aria-label={t('settings.privacy.private_account')}
              />
            </SettingRow>
            <SettingRow label={t('settings.privacy.dm')} hint={t('settings.privacy.dm.hint')}>
              <Select
                value={settings.dmPolicy}
                options={DM_OPTIONS.map((option) => ({
                  value: option.value,
                  label: t(option.labelKey),
                }))}
                onChange={(value) =>
                  void updateSettings('privacy', { dmPolicy: value as DmPolicy })
                }
                aria-label={t('settings.privacy.dm')}
                className="w-48"
              />
            </SettingRow>
            <SettingRow
              label={t('settings.privacy.downloads')}
              hint={t('settings.privacy.downloads.hint')}
            >
              <Switch
                checked={settings.allowDownloads}
                onChange={(checked) => void updateSettings('privacy', { allowDownloads: checked })}
                aria-label={t('settings.privacy.downloads.aria')}
              />
            </SettingRow>
          </SettingsSection>

          <SettingsSection
            id="notifications"
            title={t('settings.section.notifications')}
            status={status.notifications}
            error={errors.notifications}
          >
            <SettingRow
              label={t('settings.notifications.push')}
              hint={t('settings.notifications.push.hint')}
            >
              <Switch
                checked={settings.notifyPush}
                onChange={(checked) => void updateSettings('notifications', { notifyPush: checked })}
                aria-label={t('settings.notifications.push')}
              />
            </SettingRow>
            <SettingRow
              label={t('settings.notifications.email')}
              hint={t('settings.notifications.email.hint')}
            >
              <Switch
                checked={settings.notifyEmail}
                onChange={(checked) => void updateSettings('notifications', { notifyEmail: checked })}
                aria-label={t('settings.notifications.email')}
              />
            </SettingRow>
            <SettingRow
              label={t('settings.notifications.mentions')}
              hint={t('settings.notifications.mentions.hint')}
            >
              <Switch
                checked={settings.notifyMentions}
                onChange={(checked) =>
                  void updateSettings('notifications', { notifyMentions: checked })
                }
                aria-label={t('settings.notifications.mentions.aria')}
              />
            </SettingRow>
          </SettingsSection>

          <SettingsSection
            id="playback"
            title={t('settings.section.playback')}
            status={status.playback}
            error={errors.playback}
          >
            <SettingRow
              label={t('settings.playback.muted')}
              hint={t('settings.playback.muted.hint')}
            >
              <Switch
                checked={settings.autoplayMuted}
                onChange={(checked) => void updateSettings('playback', { autoplayMuted: checked })}
                aria-label={t('settings.playback.muted')}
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
            title={t('settings.section.danger')}
            status={status.danger}
            error={errors.danger}
            danger
          >
            <div className="flex items-center justify-between gap-6">
              <div className="flex flex-col min-w-0">
                <span className="text-body-md text-text-primary font-medium">
                  {t('settings.danger.delete.title')}
                </span>
                <span className="text-caption-sm text-text-secondary mt-0.5">
                  {t('settings.danger.delete.hint')}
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
                {t('settings.danger.delete.title')}
              </Button>
            </div>
          </SettingsSection>
        </main>
      </div>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t('settings.danger.delete.title')}
        size="sm"
        showCloseButton={false}
      >
        <p className="text-body-md text-text-secondary">
          {t('settings.danger.delete.modal')}
        </p>
        {profile.hasPassword && (
          <div className="mt-4">
            <Input
              label={t('settings.danger.delete.password')}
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
            {t('common.cancel')}
          </Button>
          <Button variant="danger" loading={deleting} onClick={() => void handleDeleteAccount()}>
            {t('settings.danger.delete.title')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
