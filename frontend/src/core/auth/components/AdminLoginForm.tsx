import { useState, type FormEvent } from 'react';
import { useTranslation } from '../../i18n';
import { Icon } from '../../ui';
import { useAuth } from '../context/AuthContext';

export function AdminLoginForm() {
  const { loginWithAdmin } = useAuth();
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const result = await loginWithAdmin({ email, password });
    if (!result.ok) {
      let message = result.error.message;
      try {
        const body = JSON.parse(message) as { error?: string };
        message = body.error ?? message;
      } catch {
        // Keep the raw response when the server did not return JSON.
      }
      setError(message || t('auth.admin.failed'));
    }

    setIsSubmitting(false);
  }

  return (
    <form className="flex w-full flex-col gap-4 text-left" onSubmit={handleSubmit}>
      <label className="flex w-full flex-col gap-1">
        <span className="text-caption-md font-medium text-text-secondary">{t('auth.admin.email')}</span>
        <input
          autoComplete="username"
          className="w-full rounded-md border border-border-subtle bg-surface-raised px-3.5 py-2.5 text-body-md text-text-primary outline-none transition-colors placeholder:text-text-secondary/60 focus:border-primary focus:ring-1 focus:ring-primary"
          disabled={isSubmitting}
          placeholder="admin@noradrenalin.app"
          required
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label className="flex w-full flex-col gap-1">
        <span className="text-caption-md font-medium text-text-secondary">
          {t('auth.admin.password')}
        </span>
        <div className="relative flex items-center">
          <input
            autoComplete="current-password"
            className="w-full rounded-md border border-border-subtle bg-surface-raised py-2.5 pl-3.5 pr-10 text-body-md text-text-primary outline-none transition-colors placeholder:text-text-secondary/60 focus:border-primary focus:ring-1 focus:ring-primary"
            disabled={isSubmitting}
            minLength={1}
            required
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            aria-label={showPassword ? t('auth.admin.hide_password') : t('auth.admin.show_password')}
            className="absolute right-2.5 rounded-sm p-1 text-text-secondary transition-colors hover:text-text-primary"
            onClick={() => setShowPassword((value) => !value)}
            type="button"
          >
            <Icon name={showPassword ? 'visibility_off' : 'visibility'} size={20} />
          </button>
        </div>
      </label>
      {error && (
        <p className="rounded-md border border-error/40 bg-error/10 px-3.5 py-2.5 text-body-sm text-error">
          {error}
        </p>
      )}
      <button
        className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-6 py-3 text-label-lg font-semibold text-on-primary transition-colors hover:bg-on-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
        disabled={isSubmitting}
        type="submit"
      >
        {isSubmitting ? t('auth.admin.signing_in') : t('auth.admin.submit')}
      </button>
    </form>
  );
}
