import { useRef, useState } from 'react';
import { useAuth } from '../features/auth/context/AuthContext';
import { Button, Input, Switch, Select, Avatar, Modal } from '../components/ui';
import { useSettings } from '../hooks/useSettings';
import { settingsService } from '../services/settingsService';

const DM_OPTIONS = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'friends', label: 'Friends only' },
  { value: 'nobody', label: 'Nobody' },
] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="text-caption-lg font-semibold text-text-secondary mb-4 uppercase tracking-wider">{title}</h2>
      <div className="space-y-6">{children}</div>
    </section>
  );
}

function FieldRow({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-caption-md text-text-secondary font-medium">{label}</label>
      <div className="flex items-center">{children}</div>
      {hint && <span className="text-caption-sm text-text-secondary">{hint}</span>}
    </div>
  );
}

export function SettingsPage() {
  const { currentUser } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const {
    formData,
    activeTab,
    setActiveTab,
    saveStatus,
    error,
    updateField,
    handleAvatarChange,
    triggerFileInput,
    handleSubmit,
    isDirty,
  } = useSettings();

  const handleSave = async (data: typeof formData) => {
    await settingsService.save(data, currentUser);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleSubmit(handleSave);
  };

  const tabs = [
    { id: 'account', label: 'Account' },
    { id: 'privacy', label: 'Privacy & Safety' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'app-icon', label: 'App Icon' },
  ] as const;

  return (
    <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <div className="flex gap-8">
        {/* Sidebar */}
        <aside className="w-56 flex-shrink-0">
          <nav className="space-y-1" aria-label="Settings sections">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`w-full px-4 py-3 text-left text-body-sm font-medium rounded-xl transition-colors ${
                  activeTab === tab.id
                    ? 'bg-primary text-text-inverse'
                    : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="flex-1">
          <header className="mb-8">
            <h1 className="text-heading-lg text-text-primary font-semibold">Settings</h1>
          </header>

          <form onSubmit={handleFormSubmit} className="bg-surface-low border border-border-subtle rounded-2xl p-6 md:p-8">
            {activeTab === 'account' && (
              <Section title="ACCOUNT">
                {/* Avatar */}
                <FieldRow label="Profile Photo">
                  <div className="flex items-center gap-4">
                    <Avatar
                      src={formData.avatarUrl || undefined}
                      name={formData.displayName || currentUser?.displayName || 'User'}
                      size="xl"
                    />
                    <div className="flex flex-col gap-2">
                      <Button variant="secondary" type="button" onClick={triggerFileInput}>
                        Change Photo
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => e.target.files?.[0] && handleAvatarChange(e.target.files[0])}
                        className="hidden"
                        aria-label="Upload avatar"
                      />
                      <p className="text-caption-sm text-text-secondary">JPG, PNG or GIF. Max 5MB.</p>
                    </div>
                  </div>
                </FieldRow>

                <Input
                  label="Display Name"
                  value={formData.displayName}
                  onChange={(e) => updateField('displayName', e.target.value)}
                  placeholder="Your name"
                  className="mb-4"
                />

                <FieldRow label="Username" hint="This is your unique handle. Changing it will update your profile URL.">
                  <div className="relative flex-1">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary">@</span>
                    <Input
                      value={formData.username}
                      onChange={(e) => updateField('username', e.target.value)}
                      placeholder="username"
                      className="pl-8"
                      pattern="^[a-zA-Z0-9_]+$"
                    />
                  </div>
                </FieldRow>

                <Input
                  label="Email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  placeholder="you@example.com"
                  hint="We'll never share your email with anyone else."
                  className="mb-4"
                />

                <div className="border-t border-border-subtle my-6" />

                <h3 className="text-body-md font-semibold text-text-primary mb-4">Change Password</h3>

                <Input
                  label="New Password"
                  type="password"
                  value={formData.password}
                  onChange={(e) => updateField('password', e.target.value)}
                  placeholder="Enter new password"
                  hint="Leave blank to keep current password"
                  className="mb-4"
                />

                <Input
                  label="Confirm Password"
                  type="password"
                  value={formData.confirmPassword}
                  onChange={(e) => updateField('confirmPassword', e.target.value)}
                  placeholder="Confirm new password"
                  className="mb-4"
                />
              </Section>
            )}

            {activeTab === 'privacy' && (
              <Section title="PRIVACY & SAFETY">
                <FieldRow label="Private Account" hint="Only approved followers can see your videos and profile.">
                  <Switch
                    checked={formData.privateAccount}
                    onChange={(v) => updateField('privateAccount', v)}
                    aria-label="Private Account"
                  />
                </FieldRow>

                <FieldRow label="Direct Messages" hint="Who can send you direct messages.">
                  <Select
                    value={formData.directMessages}
                    onChange={(v) => updateField('directMessages', v as 'everyone' | 'friends' | 'nobody')}
                    options={DM_OPTIONS}
                    className="w-64"
                  />
                </FieldRow>

                <FieldRow label="Allow Downloads & Stitches" hint="Allow others to download your videos or create stitches with them.">
                  <Switch
                    checked={formData.allowDownloads}
                    onChange={(v) => updateField('allowDownloads', v)}
                    aria-label="Allow Downloads & Stitches"
                  />
                </FieldRow>
              </Section>
            )}

            {activeTab === 'notifications' && (
              <Section title="NOTIFICATIONS">
                <FieldRow label="Push Notifications" hint="Receive push notifications on your device.">
                  <Switch
                    checked={formData.pushNotifications}
                    onChange={(v) => updateField('pushNotifications', v)}
                    aria-label="Push Notifications"
                  />
                </FieldRow>

                <FieldRow label="Email Notifications" hint="Receive email updates about activity on your account.">
                  <Switch
                    checked={formData.emailNotifications}
                    onChange={(v) => updateField('emailNotifications', v)}
                    aria-label="Email Notifications"
                  />
                </FieldRow>

                <FieldRow label="Mentions & Tags" hint="Get notified when someone mentions or tags you.">
                  <Switch
                    checked={formData.mentionsAndTags}
                    onChange={(v) => updateField('mentionsAndTags', v)}
                    aria-label="Mentions & Tags"
                  />
                </FieldRow>
              </Section>
            )}

            {activeTab === 'app-icon' && (
              <Section title="APP ICON">
                <div className="flex gap-8">
                  <div className="flex flex-col items-center gap-2">
                    <div className="w-16 h-16 rounded-squircle-sm bg-app-icon-bg border border-border-default flex items-center justify-center">
                      <span className="text-2xl font-serif text-primary font-medium">s</span>
                    </div>
                    <span className="text-caption-sm text-text-secondary">16px</span>
                  </div>
                  <div className="flex flex-col items-center gap-2">
                    <div className="w-32 h-32 rounded-squircle-md bg-app-icon-bg border border-border-default flex items-center justify-center">
                      <span className="text-4xl font-serif text-primary font-medium">s</span>
                    </div>
                    <span className="text-caption-sm text-text-secondary">32px</span>
                  </div>
                  <div className="flex flex-col items-center gap-2">
                    <div className="w-64 h-64 rounded-squircle-lg bg-app-icon-bg border border-border-default flex items-center justify-center">
                      <span className="text-8xl font-serif text-primary font-medium">s</span>
                    </div>
                    <span className="text-caption-sm text-text-secondary">64px</span>
                  </div>
                </div>
                <p className="mt-6 text-body-sm text-text-secondary max-w-2xl">
                  The Swipe app icon uses a macOS-style squircle (rounded square with continuous corners).
                  The icon features the sage green brand color (#9CC08F) on a dark background (#0F1113)
                  with a hairline border (rgba(255, 255, 255, 0.1)). The "s" mark is rendered in
                  Source Serif 4 font at appropriate weights for each size.
                </p>
              </Section>
            )}

            <div className="flex justify-end pt-6 border-t border-border-subtle mt-8">
              <Button type="submit" variant="primary" loading={saveStatus === 'saving'} disabled={!isDirty && saveStatus !== 'saving'}>
                {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'saved' ? 'Saved ✓' : 'Save Changes'}
              </Button>
            </div>

            {error && <div className="mt-4 p-3 text-body-sm text-error bg-error/10 rounded-xl" role="alert">{error}</div>}
          </form>

          {/* Danger Zone */}
          <div className="mt-8 bg-surface-low border border-error/30 rounded-2xl p-6">
            <h2 className="text-body-md font-semibold text-error mb-4">Danger Zone</h2>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-body-md text-text-primary">Delete Account</p>
                <p className="text-caption-sm text-text-secondary mt-1">Permanently delete your account and all data. This action cannot be undone.</p>
              </div>
              <Button variant="danger" type="button" onClick={() => setShowDeleteConfirm(true)}>
                Delete Account
              </Button>
            </div>
          </div>
        </main>
      </div>

      {/* Delete Confirmation Modal */}
      <Modal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title="Delete Account"
        size="sm"
      >
        <p className="text-body-md text-text-secondary mb-6">
          This will permanently delete your account, videos, followers, and all data. This action cannot be undone.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={() => setShowDeleteConfirm(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => setShowDeleteConfirm(false)}>
            Delete Account
          </Button>
        </div>
      </Modal>
    </div>
  );
}