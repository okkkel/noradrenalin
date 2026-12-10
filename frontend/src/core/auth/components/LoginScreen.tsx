import { useState } from 'react';
import { config } from '../../../config';
import { HexMark, MolecularDiagram } from '../../brand';
import { useTranslation } from '../../i18n';
import { Icon } from '../../ui';
import { AdminLoginForm } from './AdminLoginForm';
import { GoogleLoginButton } from './GoogleLoginButton';

/**
 * Unauthenticated entry matching the Stitch welcome/login split:
 * brand + molecule on the left, elevated auth card on the right.
 */
export function LoginScreen() {
  const { t } = useTranslation();
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const adminLoginEnabled = config.features.enableAdminLogin;
  const useAdminForm = adminLoginEnabled && showAdminLogin;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-surface text-text-primary">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-login-ambient" />

      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-6 sm:px-8 sm:pt-8">
        <div className="flex items-center gap-2">
          <HexMark />
          <span className="font-serif text-title-lg text-text-primary">Noradrenalin</span>
        </div>
        <span className="rounded-full border border-border-subtle bg-surface-low px-3 py-1 text-caption-md font-medium text-text-secondary">
          C8H11NO3
        </span>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center px-5 py-10 sm:px-8 lg:py-14">
        <div className="grid w-full grid-cols-1 items-center gap-9 lg:grid-cols-12 lg:gap-12">
          <section className="flex animate-enter flex-col gap-7 lg:col-span-7 lg:max-w-xl">
            <div className="flex flex-col gap-4">
              <h1 className="text-balance font-serif text-display-lg-mobile text-text-primary lg:text-display-lg">
                {t('auth.hero.title')}
              </h1>
              <p className="max-w-prose text-pretty text-body-lg text-text-secondary">
                {t('auth.hero.subtitle')}
              </p>
            </div>
            <MolecularDiagram className="hidden lg:flex" />
          </section>

          <section className="flex animate-enter justify-center lg:col-span-5 lg:justify-end">
            <article className="relative flex w-full max-w-md flex-col gap-6 overflow-hidden rounded-xl border border-border-subtle bg-surface-low p-6 shadow-glass-lg sm:p-8">
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
              />

              <header className="flex flex-col gap-1.5">
                <h2 className="font-serif text-headline-md text-text-primary">
                  {useAdminForm ? t('auth.card.admin_title') : t('auth.card.title')}
                </h2>
                <p className="text-body-md text-text-secondary">
                  {useAdminForm ? t('auth.card.admin_subtitle') : t('auth.card.subtitle')}
                </p>
              </header>

              {useAdminForm ? (
                <AdminLoginForm />
              ) : (
                <div className="flex flex-col gap-4">
                  <GoogleLoginButton />
                  <p className="flex items-start gap-2 text-caption-lg text-text-secondary">
                    <Icon className="mt-0.5 shrink-0 text-primary" name="verified_user" size={18} />
                    <span>{t('auth.card.oauth_note')}</span>
                  </p>
                </div>
              )}

              {adminLoginEnabled && (
                <footer className="flex flex-col gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-caption-md font-medium text-text-secondary">
                    {t('auth.card.operator')}
                  </span>
                  <button
                    aria-expanded={showAdminLogin}
                    className="inline-flex items-center justify-center gap-1 rounded-md px-3 py-1.5 text-caption-md font-medium text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary sm:justify-start"
                    onClick={() => setShowAdminLogin((value) => !value)}
                    type="button"
                  >
                    <Icon name={showAdminLogin ? 'arrow_back' : 'admin_panel_settings'} size={18} />
                    {showAdminLogin ? t('auth.login.use_google') : t('auth.login.use_admin')}
                  </button>
                </footer>
              )}
            </article>
          </section>
        </div>
      </main>

      <footer className="relative z-10 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 pb-6 text-caption-md font-medium text-text-secondary sm:px-8">
        <span>{t('auth.footer.brand')}</span>
        <span>{t('auth.footer.terms')}</span>
      </footer>
    </div>
  );
}
