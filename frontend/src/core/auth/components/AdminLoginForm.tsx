import { useState, type FormEvent } from 'react';
import { useTranslation } from '../../i18n';
import { useAuth } from '../context/AuthContext';

export function AdminLoginForm() {
  const { loginWithAdmin } = useAuth();
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    <form className="w-full space-y-3 text-left" onSubmit={handleSubmit}>
      <label className="block text-caption-lg font-semibold uppercase tracking-wide text-text-secondary">
        {t('auth.admin.email')}
        <input
          autoComplete="username"
          className="mt-1 w-full rounded-xl border border-border-default bg-surface-high px-3 py-2.5 text-body-sm text-text-primary outline-none focus:border-primary"
          disabled={isSubmitting}
          required
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label className="block text-caption-lg font-semibold uppercase tracking-wide text-text-secondary">
        {t('auth.admin.password')}
        <input
          autoComplete="current-password"
          className="mt-1 w-full rounded-xl border border-border-default bg-surface-high px-3 py-2.5 text-body-sm text-text-primary outline-none focus:border-primary"
          disabled={isSubmitting}
          minLength={1}
          required
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      {error && <p className="text-caption-md text-error">{error}</p>}
      <button
        className="w-full rounded-xl bg-primary px-4 py-2.5 text-caption-lg font-bold uppercase tracking-wider text-text-inverse transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
        disabled={isSubmitting}
        type="submit"
      >
        {isSubmitting ? t('auth.admin.signing_in') : t('auth.admin.submit')}
      </button>
    </form>
  );
}
